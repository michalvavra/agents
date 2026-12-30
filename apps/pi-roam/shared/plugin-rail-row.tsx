// "Plugin" at the end of a thing's row in the sidebar, for things that come from these plugins. Pi Roam itself writes a
// kind's title there, and only where two rows share a name. A row's `line` is its own place for such words
// (`CodingRailRows`), so Pi gives it the look, the room beside a long name and the row's menu.

import type { KindName } from "@earendil-works/pi-roam/v1";
import type { CodingRailRow, RailRow } from "@earendil-works/pi-roam/v1/web/coding";

/** The sidebar's look of `kind`'s things, to contribute to `CodingRailRows`. */
export function pluginRailRow(kind: KindName): CodingRailRow {
	return { kind, line: PluginRowEnd };
}

/** The row's end. It stands in place of Pi's own words, so it says the kind's title where Pi would. */
function PluginRowEnd({ row }: { readonly row: RailRow }) {
	return row.kind === "thing" ? <span>{row.kindTitle ?? "Plugin"}</span> : null;
}
