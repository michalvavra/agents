// The kind as earlier versions declared it (1: Provider stats 0.1.0, 2: 0.2.0), kept so what was made under them goes on
// under the next one. Never changed: `contract.ts` evolves the last.

import {
	admin,
	arr,
	EpochMs,
	editor,
	lit,
	method,
	nul,
	num,
	obj,
	opt,
	participant,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { providerStatsPlugin } from "./plugin.ts";

const UsageWindow = obj({
	id: str(),
	name: str(),
	period: str(),
	usedPercent: num({ min: 0, max: 100 }),
	resetsAt: opt(EpochMs),
	windowMs: opt(num()),
});
const UsageReport = obj({
	id: str(),
	title: str(),
	plan: opt(str()),
	account: opt(str()),
	windows: arr(UsageWindow),
	credit: opt(obj({ remaining: num(), currency: str() })),
	note: opt(str()),
	error: opt(str()),
	checkedAt: EpochMs,
});
const UsageSnapshot = obj({ reports: arr(UsageReport), checkedAt: EpochMs });
const Used = { sessions: num(), answers: num(), tokens: num(), cached: num(), value: num(), unpriced: num() };
const StatRow = obj({ key: str(), ...Used });
const SessionStats = obj({
	checkedAt: EpochMs,
	today: str(),
	ranges: arr(
		obj({
			days: num(),
			total: obj(Used),
			models: arr(StatRow),
			folders: arr(StatRow),
			weekdays: arr(StatRow),
			times: arr(StatRow),
		}),
	),
	days: arr(obj({ day: str(), model: str(), ...Used })),
	problems: arr(obj({ what: union([lit("all"), lit("some"), lit("folders")]), count: num(), detail: str() })),
});

const ProviderStatsKindV1 = providerStatsPlugin.thing("overview", {
	version: 1,
	state: { snapshot: UsageSnapshot, sessions: SessionStats },
	methods: {
		usage: method(obj({}), UsageSnapshot),
		refresh: method(obj({ source: opt(str()) }), nul()),
		refreshSessions: method(obj({}), nul()),
	},
	ticks: {
		view: { label: messages.message("tickView"), for: "people", gives: ["snapshot"], atLeast: participant },
		manage: { label: messages.message("tickManage"), for: "people", gives: ["view", "refresh"], atLeast: editor },
		stats: {
			label: messages.message("tickStats"),
			for: "people",
			gives: ["manage", "sessions", "refreshSessions"],
			atLeast: admin,
		},
		read: { label: messages.message("tickUsage"), for: "agents", gives: ["usage", "refresh"], atLeast: participant },
	},
	seed: { name: "Provider stats", input: {} },
});

const UsageReportV2 = obj({
	id: str(),
	title: str(),
	manageUrl: opt(str()),
	plan: opt(str()),
	account: opt(str()),
	windows: arr(UsageWindow),
	credit: opt(obj({ remaining: num(), currency: str() })),
	note: opt(str()),
	error: opt(str()),
	checkedAt: EpochMs,
});
const StatGroupV2 = obj({ key: str(), ...Used, parts: arr(StatRow) });
const SessionStatsV2 = obj({
	checkedAt: EpochMs,
	today: str(),
	ranges: arr(
		obj({
			days: num(),
			total: obj(Used),
			providers: arr(StatGroupV2),
			models: arr(StatGroupV2),
			folders: arr(StatRow),
			weekdays: arr(StatRow),
			times: arr(StatRow),
		}),
	),
	days: arr(obj({ day: str(), provider: str(), model: str(), ...Used })),
	problems: arr(obj({ what: union([lit("all"), lit("some"), lit("folders")]), count: num(), detail: str() })),
});

export const ProviderStatsKindV2 = ProviderStatsKindV1.evolve((e) =>
	e.state("snapshot", obj({ reports: arr(UsageReportV2), checkedAt: EpochMs })).state("sessions", SessionStatsV2),
);
