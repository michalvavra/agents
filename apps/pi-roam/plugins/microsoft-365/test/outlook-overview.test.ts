// The lists apps show, against a stand-in for Microsoft: their rows, their links, and that a caller who left stops them.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOutlookOverview } from "../outlook-overview.ts";
import { jsonAnswer, LATER, microsoftStandIn, type SentRequest } from "./microsoft-stand-in.ts";

describe("createOutlookOverview", () => {
	it("lists unread mail and events for apps, only https links among them", async (t) => {
		const { accounts, graph, sent } = microsoftStandIn(t, LATER, ({ url }) =>
			url.includes("calendarView")
				? jsonAnswer({
						value: [
							{
								id: "e",
								subject: "Standup",
								start: { dateTime: "2026-12-26T09:00:00.0000000" },
								end: { dateTime: "2026-12-26T09:15:00.0000000" },
								onlineMeeting: { joinUrl: "javascript:alert(1)" },
							},
							{ id: "x", subject: "Off", isCancelled: true },
						],
					})
				: jsonAnswer({
						value: [
							{
								id: "m",
								subject: "Hi",
								from: { emailAddress: { address: "leo@example.com" } },
								webLink: "https://o/1",
							},
						],
						"@odata.nextLink": "https://graph.microsoft.com/next",
					}),
		);
		const overview = createOutlookOverview(accounts, graph);
		const mail = await overview.listUnreadMail(1);
		assert.ok(mail.kind === "mail" && mail.more);
		assert.deepEqual([mail.rows[0]?.from, mail.rows[0]?.link], ["leo@example.com", "https://o/1"]);
		assert.equal(new URL(sent[0]!.url).searchParams.get("$skip"), "10");
		const events = await overview.listEvents("2026-12-26T00:00:00Z", "2026-12-27T00:00:00Z");
		assert.ok(events.kind === "events" && events.rows.length === 1);
		assert.deepEqual([events.rows[0]?.start, events.rows[0]?.joinLink], ["2026-12-26T09:00:00Z", ""]);
		const nobody = microsoftStandIn(t, null, () => jsonAnswer({}));
		const signedOut = createOutlookOverview(nobody.accounts, nobody.graph);
		assert.deepEqual(await signedOut.listUnreadMail(0), { kind: "signIn" });
		assert.equal(nobody.sent.length, 0);
	});

	it("stops asking Microsoft once its caller left", async (t) => {
		const asked = Promise.withResolvers<void>();
		let waiting = 0;
		/** Never answers: only the request's own signal ends it. */
		const silent = ({ init }: SentRequest) =>
			new Promise<Response>((_answer, reject) => {
				init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
				if (++waiting === 2) asked.resolve();
			});
		const { accounts, graph } = microsoftStandIn(t, LATER, silent);
		const overview = createOutlookOverview(accounts, graph);
		const caller = new AbortController();
		const reads = Promise.allSettled([
			overview.listUnreadMail(0, undefined, caller.signal),
			overview.listEvents("2026-12-26T00:00:00Z", "2026-12-27T00:00:00Z", undefined, caller.signal),
		]);
		await asked.promise;
		const left = new Error("left");
		caller.abort(left);
		assert.deepEqual(await reads, [
			{ status: "rejected", reason: left },
			{ status: "rejected", reason: left },
		]);
	});
});
