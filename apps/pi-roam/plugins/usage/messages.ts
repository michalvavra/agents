// The texts people read, by key.

import { usagePlugin } from "./plugin.ts";

/** The plugin's texts. */
export const messages = usagePlugin.messages({
	en: {
		title: "Usage",
		tickView: "See the subscriptions",
		tickManage: "Also refresh the usage",
		tickStats: "Also see what the sessions used",
		tickUsage: "Usage of the subscriptions",
		notHere: "Usage isn't available here.",
		subscriptions: "Subscriptions",
		sessions: "Sessions",
		loading: "Loading…",
		refresh: "Refresh",
		refreshOne: (provider: string) => `Refresh ${provider}`,
		updated: "Updated",
		manage: "Manage",
		manageOne: (provider: string) => `Manage ${provider} in the browser`,
		noSources: "No subscriptions yet. Sign in to Radius or add a provider that reports its limits.",
		noLimits: "No limits reported",
		weekPeriod: "week",
		used: "Used",
		elapsed: "Time passed",
		resets: "Resets",
		resetsIn: (time: string) => `resets in ${time}`,
		resetDue: "resets now",
		creditLeft: (amount: string) => `${amount} left`,
		stale: (when: string) => `Couldn't refresh. Last read ${when}.`,
		failed: "Couldn't read the usage.",
		highest: (percent: string) => `Highest limit: ${percent}% used`,
		range: "Time range",
		lastDays: (days: number) => `${days} days`,
		metric: "Count by",
		answers: "Answers",
		tokens: "Tokens",
		cost: "Cost",
		paid: "Paid",
		covered: "On subscription",
		onApi: (amount: string) => `${amount}* on API`,
		breakdown: "Break down by",
		provider: "Provider",
		providers: (count: number) => (count === 1 ? "1 provider" : `${count} providers`),
		model: "Model",
		folder: "Folder",
		weekday: "Weekday",
		time: "Time",
		share: "Share",
		noFolder: "No folder",
		night: "Night (0–5)",
		morning: "Morning (6–11)",
		afternoon: "Afternoon (12–16)",
		evening: "Evening (17–21)",
		late: "Late (22–23)",
		answersPerSession: "Answers per session",
		tokensPerAnswer: "Tokens per answer",
		cached: "From cache",
		nothing: "No answers",
		noPrice: "No price reported",
		partlyPriced: (count: string) => `${count} answers had no price`,
		calendar: "Use per day, last 90 days",
		noSessions: "No answers in this time range.",
		coveredNote: "* Cost at API prices. Your subscription covers it.",
		problemAll: "The session stats couldn't be read",
		problemSome: (count: number) =>
			count === 1
				? "1 session couldn't be read and isn't counted"
				: `${count} sessions couldn't be read and aren't counted`,
		problemFolders: "The sessions' folders couldn't be read",
		problemHelp:
			"Pi Roam may store sessions differently now. Details are in the server log under “michalvavra.usage”.",
	},
});

/** The texts in one language, as `useMessages` gives them: what the pure helpers write names and notes with. */
export type UsageTexts = ReturnType<typeof messages.in>;
