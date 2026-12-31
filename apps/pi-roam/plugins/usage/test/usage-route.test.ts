// The page's piece of the address.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { usageRoute } from "../usage-route.ts";

it("reads the sections it writes, and refuses anything else", () => {
	for (const section of ["subscriptions", "sessions"] as const)
		assert.deepEqual(usageRoute.parse(usageRoute.format(section)), { value: section, inner: [] });
	assert.deepEqual([usageRoute.parse(["limits"]), usageRoute.parse(["sessions", "x"])], [undefined, undefined]);
});
