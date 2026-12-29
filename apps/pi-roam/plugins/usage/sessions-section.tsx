// Sessions: what Pi Roam's sessions used in the last 7, 30 or 90 days: totals, a calendar coloured by each day's most
// used provider, and a table. A provider opens to its models, and a model used through several providers to those.

import { IconButton, Notice, SegmentedControl, Table, Tooltip } from "@earendil-works/elanor-react";
import { ChevronRightIcon, useAction, useMessages, useWatch } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, Fragment, type KeyboardEvent, type ReactNode, useMemo, useState } from "react";
import { calendarOf } from "./calendar.ts";
import type { SessionStats, StatDay, StatGroup, StatProblem, StatRange, StatRow, UsageReport } from "./contract.ts";
import { count, dollars, share } from "./format.ts";
import { messages } from "./messages.ts";
import { Quiet, RefreshButton, type Tip, TipView, useTip } from "./parts.tsx";
import styles from "./stats.module.css";
import type { HeldStats } from "./stats-page.tsx";
import { FRESH_MS, useFresh } from "./use-fresh.ts";

type TipHandle = ReturnType<typeof useTip>;
type Used = Omit<StatRow, "key">;
type Metric = "sessions" | "answers" | "tokens";
type Breakdown = "provider" | "model" | "folder" | "weekday" | "time";

const METRICS: readonly Metric[] = ["sessions", "answers", "tokens"];
const BREAKDOWNS: readonly Breakdown[] = ["provider", "model", "folder", "weekday", "time"];
const ROWS_SHOWN = 10;
/** How many providers have a colour of their own (`stats.module.css`). */
const COLOURS = 6;

/** Providers as the page names and colours them. */
type Providers = { readonly nameOf: (id: string) => string; readonly colourOf: (id: string) => string };

export function SessionsSection({
	stats,
	reports,
}: {
	readonly stats: NonNullable<HeldStats["can"]["stats"]>;
	readonly reports: readonly UsageReport[];
}) {
	const { t } = useMessages(messages);
	const action = useAction(stats);
	const read = useWatch(stats.sessions);
	const [days, setDays] = useState("30");
	// Its own action: a refresh nobody pressed turns no button and shows no failure of the connection.
	const quiet = useAction(stats);
	useFresh(read === undefined ? Number.POSITIVE_INFINITY : read.checkedAt, () =>
		quiet.run((ctx) => stats.refreshSessions({ maxAge: FRESH_MS }, ctx)),
	);
	if (read === undefined || read.checkedAt === 0) return <Quiet>{t("loading")}</Quiet>;
	return (
		<section aria-label={t("sessions")} className={styles.section}>
			<div className={styles.bar}>
				<Choice
					label={t("range")}
					onChoose={setDays}
					options={["7", "30", "90"].map((value) => [value, t("lastDays", Number(value))])}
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
				<Problem key={problem.what} problem={problem} />
			))}
			<Stats days={Number(days)} reports={reports} stats={read} />
		</section>
	);
}

/** What couldn't be read, with the technical reason one press away. */
export function Problem({ problem: { what, count: sessions, detail } }: { readonly problem: StatProblem }) {
	const { t } = useMessages(messages);
	const title = what === "all" ? t("problemAll") : what === "some" ? t("problemSome", sessions) : t("problemFolders");
	return (
		<Notice.Root data-provider-stats-problem={what} live={false} semantic={what === "all" ? "negative" : "warning"}>
			<Notice.Icon />
			<Notice.Trigger>{title}</Notice.Trigger>
			<Notice.Detail>
				<span className={styles.detail}>{t("problemHelp")}</span>
				<code className={styles.detail}>{detail}</code>
			</Notice.Detail>
		</Notice.Root>
	);
}

export function Stats({
	stats,
	days,
	reports,
}: {
	readonly stats: SessionStats;
	readonly days: number;
	readonly reports: readonly UsageReport[];
}) {
	const { t } = useMessages(messages);
	const tip = useTip();
	const [metric, setMetric] = useState<Metric>("answers");
	const range = stats.ranges.find((one) => one.days === days);
	// By the longest range, so a provider keeps its colour whatever range shows.
	const longest = stats.ranges.at(-1)?.providers;
	const providers = useMemo((): Providers => {
		const titles = new Map(reports.map(({ id, title }) => [id, title]));
		const order = (longest ?? []).map(({ key }) => key);
		return {
			nameOf: (id) => titles.get(id) ?? id,
			colourOf: (id) => {
				const place = order.indexOf(id);
				return `var(--stats-colour-${place === -1 || place >= COLOURS ? "other" : place + 1})`;
			},
		};
	}, [reports, longest]);
	if (range === undefined) return null;
	return (
		<>
			<Totals tip={tip} total={range.total} />
			<Choice
				label={t("metric")}
				onChoose={(value) => setMetric(METRICS.find((one) => one === value) ?? "answers")}
				options={METRICS.map((one) => [one, t(one)])}
				value={metric}
			/>
			<Calendar days={days} metric={metric} providers={providers} stats={stats} tip={tip} />
			<BreakdownTable metric={metric} providers={providers} range={range} tip={tip} />
			<TipView handle={tip} />
		</>
	);
}

/** One of a few choices, always one chosen. */
function Choice({
	label,
	value,
	options,
	onChoose,
}: {
	readonly label: string;
	readonly value: string;
	readonly options: readonly (readonly [value: string, label: string])[];
	readonly onChoose: (value: string) => void;
}) {
	return (
		<div className={styles.choiceScroll}>
			<SegmentedControl.Root
				aria-label={label}
				className={styles.choice}
				density="compact"
				onValueChange={([next]) => {
					if (next !== undefined) onChoose(next);
				}}
				value={[value]}
			>
				{options.map(([one, text]) => (
					<SegmentedControl.Item key={one} value={one}>
						{text}
					</SegmentedControl.Item>
				))}
			</SegmentedControl.Root>
		</div>
	);
}

/** The four totals, each with what its number alone doesn't say. */
function Totals({ total, tip }: { readonly total: Used; readonly tip: TipHandle }) {
	const { t, locale } = useMessages(messages);
	const { sessions, answers, tokens, cached, paid, covered } = total;
	const per = (part: number, whole: number) => count(whole === 0 ? 0 : part / whole, locale);
	const { lines, note } = useCost()(total);
	const figures: readonly (readonly [Metric | "paid", string, Omit<Tip, "title">])[] = [
		["sessions", count(sessions, locale), { lines: [[t("answersPerSession"), per(answers, sessions)]] }],
		["answers", count(answers, locale), { lines: [[t("tokensPerAnswer"), per(tokens, answers)]] }],
		["tokens", count(tokens, locale), { lines: [[t("cached"), share(cached, tokens)]] }],
		["paid", dollars(paid, locale), { lines, ...(note === undefined ? {} : { note }) }],
	];
	return (
		<div className={styles.totals}>
			{figures.map(([key, figure, more]) => (
				<Tooltip.Trigger
					handle={tip}
					key={key}
					payload={{ title: `${t(key)}: ${figure}`, ...more }}
					render={
						// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the tooltip to a keyboard
						<div className={styles.total} tabIndex={0} />
					}
				>
					<span className={styles.faded}>{t(key)}</span>
					<strong>{figure}</strong>
					{key === "paid" && covered > 0 ? (
						<span className={styles.onApi}>{t("onApi", dollars(paid + covered, locale))}</span>
					) : null}
				</Tooltip.Trigger>
			))}
		</div>
	);
}

/** What some use cost: a cell's text, `*` where a subscription covers it, and a tooltip's lines and note. */
function useCost(): (used: Used) => { readonly text: string; readonly lines: Tip["lines"]; readonly note?: string } {
	const { t, locale } = useMessages(messages);
	return ({ paid, covered, unpriced, answers }) => {
		const lines: Tip["lines"][number][] = [];
		if (paid > 0) lines.push([t("paid"), dollars(paid, locale)]);
		if (covered > 0) lines.push([t("covered"), `${dollars(covered, locale)}*`]);
		const text = lines.length === 0 ? "—" : `${dollars(paid + covered, locale)}${covered > 0 ? "*" : ""}`;
		if (unpriced === 0) return { text, lines };
		return { text, lines, note: unpriced === answers ? t("noPrice") : t("partlyPriced", count(unpriced, locale)) };
	};
}

/** The last 90 days, a column a week; days outside the chosen range are faint. Arrow keys move between the days. */
function Calendar({
	stats,
	days,
	metric,
	providers,
	tip,
}: {
	readonly stats: SessionStats;
	readonly days: number;
	readonly metric: Metric;
	readonly providers: Providers;
	readonly tip: TipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const { cells, months, weeks } = useMemo(() => calendarOf(stats.today, stats.days), [stats.today, stats.days]);
	const [focused, setFocused] = useState(cells.length - 1);
	const highest = Math.max(1, ...stats.days.map((day) => day[metric]));
	const dated = (day: string, options: Intl.DateTimeFormatOptions) =>
		new Date(`${day}T12:00`).toLocaleDateString(locale, options);
	const move = (event: KeyboardEvent<HTMLDivElement>) => {
		const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const next = Math.min(cells.length - 1, Math.max(0, focused + step));
		setFocused(next);
		event.currentTarget.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus();
	};
	const costOf = useCost();
	const tipOf = (day: string, used: StatDay | undefined): Tip => {
		const title = dated(day, { weekday: "short", month: "short", day: "numeric" });
		if (used === undefined) return { title, lines: [], note: t("nothing") };
		return {
			title,
			lines: [
				[t("provider"), providers.nameOf(used.provider)],
				[t("model"), used.model],
				[t("sessions"), count(used.sessions, locale)],
				[t("answers"), count(used.answers, locale)],
				[t("tokens"), count(used.tokens, locale)],
				...costOf(used).lines,
			],
		};
	};
	const used = [...new Set(stats.days.map(({ provider }) => provider))];
	return (
		<div className={styles.calendarBlock}>
			{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The arrow keys move between days. */}
			<div
				aria-label={t("calendar")}
				className={styles.calendar}
				onKeyDown={move}
				// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A fieldset is a form's.
				role="group"
				style={{ "--weeks": weeks } as CSSProperties}
			>
				{months.map(({ week, day }) => (
					<span className={styles.month} key={day} style={{ gridColumn: week + 2 }}>
						{dated(day, { month: "short" })}
					</span>
				))}
				{["2026-01-05", "2026-01-07", "2026-01-09"].map((day, index) => (
					<span className={styles.weekday} key={day} style={{ gridRow: index * 2 + 2 }}>
						{dated(day, { weekday: "short" })}
					</span>
				))}
				{cells.map(({ day, week, weekday, used }, index) => {
					const style: CSSProperties & Record<`--${string}`, string> = {
						gridColumn: week + 2,
						gridRow: weekday + 2,
					};
					if (used !== undefined) {
						const strength = 0.3 + (0.7 * Math.log1p(used[metric])) / Math.log1p(highest);
						style["--colour"] = providers.colourOf(used.provider);
						style["--strength"] = `${Math.round(strength * 100)}%`;
					}
					const payload = tipOf(day, used);
					return (
						<Tooltip.Trigger
							aria-label={[
								payload.title,
								...payload.lines.map((line) => line.join(" ")),
								payload.note ?? "",
							].join(", ")}
							className={styles.day}
							data-cell={index}
							data-outside={cells.length - index > days ? "" : undefined}
							data-used={used === undefined ? undefined : ""}
							handle={tip}
							key={day}
							onFocus={() => setFocused(index)}
							payload={payload}
							style={style}
							tabIndex={index === focused ? 0 : -1}
						/>
					);
				})}
			</div>
			{used.length < 2 ? null : (
				<div className={styles.keys}>
					{used.map((id) => (
						<span className={styles.key} key={id}>
							<Swatch colour={providers.colourOf(id)} />
							{providers.nameOf(id)}
						</span>
					))}
				</div>
			)}
		</div>
	);
}

function Swatch({ colour }: { readonly colour: string }) {
	return <span aria-hidden className={styles.swatch} style={{ "--colour": colour } as CSSProperties} />;
}

/** A table's line: its name (and what goes with it), its figures, and the lines it opens to. */
type Line = {
	readonly row: StatRow;
	readonly name: string;
	readonly lead?: ReactNode;
	readonly aside?: string;
	readonly parts: readonly { readonly row: StatRow; readonly name: string }[];
};

function BreakdownTable({
	range,
	metric,
	providers,
	tip,
}: {
	readonly range: StatRange;
	readonly metric: Metric;
	readonly providers: Providers;
	readonly tip: TipHandle;
}) {
	const { t } = useMessages(messages);
	const [by, setBy] = useState<Breakdown>("provider");
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	const lines = useLines(range, metric, providers, by);
	const foldable = by === "provider" || by === "model";
	const toggle = (key: string) => {
		const next = new Set(open);
		if (!next.delete(key)) next.add(key);
		setOpen(next);
	};
	return (
		<div className={styles.breakdown}>
			<Choice
				label={t("breakdown")}
				onChoose={(value) => {
					setBy(BREAKDOWNS.find((one) => one === value) ?? "provider");
					setOpen(new Set());
				}}
				options={BREAKDOWNS.map((one) => [one, t(one)])}
				value={by}
			/>
			{lines.length === 0 ? (
				<Quiet>{t("noSessions")}</Quiet>
			) : (
				<>
					<Table.Container className={styles.tableScroll} fade>
						<table className={styles.table}>
							<thead>
								<tr>
									<th scope="col">{t(by)}</th>
									<th scope="col">{t(metric)}</th>
									<th scope="col">{t("share")}</th>
									<th scope="col">{t("cost")}</th>
								</tr>
							</thead>
							<tbody>
								{lines.map(({ row, name, lead, aside, parts }) => {
									const expanded = open.has(row.key);
									const figures = { metric, tip, whole: range.total[metric] };
									return (
										<Fragment key={row.key}>
											<FigureRow
												{...figures}
												name={name}
												onPress={parts.length > 0 ? () => toggle(row.key) : undefined}
												row={row}
											>
												{parts.length === 0 ? (
													foldable ? (
														<span className={styles.fold} />
													) : null
												) : (
													<IconButton
														aria-expanded={expanded}
														aria-label={name}
														className={styles.fold}
														onClick={(event) => {
															event.stopPropagation();
															toggle(row.key);
														}}
													>
														<ChevronRightIcon />
													</IconButton>
												)}
												{lead}
												<span className={styles.rowText}>
													<span>{name}</span>
													{aside === undefined ? null : <span className={styles.aside}>{aside}</span>}
												</span>
											</FigureRow>
											{expanded
												? parts.map((part) => (
														<FigureRow
															{...figures}
															key={part.row.key}
															name={`${name}, ${part.name}`}
															part
															row={part.row}
														>
															{part.name}
														</FigureRow>
													))
												: null}
										</Fragment>
									);
								})}
							</tbody>
						</table>
					</Table.Container>
					{range.total.covered > 0 ? <Quiet>{t("coveredNote")}</Quiet> : null}
				</>
			)}
		</div>
	);
}

/** The table's lines by `by`: weekdays and times in their own order, everything else the most used first. */
function useLines(range: StatRange, metric: Metric, { nameOf, colourOf }: Providers, by: Breakdown): readonly Line[] {
	const { t, locale } = useMessages(messages);
	const ranked = <Row extends StatRow>(rows: readonly Row[]) => rows.toSorted((a, b) => b[metric] - a[metric]);
	const partsOf = (group: StatGroup, name: (key: string) => string) =>
		ranked(group.parts).map((row) => ({ row, name: name(row.key) }));
	const plain = (rows: readonly StatRow[], name: (key: string) => string): readonly Line[] =>
		rows.map((row) => ({ row, name: name(row.key), parts: [] }));
	switch (by) {
		case "provider":
			return ranked(range.providers).map((row) => ({
				row,
				name: nameOf(row.key),
				lead: <Swatch colour={colourOf(row.key)} />,
				parts: partsOf(row, (model) => model),
			}));
		case "model":
			return ranked(range.models)
				.slice(0, ROWS_SHOWN)
				.map((row) => {
					const [only] = row.parts;
					const several = row.parts.length > 1;
					return {
						row,
						name: row.key,
						aside: several || only === undefined ? t("providers", row.parts.length) : nameOf(only.key),
						parts: several ? partsOf(row, nameOf) : [],
					};
				});
		case "folder":
			return plain(ranked(range.folders).slice(0, ROWS_SHOWN), (key) => (key === "" ? t("noFolder") : key));
		case "weekday":
			// 2026-01-05 is a Monday.
			return plain(range.weekdays, (key) =>
				new Date(2026, 0, 5 + Number(key)).toLocaleDateString(locale, { weekday: "long" }),
			);
		case "time":
			return plain(range.times, (key) => t(key as "night" | "morning" | "afternoon" | "evening" | "late"));
	}
}

/** One line of figures; the whole line opens it where it opens (its button is the keyboard's). */
function FigureRow({
	row,
	name,
	metric,
	whole,
	tip,
	part = false,
	onPress,
	children,
}: {
	readonly row: StatRow;
	readonly name: string;
	readonly metric: Metric;
	readonly whole: number;
	readonly tip: TipHandle;
	readonly part?: boolean;
	readonly onPress?: (() => void) | undefined;
	readonly children: ReactNode;
}) {
	const { t, locale } = useMessages(messages);
	const { sessions, answers, tokens, cached } = row;
	const cost = useCost()(row);
	const lines: Tip["lines"][number][] = [
		[t("sessions"), count(sessions, locale)],
		[t("answers"), count(answers, locale)],
		[t("tokens"), count(tokens, locale)],
		[t("cached"), share(cached, tokens)],
		...cost.lines,
	];
	const { note } = cost;
	return (
		<Tooltip.Trigger
			handle={tip}
			payload={{ title: name, lines, ...(note === undefined ? {} : { note }) }}
			render={
				<tr
					data-opens={onPress === undefined ? undefined : ""}
					data-part={part ? "" : undefined}
					onClick={onPress}
					tabIndex={onPress === undefined ? 0 : undefined}
				/>
			}
		>
			<th scope="row">
				<span className={styles.rowName}>{children}</span>
			</th>
			<td>{count(row[metric], locale)}</td>
			<td>{share(row[metric], whole)}</td>
			<td>{cost.text}</td>
		</Tooltip.Trigger>
	);
}
