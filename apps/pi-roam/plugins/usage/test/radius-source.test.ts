// Radius's prepaid credit from its billing API: what is asked, and answers that aren't a balance.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { radiusSource } from "../radius-source.server.ts";

const ACCESS = {
	gateway: "https://radius.example",
	principal: "ann",
	organization: "acme/one",
	token: async () => "secret-bearer",
};

afterEach(() => mock.restoreAll());

/** Radius's API answering `body`; what it was asked. */
function answering(body: unknown, status = 200) {
	return mock.method(globalThis, "fetch", async () => Response.json(body, { status })).mock;
}

describe("Radius's balance", () => {
	it("is there only while this Pi is signed in", () => {
		assert.equal(radiusSource(undefined), undefined);
		assert.equal(radiusSource(ACCESS)?.id, "radius");
	});

	it("is about the models of this Pi's own sign-in alone", () => {
		assert.equal(radiusSource(ACCESS)?.providerKind, "pi.radius.models");
	});

	it("is read from the organization's billing", async () => {
		const asked = answering({ currency: "EUR", balance: { available: 28.45 } });
		assert.deepEqual(await radiusSource(ACCESS)?.read(context), {
			credit: { remaining: 28.45, currency: "EUR" },
			windows: [],
		});
		assert.deepEqual(
			asked.calls.map((call) => String(call.arguments[0])),
			["https://radius.example/v1/organizations/acme%2Fone/billing/balance"],
		);
	});

	it("fails in words without the sign-in when there is no amount", async () => {
		answering({ balance: null });
		await assert.rejects(async () => radiusSource(ACCESS)?.read(context), {
			message: "Radius's billing balance named no available amount.",
		});
		answering({ error: "secret-bearer expired" }, 401);
		await assert.rejects(async () => radiusSource(ACCESS)?.read(context), {
			message: "Radius's billing balance answered 401.",
		});
	});
});
