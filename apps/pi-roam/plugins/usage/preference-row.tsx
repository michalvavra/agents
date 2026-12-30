// One limit group in the model preferences: what it is, how it is paid for and what is left. It opens to the choice of
// its models; its grip and its menu move it.

import { IconButton } from "@earendil-works/elanor-react";
import { ExpandMoreIcon, Menu, MoreHorizIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, useId } from "react";
import { BillingLabel } from "./billing-label.tsx";
import { useLimitResetsText } from "./use-limit-resets-text.ts";
import type { PreferenceRule, PreferenceTier, UsageReport } from "./contract.ts";
import { limitStanding } from "./limit-groups.ts";
import { limitFullName } from "./limit-names.ts";
import { messages, type UsageTexts } from "./messages.ts";
import { familyOfKey, modelFamilyOf } from "./model-families.ts";
import {
	type EditPreferences,
	PREFERENCE_TIERS,
	PREFERENCE_TIER_TITLES,
	preferenceKeyText,
} from "./model-preferences.ts";
import { PreferenceModels } from "./preference-models.tsx";
import styles from "./preference-row.module.css";
import { useCurrentMinute } from "./use-current-minute.ts";
import { formatCredit, formatDuration, formatShare } from "./usage-format.ts";
import type { UsageTooltipHandle } from "./usage-tooltip.tsx";

/** Where a row's menu moves it: a step in its tier, or to the end of another. */
export type RowMove = "up" | "down" | PreferenceTier;

/** `rule` with the figures of `report` (none: its source is gone); without `edit` it is only shown. */
export function PreferenceRow({
	rule,
	report,
	tooltip,
	edit,
	isFirst,
	isLast,
	isOpen,
	onToggle,
	onMove,
	onDragStart,
}: {
	readonly rule: PreferenceRule;
	readonly report: UsageReport | undefined;
	readonly tooltip: UsageTooltipHandle;
	readonly edit: EditPreferences | undefined;
	readonly isFirst: boolean;
	readonly isLast: boolean;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
	readonly onMove: (to: RowMove) => void;
	readonly onDragStart: (press: PointerEvent) => void;
}) {
	const { t } = useMessages(messages);
	const panel = useId();
	const isSpending = report?.billing === "usage" && rule.tier === "use";
	return (
		<>
			<div className={styles.row} data-editable={edit && ""} data-preference-row={preferenceKeyText(rule)}>
				{edit === undefined ? null : (
					<span
						aria-hidden
						className={styles.grip}
						data-preference-grip=""
						onPointerDown={(event) => {
							if (event.button === 0) onDragStart(event);
						}}
					>
						<GripMark />
					</span>
				)}
				<button
					aria-controls={isOpen ? panel : undefined}
					aria-expanded={isOpen}
					className={styles.open}
					onClick={onToggle}
					type="button"
				>
					<span className={styles.lines}>
						<span className={styles.title}>
							<span className={styles.name}>{rule.name}</span>
							{report?.plan === undefined ? null : <span className={styles.quiet}>{report.plan}</span>}
						</span>
						<RowFigures report={report} rule={rule} />
						{report === undefined ? null : <RowResets report={report} />}
						{isSpending ? <span className={styles.warning}>{t("spendsFreely")}</span> : null}
					</span>
					<span className={styles.models}>{selectionText(rule, t)}</span>
					<ExpandMoreIcon />
				</button>
				{report === undefined ? <span /> : <BillingLabel billing={report.billing} tooltip={tooltip} />}
				{edit === undefined ? null : <RowMenu isFirst={isFirst} isLast={isLast} onMove={onMove} rule={rule} />}
			</div>
			{isOpen ? (
				<div className={styles.panel} id={panel}>
					<PreferenceModels edit={edit} report={report} rule={rule} />
				</div>
			) : null}
		</>
	);
}

/** What is left of the tightest limit, or of the credit. */
function RowFigures({ rule, report }: { readonly rule: PreferenceRule; readonly report: UsageReport | undefined }) {
	const { t, locale } = useMessages(messages);
	const now = useCurrentMinute();
	const group = report?.limitGroups.find(({ key }) => key === rule.group);
	if (report === undefined || group === undefined) return <span className={styles.quiet}>{t("notConnected")}</span>;
	const { state, percentLeft = 0, window, credit } = limitStanding(report, group, now);
	const { error, checkedAt } = report;
	const when = new Date(checkedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	return (
		<>
			<span className={styles.figures} data-limit-state={state}>
				{credit !== undefined ? (
					t("creditLeft", formatCredit(credit, locale))
				) : window === undefined ? (
					t("leftUnknown")
				) : (
					<>
						<span>
							{t("limitLeft", formatShare(percentLeft, 100), limitFullName(window, t))}
							{window.resetsAt === undefined ? "" : "\u00a0·"}
						</span>{" "}
						{window.resetsAt === undefined ? null : (
							<span>{t("resetsIn", formatDuration(window.resetsAt - now))}</span>
						)}
					</>
				)}
			</span>
			{error === undefined ? null : (
				<span className={styles.quiet}>{checkedAt > 0 ? t("stale", when) : t("failed")}</span>
			)}
		</>
	);
}

/** The resets the person may use by hand, if they have any. */
function RowResets({ report }: { readonly report: UsageReport }) {
	const resets = useLimitResetsText(report);
	return resets === undefined ? null : <span className={styles.quiet}>{resets}</span>;
}

/** Which models `rule` takes in, in a few words. */
function selectionText({ onlySelected, families, models }: PreferenceRule, t: UsageTexts): string {
	if (!onlySelected) return t("allModels");
	// A picked family's own models are in it already.
	const others = models.filter((id) => !families.includes(modelFamilyOf(id).key));
	const parts = [
		...families.map((key) => familyOfKey(key).label),
		...(others.length > 0 ? [t("modelCount", others.length)] : []),
	];
	return parts.length === 0 ? t("noModelsSelected") : parts.join(", ");
}

/** The row's ⋯: the moves its grip makes, for a keyboard and a phone. */
function RowMenu({
	rule,
	isFirst,
	isLast,
	onMove,
}: {
	readonly rule: PreferenceRule;
	readonly isFirst: boolean;
	readonly isLast: boolean;
	readonly onMove: (to: RowMove) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						aria-label={t("actionsFor", rule.name)}
						className={styles.menu}
						data-preference-menu={preferenceKeyText(rule)}
					/>
				}
			>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup>
						<Menu.Item disabled={isFirst} onClick={() => onMove("up")}>
							{t("moveUp")}
						</Menu.Item>
						<Menu.Item disabled={isLast} onClick={() => onMove("down")}>
							{t("moveDown")}
						</Menu.Item>
						<Menu.Separator />
						<Menu.Group>
							<Menu.GroupLabel>{t("moveTo")}</Menu.GroupLabel>
							{PREFERENCE_TIERS.filter((tier) => tier !== rule.tier).map((tier) => (
								<Menu.Item key={tier} onClick={() => onMove(tier)}>
									{t(PREFERENCE_TIER_TITLES[tier])}
								</Menu.Item>
							))}
						</Menu.Group>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Six dots, the usual sign for "drag me". Pi's icons have none. */
function GripMark() {
	return (
		<svg aria-hidden fill="currentColor" viewBox="0 0 24 24">
			{[6, 12, 18].map((y) => (
				<g key={y}>
					<circle cx="9" cy={y} r="1.75" />
					<circle cx="15" cy={y} r="1.75" />
				</g>
			))}
		</svg>
	);
}
