// Which subscription was read last and when, in a line below them all: a finger has no tooltip that says it.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { UsageReport } from "./contract.ts";
import { messages } from "./messages.ts";
import { QuietNote } from "./quiet-note.tsx";

/** Says that `refreshing` (a report's id) is being read, else whose figures are the newest; nothing before any are. */
export function RefreshStatus({
	reports,
	refreshing,
}: {
	readonly reports: readonly UsageReport[];
	readonly refreshing: string | undefined;
}) {
	const { t } = useMessages(messages);
	const running = reports.find(({ id }) => id === refreshing);
	if (running !== undefined) return <QuietNote>{t("refreshing", running.title)}</QuietNote>;
	const newest = reports
		.filter(({ checkedAt, windows, credit }) => checkedAt > 0 && (windows.length > 0 || credit !== undefined))
		.reduce<UsageReport | undefined>(
			(last, one) => (last && last.checkedAt >= one.checkedAt ? last : one),
			undefined,
		);
	if (newest === undefined) return null;
	return (
		<QuietNote>
			{t("refreshed", newest.title)} · <TimeAgo at={newest.checkedAt} />
		</QuietNote>
	);
}
