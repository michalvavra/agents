// The resets a person can use on their subscription, in a few words: the page and the model preferences say the same.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { UsageReport } from "./contract.ts";
import { usableLimitResets } from "./limit-groups.ts";
import { messages } from "./messages.ts";
import { useCurrentMinute } from "./use-current-minute.ts";

/** "1 limit reset available, expires January 4"; `undefined` where there is none, or none is reported. */
export function useLimitResetsText(report: Pick<UsageReport, "limitResets">): string | undefined {
	const { t, locale } = useMessages(messages);
	const resets = usableLimitResets(report, useCurrentMinute());
	if (resets === undefined) return undefined;
	const { available, expiresAt } = resets;
	const said = t("limitResets", available);
	if (expiresAt === undefined) return said;
	const day = new Date(expiresAt).toLocaleDateString(locale, { day: "numeric", month: "long" });
	return t(available === 1 ? "limitResetExpires" : "limitResetsExpire", said, day);
}
