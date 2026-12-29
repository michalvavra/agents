// What counts as an app's ID and as a tenant: pure functions the page and the server share. The tenant becomes part of an
// address at Microsoft, so nothing that could change that address passes.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseClientId, parseTenant } from "../account-fields.ts";

const GUID = "0a1b2c3d-1111-4222-8333-abcdefabcdef";

describe("parseClientId", () => {
	it("takes a GUID as Microsoft Entra shows it, and nothing else", () => {
		assert.equal(parseClientId(GUID), GUID);
		assert.equal(parseClientId(` ${GUID.toUpperCase()}\n`), GUID);
		for (const text of ["", "client", GUID.slice(1), `${GUID}0`, GUID.replaceAll("-", ""), `{${GUID}}`]) {
			assert.equal(parseClientId(text), undefined, text);
		}
	});
});

describe("parseTenant", () => {
	it("takes a directory's ID, a domain or Microsoft's own words, and common for nothing", () => {
		for (const [text, tenant] of [
			["", "common"],
			["  ", "common"],
			["Common", "common"],
			["organizations", "organizations"],
			["consumers", "consumers"],
			[GUID.toUpperCase(), GUID],
			["Example.com", "example.com"],
			["example.onmicrosoft.com", "example.onmicrosoft.com"],
			["xn--bcher-kva.example", "xn--bcher-kva.example"],
		] as const) {
			assert.equal(parseTenant(text), tenant, text);
		}
	});

	it("refuses whatever is no tenant, above all what would change the address", () => {
		for (const text of [
			"example",
			"..",
			"../common",
			"common/oauth2",
			"example.com/x",
			"example.com?x=1",
			"example.com#x",
			"example.com:443",
			"ann@example.com",
			"https://example.com",
			"example..com",
			"-example.com",
			"example.com.",
			"192.168.0.1",
			"exa mple.com",
			"%2e%2e",
			`${"a".repeat(64)}.com`,
			`${"a.".repeat(130)}com`,
		]) {
			assert.equal(parseTenant(text), undefined, text);
		}
	});
});
