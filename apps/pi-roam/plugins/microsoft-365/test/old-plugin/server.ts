// What version 0.3.3 left in a Pi: the seeded connection, and its sign-ins kept by that version's own code. Nothing of the
// connection is called here, so its kind is only named.

import { admin, defineFacet, method, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { microsoft365Plugin } from "./plugin.ts";
import { serveSignInRows } from "./sign-in-store.ts";

const messages = microsoft365Plugin.messages({ en: { tickManage: "Sign in and out" } });

const ConnectionKind = microsoft365Plugin.thing("connection", {
	version: 1,
	state: {},
	methods: { signOut: method(obj({})) },
	ticks: { manage: { label: messages.message("tickManage"), for: "people", gives: ["signOut"], atLeast: admin } },
	seed: { name: "Microsoft 365", input: {} },
});

export default defineFacet((host) => {
	serveSignInRows(host);
	thingServer(host, ConnectionKind, { implement: () => ({ signOut: async () => null }) });
});
