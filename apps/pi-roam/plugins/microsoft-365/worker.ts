// Microsoft 365 on a session's worker: the agents' tools, each that sends or changes something behind its approval.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { Microsoft365Kind } from "./contract.ts";
import { graphTools } from "./graph-tools.ts";
import { mailTools } from "./mail-tools.ts";
import { microsoft365Plugin } from "./plugin.ts";

const INSTRUCTIONS = `Leave \`connection\` out: the nearest one is used.
What is new: search_mail({ search: { folder: "inbox", unread: true, texts: true } }), with \`since\` for "today".
Find and read a mail: search_mail({ search: { query: "from:petr offer", top: 3, texts: true } }).
Answer one: draft_reply({ reply: { message: <its id>, text } }). send_draft only when asked to send.
Nothing here marks mail as read. \`links: true\` gives each mail's address in Outlook, for a list a person reads.`;

export default defineFacet((host) => {
	contribute(host, microsoft365Plugin.id("agent-tools"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const mail = mailTools(session);
		const graph = graphTools(session);
		thingTools(self, Microsoft365Kind, {
			description:
				"Microsoft 365 through Microsoft Graph: Outlook mail, calendar, and what else the sign-in allows.",
			instructions: INSTRUCTIONS,
			tools: () => [...mail.tools, ...graph.tools],
			hooks: [...mail.hooks, ...graph.hooks],
		});
	});
});
