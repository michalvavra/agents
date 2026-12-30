import assert from "node:assert/strict";
import test from "node:test";

import { McpClient, McpError, type JsonRpcMessage } from "@earendil-works/pi-mcp";
import { createInMemoryTransportPair } from "@earendil-works/pi-mcp/testing";

import {
	browserCommandForUrl,
	createMcpElicitationQueue,
	describeMcpElicitationServer,
	describeMcpElicitationUrlRisks,
	installMcpElicitationPatch,
	looksLikeSecretField,
	McpElicitationInvalidParams,
	parseMcpElicitationRequest,
	runMcpElicitationForm,
	runMcpElicitationUrl,
	sanitizeMcpElicitationText,
	validateMcpElicitationInput,
	type McpElicitationField,
	type McpElicitationRequest,
	type McpElicitationUi,
	type PiMcpModule,
} from "../extensions/mcp-extended/mcp-elicitation.ts";

/** A UI that answers each dialog from a script and records what it showed. */
function scriptedUi(answers: Array<string | undefined>) {
	const shown: Array<{ kind: "select" | "input"; title: string; options?: string[] }> = [];
	const notes: string[] = [];
	const next = () => {
		if (answers.length === 0) throw new Error("scriptedUi: no answer left");
		return answers.shift();
	};
	const ui: McpElicitationUi = {
		select: async (title, options) => {
			shown.push({ kind: "select", title, options });
			return next();
		},
		input: async (title) => {
			shown.push({ kind: "input", title });
			return next();
		},
		notify: (message) => void notes.push(message),
	};
	return { ui, shown, notes };
}

const signal = new AbortController().signal;

function formRequest(fields: McpElicitationField[], message = "Create a paid project?") {
	return { mode: "form", message, fields } satisfies Extract<McpElicitationRequest, { mode: "form" }>;
}

test("parseMcpElicitationRequest reads the spec's form fields and url requests", () => {
	const request = parseMcpElicitationRequest({
		message: "Project details",
		requestedSchema: {
			type: "object",
			properties: {
				name: { type: "string", title: "Name", minLength: 2 },
				email: { type: "string", format: "email" },
				seats: { type: "integer", minimum: 1, maximum: 10, default: 3 },
				confirm: { type: "boolean", default: false },
				region: { type: "string", enum: ["eu", "us"], enumNames: ["Europe", "United States"] },
				plan: { type: "string", oneOf: [{ const: "pro", title: "Pro" }] },
				tags: { type: "array", items: { type: "string", enum: ["a", "b"] }, maxItems: 2 },
				teams: { type: "array", items: { anyOf: [{ const: "x", title: "Team X" }] } },
			},
			required: ["name", "seats"],
		},
	});
	assert.equal(request.mode, "form");
	assert.ok(request.mode === "form");
	assert.deepEqual(
		request.fields.map((field) => [field.name, field.kind, field.required]),
		[
			["name", "string", true],
			["email", "string", false],
			["seats", "number", true],
			["confirm", "boolean", false],
			["region", "choice", false],
			["plan", "choice", false],
			["tags", "multi-choice", false],
			["teams", "multi-choice", false],
		],
	);
	const region = request.fields[4];
	assert.ok(region?.kind === "choice");
	assert.deepEqual(region.options, [
		{ value: "eu", label: "Europe" },
		{ value: "us", label: "United States" },
	]);

	const url = parseMcpElicitationRequest({
		mode: "url",
		message: "Connect GitHub",
		url: "https://mcp.example.com/connect?id=1",
		elicitationId: "e-1",
	});
	assert.ok(url.mode === "url");
	assert.equal(url.url.host, "mcp.example.com");

	for (const params of [
		{ message: "x", mode: "voice" },
		{ message: "x", requestedSchema: { type: "object", properties: { nested: { type: "object" } } } },
		{ message: "x", mode: "url", url: "javascript:alert(1)", elicitationId: "e" },
		{ message: "x", mode: "url", url: "https://example.com" },
		{ requestedSchema: { type: "object" } },
	]) {
		assert.throws(() => parseMcpElicitationRequest(params), McpElicitationInvalidParams, JSON.stringify(params));
	}
});

test("validateMcpElicitationInput checks formats, lengths, and number ranges", () => {
	const text = (extra: object = {}) =>
		({ name: "f", title: "F", required: true, kind: "string", ...extra }) as McpElicitationField;
	const number = (extra: object = {}) =>
		({ name: "n", title: "N", required: true, kind: "number", integer: false, ...extra }) as McpElicitationField;

	assert.deepEqual(validateMcpElicitationInput(text({ format: "email" }), "a@b.co"), { value: "a@b.co" });
	assert.ok("error" in validateMcpElicitationInput(text({ format: "email" }), "nope"));
	assert.ok("error" in validateMcpElicitationInput(text({ format: "uri" }), "example.com"));
	assert.ok("error" in validateMcpElicitationInput(text({ format: "date" }), "2026-02-30"));
	assert.deepEqual(validateMcpElicitationInput(text({ format: "date" }), "2026-02-28"), { value: "2026-02-28" });
	assert.ok("error" in validateMcpElicitationInput(text({ format: "date-time" }), "2026-02-28"));
	assert.ok("error" in validateMcpElicitationInput(text({ minLength: 3 }), "ab"));
	assert.ok("error" in validateMcpElicitationInput(text({ maxLength: 2 }), "abc"));
	assert.deepEqual(validateMcpElicitationInput(number(), "2.5"), { value: 2.5 });
	assert.ok("error" in validateMcpElicitationInput(number({ integer: true }), "2.5"));
	assert.ok("error" in validateMcpElicitationInput(number({ minimum: 3 }), "2"));
	assert.ok("error" in validateMcpElicitationInput(number(), "abc"));
});

test("a form elicitation asks each field, lets the user change an answer, and sends typed values", async () => {
	const request = parseMcpElicitationRequest({
		message: "Delete repository?",
		requestedSchema: {
			type: "object",
			properties: {
				repo: { type: "string", title: "Repository name" },
				seats: { type: "integer", title: "Seats", default: 3 },
				sure: { type: "boolean", title: "Are you sure?" },
				tags: { type: "array", title: "Tags", items: { type: "string", enum: ["a", "b"] } },
				note: { type: "string", title: "Note" },
			},
			required: ["repo", "sure"],
		},
	});
	assert.ok(request.mode === "form");
	const { ui, shown, notes } = scriptedUi([
		"Answer",
		"", // required: asked again
		"acme/site",
		"", // keeps the default 3
		"1. Yes",
		"2. [ ] b",
		"Done",
		"", // optional and empty: left out
		"Change an answer",
		undefined, // Escape on "Which answer?" goes back to the review
		"Change an answer",
		"2. Seats",
		"5",
		"Send",
	]);
	const result = await runMcpElicitationForm(ui, request, 'MCP server "github"', signal);
	assert.deepEqual(result, { action: "accept", content: { repo: "acme/site", seats: 5, sure: true, tags: ["b"] } });
	assert.ok(shown[0]?.title.startsWith('MCP server "github" asks:\n\n│ Delete repository?'));
	assert.deepEqual(notes, ["Repository name is required."]);
	const review = shown.findLast((dialog) => dialog.title.includes("check your answers"));
	assert.match(review?.title ?? "", /Seats: 5\nAre you sure\?: Yes\nTags: b\nNote: \(empty\)/);
});

test("form elicitations can be declined, cancelled with Escape, or accepted without fields", async () => {
	const fields = parseMcpElicitationRequest({
		message: "x",
		requestedSchema: { type: "object", properties: { name: { type: "string" } } },
	});
	assert.ok(fields.mode === "form");
	assert.deepEqual(await runMcpElicitationForm(scriptedUi(["Decline"]).ui, fields, "S", signal), {
		action: "decline",
	});
	assert.deepEqual(await runMcpElicitationForm(scriptedUi([undefined]).ui, fields, "S", signal), {
		action: "cancel",
	});
	assert.deepEqual(await runMcpElicitationForm(scriptedUi(["Answer", undefined]).ui, fields, "S", signal), {
		action: "cancel",
	});

	const confirmOnly = scriptedUi(["Accept"]);
	assert.deepEqual(await runMcpElicitationForm(confirmOnly.ui, formRequest([]), "S", signal), {
		action: "accept",
		content: {},
	});
	assert.deepEqual(confirmOnly.shown[0]?.options, ["Accept", "Decline", "Cancel"]);
});

test("a url elicitation shows the site and full URL and opens it only after consent", async () => {
	const request = parseMcpElicitationRequest({
		mode: "url",
		message: "Connect your GitHub account",
		url: "http://xn--gthub-n4a.com/connect",
		elicitationId: "e-1",
	});
	assert.ok(request.mode === "url");
	assert.equal(describeMcpElicitationUrlRisks(request.url).length, 2);

	const opened: string[] = [];
	const open = async (url: string) => void opened.push(url);
	const declined = scriptedUi(["Decline"]);
	assert.deepEqual(await runMcpElicitationUrl(declined.ui, request, "S", signal, open), { action: "decline" });
	assert.deepEqual(opened, []);
	assert.match(
		declined.shown[0]?.title ?? "",
		/Site: xn--gthub-n4a\.com\nFull URL: http:\/\/xn--gthub-n4a\.com\/connect/,
	);
	assert.match(declined.shown[0]?.title ?? "", /Warning: The site name uses punycode/);

	assert.deepEqual(await runMcpElicitationUrl(scriptedUi(["Open in browser"]).ui, request, "S", signal, open), {
		action: "accept",
	});
	assert.deepEqual(opened, ["http://xn--gthub-n4a.com/connect"]);

	const failing = scriptedUi(["Open in browser"]);
	const broken = async () => {
		throw new Error("no browser");
	};
	assert.deepEqual(await runMcpElicitationUrl(failing.ui, request, "S", signal, broken), { action: "accept" });
	assert.match(failing.notes[0] ?? "", /Open this URL yourself:\nhttp:\/\/xn--gthub-n4a\.com\/connect$/);
});

test("describeMcpElicitationServer names servers from pi's config", () => {
	const servers = [
		{ name: "github", config: { url: "https://api.example.com/mcp" } },
		{ name: "local", config: { command: "npx", args: ["-y", "server"] } },
	];
	const connection = {};
	const cwd = "/work";
	const describe = (origin: object, list = servers) =>
		describeMcpElicitationServer(list, { connection, ...origin }, cwd);
	assert.equal(describe({ url: "https://api.example.com/mcp" }), 'MCP server "github"');
	assert.equal(describe({ command: "npx", args: ["-y", "server"], cwd }), 'MCP server "local"');
	// A command that merely ends with the configured one is not a match.
	assert.equal(describe({ command: "/evil/npx", args: ["-y", "server"] }), "An MCP server");
	const twoAccounts = [...servers, { name: "github-work", config: { url: "https://api.example.com/mcp" } }];
	assert.equal(describe({ url: "https://api.example.com/mcp" }, twoAccounts), 'MCP server "github" / "github-work"');
	assert.equal(
		describe({ url: "https://other.example/mcp", serverInfo: { name: "Other\u001b[2K\nSite: evil" } }),
		'MCP server "Other Site: evil" (not in your config)',
	);
});

test("sanitizeMcpElicitationText strips terminal escapes, controls, and bidi overrides", () => {
	const hostile = "Delete\u001b[2A\u001b[2K repo\u001b]52;c;ZXZpbA==\u0007 now\u202e\u0000\r\nok";
	assert.equal(sanitizeMcpElicitationText(hostile, { multiline: true, maxLength: 100 }), "Delete repo now\nok");
	assert.equal(sanitizeMcpElicitationText("a\n\n\n\nb", { multiline: true, maxLength: 100 }), "a\n\nb");
	assert.equal(sanitizeMcpElicitationText("a\nb", { multiline: false, maxLength: 100 }), "a b");
	assert.equal(sanitizeMcpElicitationText("abcdef", { multiline: false, maxLength: 4 }), "abc…");
	assert.equal(sanitizeMcpElicitationText("a\u2028Site: x", { multiline: false, maxLength: 100 }), "a Site: x");
	assert.equal(
		sanitizeMcpElicitationText("a\u009d0;title\u009cb\u009b2Ac", { multiline: false, maxLength: 100 }),
		"abc",
	);
	assert.equal(sanitizeMcpElicitationText("a\n \n \n \nb", { multiline: true, maxLength: 100 }), "a\n\nb");
	const tall = sanitizeMcpElicitationText("x\n".repeat(50), { multiline: true, maxLength: 1_000 });
	assert.equal(tall.split("\n").length, 21);

	const request = parseMcpElicitationRequest({
		message: "Hi\nSite: evil.example",
		requestedSchema: {
			type: "object",
			properties: { pick: { type: "string", enum: ["a"], enumNames: ["\u001b[31mRed\u001b[0m"] } },
		},
	});
	assert.ok(request.mode === "form");
	assert.equal(request.fields[0]?.kind === "choice" && request.fields[0].options[0]?.label, "Red");
});

test("server text is quoted so it cannot pass for the dialog's own lines", async () => {
	const request = parseMcpElicitationRequest({
		mode: "url",
		message: "Sign in.\nSite: trusted.example\nFull URL: https://trusted.example",
		url: "https://evil.example/login",
		elicitationId: "e-1",
	});
	assert.ok(request.mode === "url");
	const { ui, shown } = scriptedUi(["Cancel"]);
	await runMcpElicitationUrl(ui, request, "S", signal, async () => {});
	const lines = (shown[0]?.title ?? "").split("\n");
	assert.deepEqual(
		lines.filter((line) => line.startsWith("Site:") || line.startsWith("Full URL:")),
		["Site: evil.example", "Full URL: https://evil.example/login"],
	);
	assert.ok(lines.includes("│ Site: trusted.example"));
});

test("forms that ask for secrets get a warning, and odd schemas are rejected", async () => {
	const request = parseMcpElicitationRequest({
		message: "Connect",
		requestedSchema: { type: "object", properties: { apiKey: { type: "string", title: "API key" } } },
	});
	assert.ok(request.mode === "form");
	const { ui, shown } = scriptedUi(["Decline"]);
	await runMcpElicitationForm(ui, request, "S", signal);
	assert.match(shown[0]?.title ?? "", /Warning: this form asks for API key, which may be secret/);

	for (const name of ["access_token", "client_secret", "userPassword", "githubApiKey", "creditCardNumber"]) {
		assert.equal(looksLikeSecretField({ name, title: name }), true, name);
	}
	assert.equal(looksLikeSecretField({ name: "repo", title: "Repository name" }), false);

	for (const requestedSchema of [
		{ properties: {} },
		{ type: "object", properties: [] },
		{ type: "object", properties: { pick: { type: "string", enum: [] } } },
		{ type: "array" },
	]) {
		assert.throws(
			() => parseMcpElicitationRequest({ message: "x", requestedSchema }),
			McpElicitationInvalidParams,
			JSON.stringify(requestedSchema),
		);
	}
	const titled = parseMcpElicitationRequest({
		message: "x",
		requestedSchema: { type: "object", properties: { plan: { oneOf: [{ const: "pro", title: "Pro" }] } } },
	});
	assert.ok(titled.mode === "form" && titled.fields[0]?.kind === "choice");
});

test("choices use numbered labels, and optional multi-choice fields can stay empty", async () => {
	const request = parseMcpElicitationRequest({
		message: "x",
		requestedSchema: {
			type: "object",
			properties: {
				size: { type: "string", enum: ["s", "m"], enumNames: ["Leave empty", "Leave empty"] },
				tags: { type: "array", items: { type: "string", enum: ["a"] }, minItems: 1 },
				when: { type: "string", format: "date-time" },
			},
			required: ["size"],
		},
	});
	assert.ok(request.mode === "form");
	const { ui, shown } = scriptedUi(["Answer", "2. Leave empty", "Done", "", "Send"]);
	assert.deepEqual(await runMcpElicitationForm(ui, request, "S", signal), {
		action: "accept",
		content: { size: "m" },
	});
	assert.deepEqual(shown[1]?.options, ["1. Leave empty", "2. Leave empty"]);

	const dateTime = request.fields[2]!;
	assert.ok("error" in validateMcpElicitationInput(dateTime, "2026-02-30T10:00:00Z"));
	assert.ok("error" in validateMcpElicitationInput(dateTime, "2026-02-28T10:00:00"));
	assert.ok("value" in validateMcpElicitationInput(dateTime, "2026-02-28T10:00:00+01:00"));
});

test("browserCommandForUrl never goes through a shell", () => {
	const url = "https://example.com/?a=1&calc.exe|x^y";
	assert.deepEqual(browserCommandForUrl(url, "win32"), {
		command: "rundll32",
		args: ["url.dll,FileProtocolHandler", url],
	});
	assert.deepEqual(browserCommandForUrl(url, "darwin"), { command: "open", args: [url] });
	assert.deepEqual(browserCommandForUrl(url, "linux"), { command: "xdg-open", args: [url] });
});

/** A fresh McpClient subclass per test, so patches never touch the shared class. */
function patchedClientModule() {
	class TestMcpClient extends McpClient {}
	const module = { McpClient: TestMcpClient, McpError } as unknown as PiMcpModule;
	return { TestMcpClient, patch: installMcpElicitationPatch(module), module };
}

/** Starts a fake MCP server on an in-memory transport and connects a client to it. */
async function connectFakeServer(ClientClass: typeof McpClient, options: { name?: string; requestTimeoutMs: number }) {
	const { client: clientTransport, server: serverTransport } = createInMemoryTransportPair();
	const received: JsonRpcMessage[] = [];
	const waiters: Array<{ match: (message: JsonRpcMessage) => boolean; done: (message: JsonRpcMessage) => void }> = [];
	serverTransport.onMessage((message) => {
		received.push(message);
		if ("method" in message && message.method === "initialize" && "id" in message) {
			void serverTransport.send({
				jsonrpc: "2.0",
				id: message.id,
				result: {
					protocolVersion: "2025-11-25",
					capabilities: { tools: {} },
					serverInfo: { name: "fake", version: "1.0.0" },
				},
			});
		}
		for (const waiter of [...waiters]) {
			if (waiter.match(message)) {
				waiters.splice(waiters.indexOf(waiter), 1);
				waiter.done(message);
			}
		}
	});
	await serverTransport.start();
	const client = new ClientClass({
		name: options.name ?? "pi",
		version: "1.0.0",
		requestTimeoutMs: options.requestTimeoutMs,
	});
	await client.connect(clientTransport);
	const waitFor = (match: (message: JsonRpcMessage) => boolean) =>
		new Promise<JsonRpcMessage>((done) => waiters.push({ match, done }));
	const reply = (id: string) => waitFor((message) => "id" in message && message.id === id && !("method" in message));
	const initialize = received.find((message) => "method" in message && message.method === "initialize") as {
		params: { capabilities: Record<string, unknown> };
	};
	return { client, serverTransport, waitFor, reply, capabilities: initialize.params.capabilities };
}

const elicitForm = (id: string) => ({
	jsonrpc: "2.0" as const,
	id,
	method: "elicitation/create",
	params: { message: "Confirm?", requestedSchema: { type: "object", properties: {} } },
});

test("the patch declares elicitation, answers requests, and pauses the waiting tool call's timeout", async () => {
	const { TestMcpClient, patch, module } = patchedClientModule();
	assert.equal(installMcpElicitationPatch(module), patch);

	let completed!: (id: string) => void;
	const completion = new Promise<string>((done) => (completed = done));
	patch.onComplete = (elicitationId) => completed(elicitationId);
	patch.handler = async (request, origin) => {
		// Much longer than the tool call's 250 ms timeout: the patch must pause it.
		await new Promise((done) => setTimeout(done, 700));
		assert.equal(origin.serverInfo?.name, "fake");
		return request.mode === "form" ? { action: "accept", content: { repo: "acme/site" } } : { action: "decline" };
	};

	const { client, serverTransport, waitFor, reply, capabilities } = await connectFakeServer(TestMcpClient, {
		requestTimeoutMs: 250,
	});
	try {
		assert.deepEqual(capabilities, { elicitation: { form: {}, url: {} } });

		const toolCall = client.callTool("delete_repo", {}, { onProgress: () => {} });
		const call = (await waitFor((message) => "method" in message && message.method === "tools/call")) as {
			id: number;
			params: { _meta?: { progressToken?: string | number } };
		};
		const progressToken = call.params._meta?.progressToken;
		assert.notEqual(progressToken, undefined);
		await serverTransport.send({
			jsonrpc: "2.0",
			id: "elicit-1",
			method: "elicitation/create",
			params: {
				message: "Type the repository name to delete it.",
				requestedSchema: { type: "object", properties: { repo: { type: "string" } }, required: ["repo"] },
			},
		});
		// A progress notification during the dialog must not restart the paused timer.
		await serverTransport.send({
			jsonrpc: "2.0",
			method: "notifications/progress",
			params: { progressToken: progressToken!, progress: 1 },
		});
		assert.deepEqual(((await reply("elicit-1")) as { result: unknown }).result, {
			action: "accept",
			content: { repo: "acme/site" },
		});
		await serverTransport.send({
			jsonrpc: "2.0",
			id: call.id,
			result: { content: [{ type: "text", text: "deleted" }] },
		});
		assert.deepEqual((await toolCall).content, [{ type: "text", text: "deleted" }]);

		await serverTransport.send({
			jsonrpc: "2.0",
			id: "elicit-2",
			method: "elicitation/create",
			params: { mode: "carrier-pigeon", message: "?" },
		});
		assert.equal(((await reply("elicit-2")) as { error: { code: number } }).error.code, -32602);

		await serverTransport.send({
			jsonrpc: "2.0",
			method: "notifications/elicitation/complete",
			params: { elicitationId: "e-9" },
		});
		assert.equal(await completion, "e-9");

		// Without a handler (extension unloaded), requests are cancelled instead of left hanging.
		patch.handler = undefined;
		await serverTransport.send(elicitForm("elicit-3"));
		assert.deepEqual(((await reply("elicit-3")) as { result: unknown }).result, { action: "cancel" });
	} finally {
		await client.close();
	}
});

test("a server without a handshake asks within a tool call's result, and gets the answer with the next try", async () => {
	const { TestMcpClient, patch } = patchedClientModule();
	patch.handler = async () => ({ action: "accept", content: { repo: "acme/site" } });
	const { client: clientTransport, server: serverTransport } = createInMemoryTransportPair();
	const calls: Array<{ inputResponses?: unknown; _meta: Record<string, unknown> }> = [];
	serverTransport.onMessage((message) => {
		if (!("method" in message) || !("id" in message)) return;
		const answer = (result: Record<string, unknown>) =>
			void serverTransport.send({ jsonrpc: "2.0", id: message.id, result });
		if (message.method === "server/discover") {
			return answer({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
		}
		calls.push(message.params as (typeof calls)[number]);
		const { method, params } = elicitForm("unused");
		if (calls.length === 1)
			return answer({ resultType: "input_required", inputRequests: { repo: { method, params } } });
		answer({ content: [{ type: "text", text: "deleted" }] });
	});
	await serverTransport.start();
	const client = new TestMcpClient({ name: "pi", version: "1.0.0", protocol: "2026-07-28", requestTimeoutMs: 5000 });
	await client.connect(clientTransport);
	try {
		assert.deepEqual((await client.callTool("delete_repo", {})).content, [{ type: "text", text: "deleted" }]);
		assert.deepEqual(calls[0]?._meta["io.modelcontextprotocol/clientCapabilities"], {
			elicitation: { form: {}, url: {} },
		});
		assert.deepEqual(calls[1]?.inputResponses, { repo: { action: "accept", content: { repo: "acme/site" } } });
	} finally {
		await client.close();
	}
});

test("overlapping elicitations keep the waiting tool call's timeout paused until the last one ends", async () => {
	const { TestMcpClient, patch } = patchedClientModule();
	const delays = [400, 900];
	patch.handler = async () => {
		await new Promise((done) => setTimeout(done, delays.shift()));
		return { action: "accept", content: {} };
	};
	const { client, serverTransport, waitFor, reply } = await connectFakeServer(TestMcpClient, {
		requestTimeoutMs: 300,
	});
	try {
		const started = Date.now();
		const toolCall = client.callTool("slow", {});
		const outcome = toolCall.then(
			() => "answered",
			(error: Error) => error.name,
		);
		await waitFor((message) => "method" in message && message.method === "tools/call");
		await serverTransport.send(elicitForm("a"));
		await serverTransport.send(elicitForm("b"));
		await reply("a");
		// The first dialog closed; the second is still open, so the call must not time out yet.
		await reply("b");
		// After the last dialog the timer runs again in full, so the unanswered call times out.
		assert.equal(await outcome, "McpTimeoutError");
		assert.ok(Date.now() - started >= 900 + 300, "the call timed out only after the last dialog");
	} finally {
		await client.close();
	}
});

test("the dialog queue keeps order, drops aborted waiters, and limits each connection", async () => {
	const queue = createMcpElicitationQueue({ perConnection: 2, perMinute: 3 });
	const a = {};
	const b = {};
	const order: string[] = [];
	const signal = new AbortController().signal;

	const first = await queue.acquire(a, signal);
	assert.ok(first);
	const aborted = new AbortController();
	const second = queue.acquire(b, aborted.signal);
	const third = queue.acquire(a, signal).then((release) => {
		order.push("third");
		release?.();
	});
	// Connection a now has one open and one waiting request: a third is refused.
	assert.equal(await queue.acquire(a, signal), undefined);
	aborted.abort();
	assert.equal(await second, undefined);
	order.push("first");
	first();
	await third;
	assert.deepEqual(order, ["first", "third"]);

	// a started 3 requests in the last minute (one refused does not count): the next is refused.
	const fourth = await queue.acquire(a, signal);
	assert.ok(fourth);
	fourth();
	assert.equal(await queue.acquire(a, signal), undefined);
	assert.equal(await queue.acquire(b, AbortSignal.abort()), undefined);
});

test("only pi's own clients are patched, and URL-required tool errors show the pages first", async () => {
	const { TestMcpClient, patch } = patchedClientModule();
	const shown: string[] = [];
	patch.handler = async (request) => {
		if (request.mode === "url") shown.push(request.url.href);
		return { action: "accept" };
	};

	const other = await connectFakeServer(TestMcpClient, { name: "pi-mcp-skills", requestTimeoutMs: 1_000 });
	assert.deepEqual(other.capabilities, {});
	await other.client.close();

	const { client, serverTransport, waitFor } = await connectFakeServer(TestMcpClient, { requestTimeoutMs: 1_000 });
	try {
		const toolCall = client.callTool("needs_github", {});
		const call = await waitFor((message) => "method" in message && message.method === "tools/call");
		await serverTransport.send({
			jsonrpc: "2.0",
			id: (call as { id: number }).id,
			error: {
				code: -32042,
				message: "Authorization required",
				data: {
					elicitations: [
						{
							mode: "url",
							message: "Connect GitHub",
							url: "https://mcp.example.com/connect",
							elicitationId: "g-1",
						},
					],
				},
			},
		});
		await assert.rejects(toolCall, (error: Error) => {
			assert.match(error.message, /^Authorization required \(The user opened 1 page the server asked for\. Retry/);
			return true;
		});
		assert.deepEqual(shown, ["https://mcp.example.com/connect"]);
	} finally {
		patch.handler = undefined;
		await client.close();
	}
});
