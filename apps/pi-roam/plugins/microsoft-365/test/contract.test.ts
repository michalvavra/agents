// What a live Pi has stored, and what waits there for an answer, was made under these declarations: a fingerprint that
// changes without a new version breaks it.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Microsoft365Kind, SendApproval, WriteApproval } from "../contract.ts";

describe("Microsoft365Kind", () => {
	it("is version 5, over versions 1 to 4 as they were", () => {
		assert.deepEqual(
			Microsoft365Kind.info.versions

				.map(({ contract }) => [contract.name, contract.version, contract.fingerprint]),
			[
				["michalvavra.microsoft-365.connection", 1, "3a55a4c38634f328"],
				["michalvavra.microsoft-365.connection", 2, "b4589b5da26b1df2"],
				["michalvavra.microsoft-365.connection", 3, "c136c29890b23a35"],
				["michalvavra.microsoft-365.connection", 4, "89b13d4b35791b1e"],
				["michalvavra.microsoft-365.connection", 5, "3b1ab938118500b9"],
			],
		);
	});
});

describe("approval requests", () => {
	it("are version 1 as they were", () => {
		assert.deepEqual(
			[WriteApproval, SendApproval].map(({ name, version, fingerprint }) => [name, version, fingerprint]),
			[
				["michalvavra.microsoft-365.write", 1, "f127dc2d3f8cb350:bd7c2f12763ea21d"],
				["michalvavra.microsoft-365.send", 1, "9b56b8ba65dc542f:d67981ba7f2db673"],
			],
		);
	});
});
