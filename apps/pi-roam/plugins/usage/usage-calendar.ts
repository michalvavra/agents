// The calendar's days: 90 up to the server's day, a column a week from Monday, and how the arrow keys move between them.
// Days are names ("2026-12-29"), counted in UTC, so a reader's time zone and clock changes move none.

import type { StatDay } from "./contract.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const CALENDAR_DAYS = 90;

/** One day of the calendar and where it stands. */
export type CalendarCell = {
	readonly day: string;
	/** Its column, from 0. */
	readonly week: number;
	/** Its row, 0 Monday. */
	readonly weekday: number;
	readonly used: StatDay | undefined;
};

/** The calendar: its days in order, each month's first day and column, and how many columns there are. */
export type UsageCalendar = {
	readonly cells: readonly CalendarCell[];
	readonly months: readonly { readonly day: string; readonly week: number }[];
	readonly weeks: number;
};

/** The calendar ending on `today`, with what each of `days` used. */
export function usageCalendar(today: string, days: readonly StatDay[]): UsageCalendar {
	const last = Date.parse(`${today}T00:00Z`);
	const first = last - (CALENDAR_DAYS - 1) * DAY_MS;
	const shift = weekdayOf(first);
	const byDay = new Map(days.map((one) => [one.day, one]));
	const cells: CalendarCell[] = [];
	const months: { readonly day: string; readonly week: number }[] = [];
	for (let index = 0; index < CALENDAR_DAYS; index++) {
		const at = first + index * DAY_MS;
		const day = new Date(at).toISOString().slice(0, 10);
		const week = Math.floor((index + shift) / 7);
		const before = months.at(-1);
		// A month is named over the week it starts in, unless the last name stands right beside it.
		if (before?.day.slice(0, 7) !== day.slice(0, 7)) {
			if (before !== undefined && week - before.week < 2) months.pop();
			months.push({ day, week });
		}
		cells.push({ day, week, weekday: weekdayOf(at), used: byDay.get(day) });
	}
	return { cells, months, weeks: (cells.at(-1)?.week ?? 0) + 1 };
}

function weekdayOf(at: number): number {
	return (new Date(at).getUTCDay() + 6) % 7;
}

const KEY_STEPS: ReadonlyMap<string, number> = new Map([
	["ArrowUp", -1],
	["ArrowDown", 1],
	["ArrowLeft", -7],
	["ArrowRight", 7],
]);

/**
 * The cell `key` moves to from cell `from` of `count`: up and down a day, left and right a week, stopping at the first
 * and the last day. `undefined`: no key of the calendar's.
 */
export function calendarStep(key: string, from: number, count: number): number | undefined {
	const step = KEY_STEPS.get(key);
	return step === undefined ? undefined : Math.min(count - 1, Math.max(0, from + step));
}
