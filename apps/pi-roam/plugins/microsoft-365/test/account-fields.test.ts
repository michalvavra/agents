// What counts as an app's ID, a tenant and a redirect URI: pure functions the page and the server share. The tenant
// becomes part of an address at Microsoft, so nothing that could change that address passes; a listener opens at the
// redirect URI, so nothing but this machine's own passes.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseClientId, parseRedirectUri, parseTenant } from "../account-fields.ts";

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

describe("parseRedirectUri", () => {
	it("takes an address of this machine as it is written, and nothing else", () => {
		const longest = `http://localhost:8400/${"a".repeat(234)}`;
		for (const [text, redirectUri] of [
			["", ""],
			["  ", ""],
			["http://localhost:53134/callback", "http://localhost:53134/callback"],
			[" http://127.0.0.1:8400/Auth/Back/\n", "http://127.0.0.1:8400/Auth/Back/"],
			["http://localhost:1024", "http://localhost:1024"],
			["http://localhost:65535/", "http://localhost:65535/"],
			["http://localhost:8400/a@b:c", "http://localhost:8400/a@b:c"],
			[longest, longest],
			[`${longest}a`, undefined],
			["localhost:8400/callback", undefined],
			["https://localhost:8400/callback", undefined],
			["http://localhost/callback", undefined],
			["http://localhost:/callback", undefined],
			["http://localhost:0/callback", undefined],
			["http://localhost:1023/callback", undefined],
			["http://localhost:65536/callback", undefined],
			["http://localhost:08400/callback", undefined],
			["http://0.0.0.0:8400/callback", undefined],
			["http://[::]:8400/callback", undefined],
			["http://[::1]:8400/callback", undefined],
			["http://127.0.0.2:8400/callback", undefined],
			["http://127.1:8400/callback", undefined],
			["http://192.168.0.1:8400/callback", undefined],
			["http://example.com:8400/callback", undefined],
			["http://localhost.example.com:8400/callback", undefined],
			["http://localhost:8400@example.com/callback", undefined],
			["http://ann@localhost:8400/callback", undefined],
			["http://ann:word@localhost:8400/callback", undefined],
			["http://localhost:8400\\@example.com/callback", undefined],
			["http://localhost:8400/callback?x=1", undefined],
			["http://localhost:8400/callback?", undefined],
			["http://localhost:8400/callback#x", undefined],
			["http://localhost:8400/call back", undefined],
			["http://localhost:8400/call\nback", undefined],
			["http://localhost:8400//example.com", undefined],
			["http://localhost:8400/.//example.com", undefined],
		] as const) {
			assert.equal(parseRedirectUri(text), redirectUri, text);
		}
	});
});
