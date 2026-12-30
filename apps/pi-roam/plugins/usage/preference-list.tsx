// The model preferences' list: one row for each limit group in the three tiers, moved by its grip or from its menu.

import { announce } from "@earendil-works/elanor-react";
import { RowHeading, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ModelPreferences, PreferenceRule, PreferenceTier, UsageSnapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type EditPreferences,
	PREFERENCE_TIERS,
	PREFERENCE_TIER_TITLES,
	type PreferenceKey,
	preferenceKeyOf,
	preferenceKeyText,
} from "./model-preferences.ts";
import { followRowDrag, type RowDrop, rowDropAt, tierSpansIn } from "./preference-drag.ts";
import styles from "./preference-list.module.css";
import { PreferenceRow, type RowMove } from "./preference-row.tsx";
import { UsageTooltip, useUsageTooltip } from "./usage-tooltip.tsx";

/** Whether the focus is nowhere, or in a menu that closes: not on something the person has gone on to. */
function isFocusLost(): boolean {
	const { activeElement, body } = document;
	return (
		activeElement === null || activeElement === body || activeElement.closest("[role=menu]:not([data-open])") !== null
	);
}

/** The rules by tier; without `edit` they are only shown. */
export function PreferenceList({
	preferences: { rules },
	snapshot,
	edit,
}: {
	readonly preferences: ModelPreferences;
	readonly snapshot: UsageSnapshot;
	readonly edit: EditPreferences | undefined;
}) {
	const { t } = useMessages(messages);
	const tooltip = useUsageTooltip();
	const list = useRef<HTMLDivElement>(null);
	const [drag, setDrag] = useState<{ readonly key: string; readonly drop: RowDrop | undefined }>();
	const stopDrag = useRef<() => void>(undefined);
	useEffect(() => () => stopDrag.current?.(), []);
	const [openKey, setOpenKey] = useState<string>();
	// A row moved to another tier is drawn anew there: once its own move is made, its menu's button gets the focus back.
	const [moved, setMoved] = useState<{ readonly key: string }>();
	useLayoutEffect(() => {
		if (moved === undefined || !isFocusLost()) return;
		list.current?.querySelector<HTMLElement>(`[data-preference-menu="${CSS.escape(moved.key)}"]`)?.focus();
	}, [moved]);

	const tiers = PREFERENCE_TIERS.map((tier) => ({ tier, rows: rules.filter((rule) => rule.tier === tier) }));
	/** Moves `rule`, saying `said` once it is done; whether it was. */
	const move = async (rule: PreferenceRule, tier: PreferenceTier, before: PreferenceKey | null, said: string) => {
		const { source, group } = rule;
		const to = before === null ? null : { source: before.source, group: before.group };
		const isMade = (await edit?.({ kind: "move", source, group, tier, before: to })) === true;
		if (isMade && list.current !== null) announce(said, list.current);
		return isMade;
	};
	const startDrag = (rule: PreferenceRule, press: React.PointerEvent) => {
		const key = preferenceKeyText(rule);
		const dropAt = (y: number) => (list.current === null ? undefined : rowDropAt(tierSpansIn(list.current), key, y));
		stopDrag.current?.();
		stopDrag.current = followRowDrag(
			press,
			(y) => setDrag({ key, drop: dropAt(y) }),
			(y) => {
				setDrag(undefined);
				const drop = y === undefined ? undefined : dropAt(y);
				if (drop === undefined) return;
				// By its key: the row may have come after the drag began.
				const before = drop.before === null ? null : preferenceKeyOf(drop.before);
				void move(rule, drop.tier, before, t("movedTo", rule.name, t(PREFERENCE_TIER_TITLES[drop.tier])));
			},
		);
	};

	return (
		<div className={styles.list} data-dragging={drag === undefined ? undefined : ""} ref={list}>
			{tiers.map(({ tier, rows }) => (
				<section aria-label={t(PREFERENCE_TIER_TITLES[tier])} data-preference-tier={tier} key={tier}>
					<RowHeading>{t(PREFERENCE_TIER_TITLES[tier])}</RowHeading>
					<ul
						className={styles.rows}
						data-drop={drag?.drop?.tier === tier && drag.drop.before === null ? "" : undefined}
					>
						{rows.map((rule, at) => {
							const key = preferenceKeyText(rule);
							const steps = {
								up: () => move(rule, tier, rows[at - 1] ?? null, t("movedUp", rule.name)),
								down: () => move(rule, tier, rows[at + 2] ?? null, t("movedDown", rule.name)),
							};
							const moveInMenu = async (to: RowMove) => {
								const isMade =
									to === "up" || to === "down"
										? await steps[to]()
										: await move(rule, to, null, t("movedTo", rule.name, t(PREFERENCE_TIER_TITLES[to])));
								if (isMade) setMoved({ key });
							};
							return (
								<li
									className={styles.item}
									data-dragged={drag?.key === key ? "" : undefined}
									data-drop={drag?.drop?.tier === tier && drag.drop.before === key ? "" : undefined}
									key={key}
								>
									<PreferenceRow
										edit={edit}
										isFirst={at === 0}
										isLast={at === rows.length - 1}
										isOpen={openKey === key}
										onDragStart={(press) => startDrag(rule, press)}
										onMove={(to) => void moveInMenu(to)}
										onToggle={() => setOpenKey(openKey === key ? undefined : key)}
										report={snapshot.reports.find(({ id }) => id === rule.source)}
										rule={rule}
										tooltip={tooltip}
									/>
								</li>
							);
						})}
						{rows.length === 0 ? <li className={styles.empty}>{t("tierEmpty")}</li> : null}
					</ul>
				</section>
			))}
			<UsageTooltip handle={tooltip} />
		</div>
	);
}
