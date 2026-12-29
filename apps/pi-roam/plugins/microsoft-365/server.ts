// Microsoft 365 on the server: the connection, the two approvals agents ask for, and the kept sign-ins.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { ConnectionRegistry } from "./connection-registry.ts";
import { serveConnection } from "./connection-server.ts";
import { SendApproval, WriteApproval } from "./contract.ts";
import { microsoft365Plugin } from "./plugin.ts";
import { serveSignInRows } from "./sign-in-store.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [WriteApproval, SendApproval]);
	serveSignInRows(host);
	const connections = new ConnectionRegistry();
	// A connection's own object lives only while someone holds it, and a sign-in goes on after its page was left: the
	// listeners live as long as this object of the server's, and end at an apply.
	contribute(host, microsoft365Plugin.id("sign-in-listeners"), (listeners) => {
		listeners.open(
			async () => connections.open(),
			() => connections.close(),
		);
	});
	serveConnection(host, connections);
});
