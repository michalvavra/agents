// Microsoft 365 on the server: the connection, the two approvals agents ask for, and its accounts with their sign-ins.
// roam-test: keeps no state

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { serveAccountStore } from "./account-store.ts";
import { ConnectionRegistry, serveConnection } from "./connection-server.ts";
import { SendApproval, WriteApproval } from "./contract.ts";
import { microsoft365Plugin } from "./plugin.ts";
import { removeLostSecrets } from "./sign-in-store.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [WriteApproval, SendApproval]);
	serveAccountStore(host);
	const connections = new ConnectionRegistry();
	// A connection's own object lives only while someone holds it, and a sign-in goes on after its page was left: the
	// listeners live as long as this object of the server's, and end at an apply.
	contribute(host, microsoft365Plugin.id("sign-in-listeners"), (listeners) => {
		listeners.open(
			async () => connections.open(),
			() => connections.close(),
		);
	});
	contribute(host, microsoft365Plugin.id("lost-secrets"), (cleanup) => {
		cleanup.onLive((ctx) => removeLostSecrets(ctx).finally(() => connections.settleCleanup()));
	});
	serveConnection(host, connections);
});
