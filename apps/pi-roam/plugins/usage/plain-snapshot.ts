// The figures alone, as the agents' `usage` and `refresh` get them, and the shapes of earlier versions of the kind, for
// pages and sessions that still hold one. Pure.

import type { UsageFigures, UsageSnapshot, UsageSnapshotV1, UsageSnapshotV2 } from "./contract.ts";
import { usableLimitResets } from "./limit-resets.ts";

/** `snapshot` at `now` without what the sources declare about their models, and without resets nobody has any more. */
export function plainSnapshot({ reports, checkedAt }: UsageSnapshot, now: number): UsageFigures {
	return {
		reports: reports.map((report) => {
			const {
				covered: _covered,
				billing: _billing,
				providerKind: _kind,
				limitGroups: _groups,
				limitResets: _resets,
				windows,
				...figures
			} = report;
			const limitResets = usableLimitResets(report, now);
			return {
				...figures,
				windows: windows.map(({ group: _group, modelPrefixes: _prefixes, ...window }) => window),
				...(limitResets === undefined ? {} : { limitResets }),
			};
		}),
		checkedAt,
	};
}

/** `figures` as version 1 of the kind had them: without resets. */
export function figuresOfV1({ reports, checkedAt }: UsageFigures): UsageSnapshotV1 {
	return { reports: reports.map(({ limitResets: _resets, ...report }) => report), checkedAt };
}

/** `snapshot` as version 2 of the kind had it: without resets. */
export function snapshotOfV2({ reports, checkedAt }: UsageSnapshot): UsageSnapshotV2 {
	return { reports: reports.map(({ limitResets: _resets, ...report }) => report), checkedAt };
}
