// How limits are named: the bars, the sidebar's ring and the setting name one the same way.

import type { UsageWindow } from "./contract.ts";
import type { UsageTexts } from "./messages.ts";

/** "5h", "week": a limit's period in words. */
export function limitPeriodName(period: string, t: UsageTexts): string {
	return period === "7d" ? t("weekPeriod") : period;
}

/** "Claude, week". */
export function limitFullName({ name, period }: Pick<UsageWindow, "name" | "period">, t: UsageTexts): string {
	return t("limitName", name, limitPeriodName(period, t));
}
