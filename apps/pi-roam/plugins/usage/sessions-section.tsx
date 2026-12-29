// Sessions: what Pi Roam's sessions used in the last 7, 30 or 90 days, read from their files once this shows.

import { useAction, useMessages, useWatch } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ChoiceSwitch } from "./choice-switch.tsx";
import type { UsageReport } from "./contract.ts";
import { messages } from "./messages.ts";
import { QuietNote } from "./quiet-note.tsx";
import { RefreshButton } from "./refresh-button.tsx";
import { SessionFigures } from "./session-figures.tsx";
import { SessionProblem } from "./session-problem.tsx";
import { STAT_RANGE_DAYS } from "./session-stats.ts";
import styles from "./sessions-section.module.css";
import { FRESH_FIGURES_MS, useFreshFigures } from "./use-fresh-figures.ts";
import type { UsageHeld } from "./usage-hold.ts";

/** The sessions' figures for a reader who may see them (`stats`); `reports` names their providers. */
export function SessionsSection({
	stats,
	reports,
}: {
	readonly stats: NonNullable<UsageHeld["can"]["stats"]>;
	readonly reports: readonly UsageReport[];
}) {
	const { t } = useMessages(messages);
	const action = useAction(stats);
	const read = useWatch(stats.sessions);
	const [days, setDays] = useState("30");
	// Its own action: a refresh nobody pressed turns no button and shows no failure of the connection.
	const quiet = useAction(stats);
	useFreshFigures(read === undefined ? Number.POSITIVE_INFINITY : read.checkedAt, () =>
		quiet.run((ctx) => stats.refreshSessions({ maxAge: FRESH_FIGURES_MS }, ctx)),
	);
	if (read === undefined || read.checkedAt === 0) return <QuietNote>{t("loading")}</QuietNote>;
	return (
		<section aria-label={t("sessions")} className={styles.section}>
			<div className={styles.bar}>
				<ChoiceSwitch
					label={t("range")}
					onChoose={setDays}
					options={STAT_RANGE_DAYS.map((range) => [String(range), t("lastDays", range)])}
					value={days}
				/>
				<RefreshButton
					at={read.checkedAt}
					label={t("refresh")}
					onRefresh={() => void action.run((ctx) => stats.refreshSessions({}, ctx))}
					pending={action.pending}
				/>
			</div>
			{read.problems.map((problem) => (
				<SessionProblem key={problem.what} problem={problem} />
			))}
			<SessionFigures days={Number(days)} reports={reports} stats={read} />
		</section>
	);
}
