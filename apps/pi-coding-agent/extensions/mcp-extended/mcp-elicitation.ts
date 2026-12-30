/**
 * MCP elicitation (MCP spec 2025-11-25): lets an MCP server ask the user for input in the middle of a
 * tool call, with a form (`mode: "form"`) or by opening a page in the browser (`mode: "url"`), for
 * example to confirm a paid or destructive action.
 *
 * pi's built-in MCP client does not support elicitation and has no extension hook for it
 * (earendil-works/pi#10274, #10589). This module patches the McpClient class that pi's built-in MCP
 * support uses. When one of pi's clients connects, it declares the `elicitation` capability (form and
 * url) and answers `elicitation/create` with pi's dialogs. While the user answers, the timeouts of the
 * client's pending requests, such as the waiting tool call, are paused. Tool calls that fail with
 * `URLElicitationRequiredError` (-32042) show the pages the server asks for before the error reaches
 * the model. If pi's client changes shape, connections proceed without elicitation.
 *
 * Connections opened before the patch (for example when the extension is added with /reload) keep
 * their old capabilities until they reconnect: run `/mcp` and reconnect the server.
 */

import { spawn } from "node:child_process";
import { closeSync, existsSync, fstatSync, openSync, readSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import { getPackageDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { McpExtendedRuntime } from "./mcp-extended-runtime.ts";
import { errorMessage, isMcpHttpServer, isRecord, type McpServer } from "./mcp-server-config.ts";

const INVALID_PARAMS = -32602;
const URL_ELICITATION_REQUIRED = -32042;
/** The client name pi's built-in MCP support connects with; other clients are left alone. */
const PI_MCP_CLIENT_NAME = "pi";
const STRING_FORMATS = ["email", "uri", "date", "date-time"] as const;
const ELICITATION_PATCH = Symbol.for("pi-mcp-extended.elicitation-patch");
/** Pages shown for one URLElicitationRequiredError; the rest are ignored. */
const MAX_URL_ELICITATIONS_PER_ERROR = 5;
/** Per connection: requests open or waiting at once, and requests started per minute. */
const ELICITATION_LIMITS = { perConnection: 3, perMinute: 10 };
const MAX_MESSAGE_LENGTH = 2_000;
const MAX_LABEL_LENGTH = 200;
const SENSITIVE_FIELD =
	/\b(pass(word|code|phrase)?|secret|token|api[ _-]?key|private[ _-]?key|credentials?|card[ _-]?number|cvv|cvc|ssn)\b/i;

// ---------------------------------------------------------------------------
// Requests and results
// ---------------------------------------------------------------------------

type ElicitationStringFormat = (typeof STRING_FORMATS)[number];
type ElicitationOption = { value: string; label: string };

/** One field of a form elicitation: a flat property of `requestedSchema`. Display text is sanitized. */
export type McpElicitationField = {
	name: string;
	title: string;
	description?: string;
	required: boolean;
} & (
	| {
			kind: "string";
			format?: ElicitationStringFormat;
			minLength?: number;
			maxLength?: number;
			default?: string;
	  }
	| { kind: "number"; integer: boolean; minimum?: number; maximum?: number; default?: number }
	| { kind: "boolean"; default?: boolean }
	| { kind: "choice"; options: ElicitationOption[]; default?: string }
	| { kind: "multi-choice"; options: ElicitationOption[]; minItems?: number; maxItems?: number; default?: string[] }
);

/** A validated `elicitation/create` request. Display text is sanitized. */
export type McpElicitationRequest =
	| { mode: "form"; message: string; fields: McpElicitationField[] }
	| { mode: "url"; message: string; url: URL; elicitationId: string };

/** The answer to an `elicitation/create` request. */
export type McpElicitationResult = {
	action: "accept" | "decline" | "cancel";
	content?: Record<string, string | number | boolean | string[]>;
};

/** A request the client must reject with JSON-RPC `-32602 Invalid params`. */
export class McpElicitationInvalidParams extends Error {}

// 7-bit and 8-bit (C1) terminal escapes: CSI, OSC and DCS/SOS/PM/APC strings (ended by BEL or ST),
// and two-character escapes.
const TERMINAL_ESCAPE =
	/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|(?:\u001b[\]PX^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)?|\u001b[ -/]*[0-~]/g;
// C0 and C1 controls except newline, plus bidi and zero-width formatting characters.
const UNSAFE_CHARACTERS =
	/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const MAX_MESSAGE_LINES = 20;

/**
 * Removes terminal escape sequences, control characters, and bidi overrides from server text so it
 * cannot redraw or spoof the dialog, and bounds its length and line count. Single-line text also
 * loses its line breaks.
 */
export function sanitizeMcpElicitationText(text: string, options: { multiline: boolean; maxLength: number }): string {
	let clean = text
		.replace(TERMINAL_ESCAPE, "")
		.replace(/\r\n?|[\u2028\u2029]/g, "\n")
		.replace(/\t/g, " ")
		.replace(UNSAFE_CHARACTERS, "");
	if (options.multiline) {
		const lines = clean.split("\n").map((line) => line.trimEnd());
		const kept = lines
			.join("\n")
			.replace(/\n{3,}/g, "\n\n")
			.split("\n");
		clean = kept.length > MAX_MESSAGE_LINES ? `${kept.slice(0, MAX_MESSAGE_LINES).join("\n")}\n…` : kept.join("\n");
	} else {
		clean = clean.replace(/\s*\n\s*/g, " ");
	}
	clean = clean.trim();
	return clean.length > options.maxLength ? `${clean.slice(0, options.maxLength - 1)}…` : clean;
}

function displayLabel(text: unknown, fallback: string): string {
	const clean =
		typeof text === "string"
			? sanitizeMcpElicitationText(text, { multiline: false, maxLength: MAX_LABEL_LENGTH })
			: "";
	return (
		clean || sanitizeMcpElicitationText(fallback, { multiline: false, maxLength: MAX_LABEL_LENGTH }) || "(unnamed)"
	);
}

function optionalNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function choiceOptions(name: string, schema: Record<string, unknown>): ElicitationOption[] | undefined {
	let options: ElicitationOption[] | undefined;
	if (Array.isArray(schema.enum) && schema.enum.every((value) => typeof value === "string")) {
		const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
		options = (schema.enum as string[]).map((value, index) => ({ value, label: displayLabel(names[index], value) }));
	} else {
		const titled = Array.isArray(schema.oneOf)
			? schema.oneOf
			: Array.isArray(schema.anyOf)
				? schema.anyOf
				: undefined;
		if (titled?.every((option) => isRecord(option) && typeof option.const === "string")) {
			options = (titled as Record<string, unknown>[]).map((option) => ({
				value: option.const as string,
				label: displayLabel(option.title, option.const as string),
			}));
		}
	}
	if (options?.length === 0) throw new McpElicitationInvalidParams(`MCP elicitation: field "${name}" has no options`);
	return options;
}

function parseElicitationField(name: string, schema: unknown, required: boolean): McpElicitationField {
	if (!isRecord(schema)) throw new McpElicitationInvalidParams(`MCP elicitation: field "${name}" has no schema`);
	const description = optionalString(schema.description);
	const base = {
		name,
		title: displayLabel(schema.title, name),
		description: description
			? sanitizeMcpElicitationText(description, { multiline: true, maxLength: MAX_MESSAGE_LENGTH }) || undefined
			: undefined,
		required,
	};
	if (schema.type === "array") {
		const options = isRecord(schema.items) ? choiceOptions(name, schema.items) : undefined;
		if (!options) throw new McpElicitationInvalidParams(`MCP elicitation: field "${name}" has no options`);
		const values = new Set(options.map((option) => option.value));
		const fallback = Array.isArray(schema.default) ? schema.default.filter((item) => values.has(item)) : [];
		return {
			...base,
			kind: "multi-choice",
			options,
			minItems: optionalNumber(schema.minItems),
			maxItems: optionalNumber(schema.maxItems),
			default: fallback.length ? fallback : undefined,
		};
	}
	if (schema.type === "string" || schema.type === undefined) {
		const options = choiceOptions(name, schema);
		if (options) {
			const fallback = options.some((option) => option.value === schema.default)
				? (schema.default as string)
				: undefined;
			return { ...base, kind: "choice", options, default: fallback };
		}
		if (schema.type === undefined) {
			throw new McpElicitationInvalidParams(`MCP elicitation: field "${name}" has no type`);
		}
		return {
			...base,
			kind: "string",
			format: STRING_FORMATS.find((item) => item === schema.format),
			minLength: optionalNumber(schema.minLength),
			maxLength: optionalNumber(schema.maxLength),
			default: optionalString(schema.default),
		};
	}
	if (schema.type === "number" || schema.type === "integer") {
		return {
			...base,
			kind: "number",
			integer: schema.type === "integer",
			minimum: optionalNumber(schema.minimum),
			maximum: optionalNumber(schema.maximum),
			default: optionalNumber(schema.default),
		};
	}
	if (schema.type === "boolean") {
		return { ...base, kind: "boolean", default: typeof schema.default === "boolean" ? schema.default : undefined };
	}
	throw new McpElicitationInvalidParams(`MCP elicitation: field "${name}" has an unsupported type`);
}

/**
 * Validates `elicitation/create` params and sanitizes their display text. A missing `mode` means form
 * mode. Throws McpElicitationInvalidParams for unknown modes, invalid URLs, and schemas outside the
 * flat, primitive subset the spec allows.
 */
export function parseMcpElicitationRequest(params: unknown): McpElicitationRequest {
	if (!isRecord(params) || typeof params.message !== "string") {
		throw new McpElicitationInvalidParams("MCP elicitation: request needs a message");
	}
	const message = sanitizeMcpElicitationText(params.message, { multiline: true, maxLength: MAX_MESSAGE_LENGTH });
	const mode = params.mode ?? "form";
	if (mode === "url") {
		const url = typeof params.url === "string" ? URL.parse(params.url) : null;
		if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
			throw new McpElicitationInvalidParams("MCP elicitation: url mode needs an http or https URL");
		}
		if (typeof params.elicitationId !== "string" || !params.elicitationId) {
			throw new McpElicitationInvalidParams("MCP elicitation: url mode needs an elicitationId");
		}
		return { mode, message, url, elicitationId: params.elicitationId };
	}
	if (mode !== "form") throw new McpElicitationInvalidParams("MCP elicitation: unsupported mode");
	const schema = params.requestedSchema;
	if (!isRecord(schema) || schema.type !== "object") {
		throw new McpElicitationInvalidParams("MCP elicitation: requestedSchema must be an object schema");
	}
	if (schema.properties !== undefined && !isRecord(schema.properties)) {
		throw new McpElicitationInvalidParams("MCP elicitation: requestedSchema.properties must be an object");
	}
	const required = Array.isArray(schema.required) ? schema.required : [];
	const fields = Object.entries(schema.properties ?? {}).map(([name, property]) =>
		parseElicitationField(name, property, required.includes(name)),
	);
	return { mode, message, fields };
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

/** The dialogs elicitation uses; `ctx.ui` provides them. */
export type McpElicitationUi = Pick<ExtensionContext["ui"], "select" | "input" | "notify">;

const CANCELLED = Symbol("cancelled");
const SKIPPED = Symbol("skipped");
type FieldValue = string | number | boolean | string[];
type FieldAnswer = FieldValue | typeof CANCELLED | typeof SKIPPED;
const LEAVE_EMPTY = "Leave empty";
const CLEAR_COMMAND = "/clear";

function isValidDate(text: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
	const date = new Date(`${text}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function isValidDateTime(text: string): boolean {
	const match = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-](\d{2}):(\d{2}))$/.exec(text);
	if (!match || !isValidDate(match[1] ?? "")) return false;
	const [hour, minute, second] = [match[2], match[3], match[4]].map(Number);
	const [offsetHour, offsetMinute] = [match[7] ?? "0", match[8] ?? "0"].map(Number);
	return hour! < 24 && minute! < 60 && second! < 60 && offsetHour! < 24 && offsetMinute! < 60;
}

/** Checks a typed value against its field. Returns the value to send, or an error message for the user. */
export function validateMcpElicitationInput(
	field: McpElicitationField,
	text: string,
): { value: string | number } | { error: string } {
	if (field.kind === "number") {
		const value = Number(text);
		if (!text.trim() || !Number.isFinite(value)) return { error: "Enter a number." };
		if (field.integer && !Number.isInteger(value)) return { error: "Enter a whole number." };
		if (field.minimum !== undefined && value < field.minimum) return { error: `Enter ${field.minimum} or more.` };
		if (field.maximum !== undefined && value > field.maximum) return { error: `Enter ${field.maximum} or less.` };
		return { value };
	}
	if (field.kind !== "string") return { value: text };
	if (field.minLength !== undefined && text.length < field.minLength) {
		return { error: `Enter at least ${field.minLength} characters.` };
	}
	if (field.maxLength !== undefined && text.length > field.maxLength) {
		return { error: `Enter at most ${field.maxLength} characters.` };
	}
	if (field.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))
		return { error: "Enter an email address." };
	if (field.format === "uri" && !URL.canParse(text))
		return { error: "Enter a full URL, such as https://example.com." };
	if (field.format === "date" && !isValidDate(text)) return { error: "Enter a date as YYYY-MM-DD." };
	if (field.format === "date-time" && !isValidDateTime(text)) {
		return { error: "Enter a date and time with a time zone, such as 2026-01-31T14:00:00Z." };
	}
	return { value: text };
}

function formatAnswer(field: McpElicitationField, value: unknown): string {
	if (value === undefined) return "(empty)";
	if (field.kind === "boolean") return value ? "Yes" : "No";
	const label = (item: unknown) =>
		field.kind === "choice" || field.kind === "multi-choice"
			? (field.options.find((option) => option.value === item)?.label ?? String(item))
			: sanitizeMcpElicitationText(String(item), { multiline: false, maxLength: MAX_LABEL_LENGTH });
	return Array.isArray(value) ? value.map(label).join(", ") || "(none)" : label(value);
}

function fieldQuestion(field: McpElicitationField, current: unknown): string {
	const hints: string[] = [];
	if (field.kind === "string" && field.format) hints.push(field.format);
	if (field.kind === "number") {
		if (field.minimum !== undefined) hints.push(`min ${field.minimum}`);
		if (field.maximum !== undefined) hints.push(`max ${field.maximum}`);
	}
	if (!field.required) hints.push("optional");
	const lines = [`${field.title}${hints.length ? ` (${hints.join(", ")})` : ""}`];
	if (field.description) lines.push(field.description);
	if ((field.kind === "string" || field.kind === "number") && current !== undefined) {
		const clear = field.required ? "" : ` Type ${CLEAR_COMMAND} to leave it empty.`;
		lines.push(`Current: ${formatAnswer(field, current)}. Enter keeps it.${clear}`);
	}
	return lines.join("\n");
}

/** Numbers option labels so server labels cannot collide with each other or with "Done" and "Leave empty". */
function numberedLabels(labels: string[]): string[] {
	return labels.map((label, index) => `${index + 1}. ${label}`);
}

/** The value of a field when the dialog opens: the current answer, else a valid server default. */
function startingValue(field: McpElicitationField, current: FieldValue | undefined): FieldValue | undefined {
	if (current !== undefined) return current;
	if (field.default === undefined) return undefined;
	if (field.kind === "string" || field.kind === "number") {
		return "value" in validateMcpElicitationInput(field, String(field.default)) ? field.default : undefined;
	}
	return field.default;
}

async function askField(
	ui: McpElicitationUi,
	field: McpElicitationField,
	current: FieldValue | undefined,
	signal: AbortSignal,
): Promise<FieldAnswer> {
	const start = startingValue(field, current);
	const question = fieldQuestion(field, start);
	const skip = field.required ? [] : [LEAVE_EMPTY];

	if (field.kind === "boolean") {
		const labels = numberedLabels([
			start === true ? "Yes (current)" : "Yes",
			start === false ? "No (current)" : "No",
		]);
		const answer = await ui.select(question, [...labels, ...skip], { signal });
		if (answer === undefined) return CANCELLED;
		return answer === LEAVE_EMPTY ? SKIPPED : answer === labels[0];
	}

	if (field.kind === "choice") {
		const labels = numberedLabels(
			field.options.map((option) => (option.value === start ? `${option.label} (current)` : option.label)),
		);
		const answer = await ui.select(question, [...labels, ...skip], { signal });
		if (answer === undefined) return CANCELLED;
		if (answer === LEAVE_EMPTY) return SKIPPED;
		return field.options[labels.indexOf(answer)]?.value ?? CANCELLED;
	}

	if (field.kind === "multi-choice") {
		const chosen = new Set(Array.isArray(start) ? start : []);
		for (;;) {
			const labels = numberedLabels(
				field.options.map((option) => `${chosen.has(option.value) ? "[x]" : "[ ]"} ${option.label}`),
			);
			const answer = await ui.select(`${question}\nChoose items, then Done.`, [...labels, "Done"], { signal });
			if (answer === undefined) return CANCELLED;
			if (answer !== "Done") {
				const option = field.options[labels.indexOf(answer)];
				if (option && !chosen.delete(option.value)) chosen.add(option.value);
				continue;
			}
			if (chosen.size === 0 && !field.required) return SKIPPED;
			if (field.minItems !== undefined && chosen.size < field.minItems) {
				ui.notify(`Choose at least ${field.minItems}.`, "warning");
				continue;
			}
			if (field.maxItems !== undefined && chosen.size > field.maxItems) {
				ui.notify(`Choose at most ${field.maxItems}.`, "warning");
				continue;
			}
			return field.options.map((option) => option.value).filter((value) => chosen.has(value));
		}
	}

	for (;;) {
		const text = await ui.input(question, undefined, { signal });
		if (text === undefined) return CANCELLED;
		if (text === CLEAR_COMMAND && !field.required) return SKIPPED;
		if (text === "") {
			if (start !== undefined) return start;
			if (!field.required) return SKIPPED;
			ui.notify(`${field.title} is required.`, "warning");
			continue;
		}
		const checked = validateMcpElicitationInput(field, text);
		if ("value" in checked) return checked.value;
		ui.notify(checked.error, "warning");
	}
}

/** True when a field's name, title, or description mentions a password, key, token, or card number. */
export function looksLikeSecretField(field: Pick<McpElicitationField, "name" | "title" | "description">): boolean {
	const text = `${field.name} ${field.title} ${field.description ?? ""}`
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/[_\-.]+/g, " ");
	return SENSITIVE_FIELD.test(text);
}

/** Quotes server text line by line so it cannot pass for the dialog's own lines. */
function quoteServerText(text: string): string {
	return text
		.split("\n")
		.map((line) => `│ ${line}`)
		.join("\n");
}

/**
 * Asks the user to answer a form elicitation: answer or decline first, then each field, then a review
 * where answers can be changed before sending. Escape at any step cancels.
 */
export async function runMcpElicitationForm(
	ui: McpElicitationUi,
	request: Extract<McpElicitationRequest, { mode: "form" }>,
	serverLabel: string,
	signal: AbortSignal,
): Promise<McpElicitationResult> {
	const sensitive = request.fields.filter((field) => looksLikeSecretField(field));
	const warning = sensitive.length
		? `\n\nWarning: this form asks for ${sensitive.map((field) => field.title).join(", ")}, which may be secret. ` +
			"Servers must not collect passwords or keys with forms. Decline unless you trust the server."
		: "";
	const intro = `${serverLabel} asks:\n\n${quoteServerText(request.message)}${warning}`;
	const start = request.fields.length ? "Answer" : "Accept";
	const first = await ui.select(intro, [start, "Decline", "Cancel"], { signal });
	if (first === "Decline") return { action: "decline" };
	if (first !== start) return { action: "cancel" };
	if (request.fields.length === 0) return { action: "accept", content: {} };

	const values: Record<string, FieldValue> = {};
	const ask = async (field: McpElicitationField) => {
		const answer = await askField(ui, field, values[field.name], signal);
		if (answer === CANCELLED) return false;
		if (answer === SKIPPED) delete values[field.name];
		else values[field.name] = answer;
		return true;
	};
	for (const field of request.fields) {
		if (!(await ask(field))) return { action: "cancel" };
	}

	for (;;) {
		const summary = request.fields.map((field) => `${field.title}: ${formatAnswer(field, values[field.name])}`);
		const choice = await ui.select(
			`${serverLabel}: check your answers\n\n${summary.join("\n")}`,
			["Send", "Change an answer", "Decline", "Cancel"],
			{ signal },
		);
		if (choice === "Send") return { action: "accept", content: { ...values } };
		if (choice === "Decline") return { action: "decline" };
		if (choice !== "Change an answer") return { action: "cancel" };
		const titles = numberedLabels(request.fields.map((field) => field.title));
		const picked = await ui.select("Which answer?", titles, { signal });
		if (picked === undefined) {
			if (signal.aborted) return { action: "cancel" };
			continue;
		}
		const field = request.fields[titles.indexOf(picked)];
		if (field && !(await ask(field))) return { action: "cancel" };
	}
}

/** Warnings about a URL the user is asked to open: punycode hosts, unencrypted pages, credentials. */
export function describeMcpElicitationUrlRisks(url: URL): string[] {
	const risks: string[] = [];
	if (url.hostname.split(".").some((label) => label.startsWith("xn--"))) {
		risks.push("The site name uses punycode. It may imitate another site.");
	}
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (url.protocol === "http:" && !loopback) risks.push("The page is not encrypted (http).");
	if (url.username || url.password) risks.push("The URL contains a user name or password.");
	return risks;
}

/**
 * Asks the user whether to open a URL elicitation in the browser. Shows the site, the full URL, and
 * warnings before the server's message, and never fetches the URL. Accept means the user opened the
 * page, not that the step finished.
 */
export async function runMcpElicitationUrl(
	ui: McpElicitationUi,
	request: Extract<McpElicitationRequest, { mode: "url" }>,
	serverLabel: string,
	signal: AbortSignal,
	openUrl: (url: string) => Promise<void>,
): Promise<McpElicitationResult> {
	const risks = describeMcpElicitationUrlRisks(request.url).map((risk) => `Warning: ${risk}`);
	const lines = [
		`${serverLabel} asks you to open a page in your browser.`,
		`Site: ${request.url.host}`,
		`Full URL: ${request.url.href}`,
		...risks,
		"",
		"The server's message:",
		quoteServerText(request.message),
	];
	const choice = await ui.select(lines.join("\n"), ["Open in browser", "Decline", "Cancel"], { signal });
	if (choice === "Decline") return { action: "decline" };
	if (choice !== "Open in browser") return { action: "cancel" };
	try {
		await openUrl(request.url.href);
	} catch (error) {
		ui.notify(
			`Could not open the browser (${errorMessage(error)}). Open this URL yourself:\n${request.url.href}`,
			"warning",
		);
	}
	return { action: "accept" };
}

/**
 * The command that opens a URL in the default browser, without a shell. On Windows this is not
 * `cmd /c start`, which re-parses `&`, `|`, and `^` in the URL. Same choice as pi's openBrowser.
 */
export function browserCommandForUrl(url: string, platform: NodeJS.Platform = process.platform) {
	if (platform === "darwin") return { command: "open", args: [url] };
	if (platform === "win32") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
	return { command: "xdg-open", args: [url] };
}

/** Opens a URL in the default browser. Resolves once the launcher started; rejects if it cannot start. */
function openUrlInBrowser(url: string): Promise<void> {
	const { command, args } = browserCommandForUrl(url);
	return new Promise((done, fail) => {
		// cwd "/": on WSL, xdg-open runs explorer.exe, which fails on long \\wsl.localhost\ paths.
		const child = spawn(command, args, { stdio: "ignore", detached: true, cwd: "/" });
		child.once("error", fail);
		child.once("spawn", () => {
			child.unref();
			done();
		});
	});
}

// ---------------------------------------------------------------------------
// Patching pi's MCP client
// ---------------------------------------------------------------------------

type McpRequestHandler = (params: unknown, context: { signal: AbortSignal }) => Promise<unknown>;
type PendingRequest = { timer?: ReturnType<typeof setTimeout> };

/** The parts of a pi-mcp McpClient the patch uses. `meta`, `pending` and `armTimeout` are internals. */
type PatchableMcpClient = {
	options: Readonly<Record<string, unknown> & { name?: string; capabilities?: Record<string, unknown> }>;
	/** What the client tells servers about itself: at the handshake, or with each request where there is none. */
	meta: { clientCapabilities: Record<string, unknown> };
	connectionState?: string;
	serverInfo?: { name?: string; title?: string };
	setRequestHandler(method: string, handler: McpRequestHandler): () => void;
	onNotification(method: string, listener: (params: unknown) => void): () => void;
	pending?: Map<unknown, PendingRequest>;
	armTimeout?(id: unknown, entry: PendingRequest): void;
};

type PatchableMcpClientPrototype = PatchableMcpClient & {
	connect(transport: unknown): Promise<unknown>;
	callTool?(name: string, args?: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
};

/** The pi-mcp module pi's built-in MCP support uses. */
export type PiMcpModule = {
	McpClient: { prototype: PatchableMcpClientPrototype };
	McpError?: new (code: number, message: string, data?: unknown) => Error;
};

/** Where a patched client connects to, for naming the server in dialogs. `connection` is the client. */
export type McpElicitationOrigin = {
	connection: object;
	url?: string;
	command?: string;
	args?: readonly string[];
	cwd?: string;
	serverInfo?: { name?: string; title?: string };
};

/** Answers one elicitation request for a connection. */
export type McpElicitationHandler = (
	request: McpElicitationRequest,
	origin: McpElicitationOrigin,
	signal: AbortSignal,
) => Promise<McpElicitationResult>;

/** Shared, per-process state of the patch. The current extension runtime sets the callbacks. */
export type McpElicitationPatchState = {
	handler?: McpElicitationHandler;
	onComplete?: (elicitationId: string, origin: McpElicitationOrigin) => void;
	/** False while pi runs without a UI: new connections then do not declare elicitation. */
	advertise: boolean;
};

const attachedOrigins = new WeakMap<object, () => McpElicitationOrigin>();
/** Per client: open dialogs, and the own `armTimeout` property the shadow replaced, if any. */
const pausedClients = new WeakMap<object, { count: number; own?: PropertyDescriptor }>();

function transportOrigin(transport: unknown): Omit<McpElicitationOrigin, "connection" | "serverInfo"> {
	if (!isRecord(transport)) return {};
	if (transport.url instanceof URL) return { url: transport.url.href };
	const options = transport.options;
	if (!isRecord(options) || typeof options.command !== "string") return {};
	return {
		command: options.command,
		args: Array.isArray(options.args) ? (options.args as string[]) : undefined,
		cwd: typeof options.cwd === "string" ? options.cwd : undefined,
	};
}

/**
 * Stops the timeouts of a client's pending requests until the returned function is called, then
 * restarts them in full. Concurrent pauses on one client are counted, and progress notifications
 * cannot restart a timer while a dialog is open (an instance property shadows `armTimeout`). If the
 * client cannot be paused, nothing changes.
 */
function pauseMcpRequestTimeouts(client: PatchableMcpClient): () => void {
	const { pending } = client;
	if (!(pending instanceof Map) || typeof client.armTimeout !== "function") return () => {};
	const paused = pausedClients.get(client);
	if (paused) {
		paused.count++;
	} else {
		const own = Object.getOwnPropertyDescriptor(client, "armTimeout");
		try {
			client.armTimeout = () => {};
		} catch {
			return () => {};
		}
		pausedClients.set(client, { count: 1, own });
		for (const entry of pending.values()) {
			if (entry.timer) clearTimeout(entry.timer);
			entry.timer = undefined;
		}
	}
	let resumed = false;
	return () => {
		const state = pausedClients.get(client);
		if (resumed || !state) return;
		resumed = true;
		if (--state.count > 0) return;
		pausedClients.delete(client);
		if (state.own) Object.defineProperty(client, "armTimeout", state.own);
		else delete client.armTimeout;
		const rearm = (client as PatchableMcpClient).armTimeout;
		if (typeof rearm === "function") for (const [id, entry] of pending) rearm.call(client, id, entry);
	};
}

function urlElicitationsFromError(error: unknown): unknown[] | undefined {
	if (!isRecord(error) || error.code !== URL_ELICITATION_REQUIRED || !isRecord(error.data)) return undefined;
	return Array.isArray(error.data.elicitations) ? error.data.elicitations : undefined;
}

/**
 * Patches `module.McpClient` once per process. pi's clients (named "pi") that do not already declare
 * elicitation then declare it when they connect and route `elicitation/create` to `state.handler`;
 * other clients, such as this extension's own skill connections, are untouched. Later calls (after
 * /reload) return the same state. Any failure while attaching leaves the connection as pi made it.
 */
export function installMcpElicitationPatch(module: PiMcpModule): McpElicitationPatchState {
	const prototype = module.McpClient.prototype as PatchableMcpClientPrototype & {
		[ELICITATION_PATCH]?: McpElicitationPatchState;
	};
	const existing = prototype[ELICITATION_PATCH];
	if (existing) return existing;

	const state: McpElicitationPatchState = { advertise: true };
	const invalidParams = (message: string) =>
		module.McpError ? new module.McpError(INVALID_PARAMS, message) : new Error(message);

	const answer = async (client: PatchableMcpClient, request: McpElicitationRequest, signal: AbortSignal) => {
		const handler = state.handler;
		const origin = attachedOrigins.get(client);
		if (!handler || !origin || signal.aborted) return { action: "cancel" } satisfies McpElicitationResult;
		const resume = pauseMcpRequestTimeouts(client);
		try {
			return await handler(request, origin(), signal);
		} finally {
			resume();
		}
	};

	const attach = (client: PatchableMcpClient, transport: unknown) => {
		const { options } = client;
		if (!state.handler || !state.advertise || options.name !== PI_MCP_CLIENT_NAME) return;
		if (options.capabilities?.elicitation !== undefined || (client.connectionState ?? "idle") !== "idle") return;
		const origin = () => ({ ...transportOrigin(transport), connection: client, serverInfo: client.serverInfo });
		// Handlers first, capability last: a failure part way leaves the connection as pi made it.
		const disposers: Array<() => void> = [];
		try {
			disposers.push(
				client.setRequestHandler("elicitation/create", async (params, { signal }) => {
					let request: McpElicitationRequest;
					try {
						request = parseMcpElicitationRequest(params);
					} catch (error) {
						if (error instanceof McpElicitationInvalidParams) throw invalidParams(error.message);
						throw error;
					}
					return answer(client, request, signal);
				}),
			);
			disposers.push(
				client.onNotification("notifications/elicitation/complete", (params) => {
					if (isRecord(params) && typeof params.elicitationId === "string") {
						state.onComplete?.(params.elicitationId, origin());
					}
				}),
			);
			const { meta } = client;
			meta.clientCapabilities = { ...meta.clientCapabilities, elicitation: { form: {}, url: {} } };
			attachedOrigins.set(client, origin);
		} catch (error) {
			for (const dispose of disposers) dispose();
			throw error;
		}
	};

	const originalConnect = prototype.connect;
	prototype.connect = function connectWithElicitation(this: PatchableMcpClient, transport: unknown) {
		try {
			attach(this, transport);
		} catch {
			// pi-mcp changed shape: connect as pi would, without elicitation.
		}
		return originalConnect.call(this, transport);
	};

	const originalCallTool = prototype.callTool;
	if (typeof originalCallTool === "function") {
		prototype.callTool = async function callToolWithUrlElicitation(this: PatchableMcpClient, name, args, options) {
			try {
				return await originalCallTool.call(this, name, args, options);
			} catch (error) {
				const elicitations = urlElicitationsFromError(error);
				if (!elicitations || !state.handler || !attachedOrigins.has(this) || !(error instanceof Error)) throw error;
				// Stop asking when the call is aborted or the connection closes.
				const controller = new AbortController();
				const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
				const stopOnClose = (this as { onClose?(listener: () => void): () => void }).onClose?.(() =>
					controller.abort(),
				);
				let opened = 0;
				let declined = 0;
				try {
					for (const params of elicitations.slice(0, MAX_URL_ELICITATIONS_PER_ERROR)) {
						if (signal.aborted) break;
						let request: McpElicitationRequest;
						try {
							request = parseMcpElicitationRequest(params);
						} catch {
							continue;
						}
						if (request.mode !== "url") continue;
						const result = await answer(this, request, signal);
						if (result.action === "accept") opened++;
						else if (result.action === "decline") declined++;
						else break;
					}
				} finally {
					stopOnClose?.();
				}
				if (opened > 0) {
					error.message += ` (The user opened ${opened} page${opened === 1 ? "" : "s"} the server asked for. Retry the tool after they finish there.)`;
				} else if (declined > 0) {
					error.message += " (The user declined to open the page the server asked for.)";
				}
				throw error;
			}
		};
	}

	Object.defineProperty(prototype, ELICITATION_PATCH, { value: state });
	return state;
}

function isPiMcpModule(module: Record<string, unknown>): module is PiMcpModule {
	const client: unknown = module.McpClient;
	if (typeof client !== "function") return false;
	const prototype = (client as { prototype?: Record<string, unknown> }).prototype;
	return (
		typeof prototype?.connect === "function" &&
		typeof prototype.setRequestHandler === "function" &&
		typeof prototype.onNotification === "function"
	);
}

/** Reads the last `bytes` of a file: esbuild chunks end with their export statement. */
function readFileTail(path: string, bytes: number): string {
	const fd = openSync(path, "r");
	try {
		const size = fstatSync(fd).size;
		const length = Math.min(bytes, size);
		const buffer = Buffer.alloc(length);
		readSync(fd, buffer, 0, length, size - length);
		return buffer.toString("utf8");
	} finally {
		closeSync(fd);
	}
}

const BUNDLE_EXPORTS_MCP_CLIENT = /export\s*\{[^}]*\bMcpClient\b[^}]*\}\s*;?\s*(\/\/[^\n]*\s*)?$/;

/** Files that may hold the pi-mcp module pi itself loaded, in order: bundle chunks, or the package next to pi. */
function* listPiMcpModuleFiles(): Generator<string> {
	let entry: string | undefined;
	try {
		entry = process.argv[1] ? realpathSync(process.argv[1]) : undefined;
	} catch {
		entry = undefined;
	}
	// Bundled pi (dist/bundle/cli.js) keeps pi-mcp in a chunk whose export statement names McpClient.
	if (entry?.includes(`${sep}dist${sep}bundle${sep}`)) {
		const chunks = join(dirname(entry), "chunks");
		for (const name of existsSync(chunks) ? readdirSync(chunks) : []) {
			if (!name.endsWith(".js")) continue;
			const path = join(chunks, name);
			try {
				if (BUNDLE_EXPORTS_MCP_CLIENT.test(readFileTail(path, 16_384))) yield path;
			} catch {
				// Unreadable chunk: skip it.
			}
		}
		return;
	}
	// Unbundled pi resolves @earendil-works/pi-mcp from its own package directory upwards.
	for (let dir = getPackageDir(); ; dir = dirname(dir)) {
		const candidate = join(dir, "node_modules", "@earendil-works", "pi-mcp", "dist", "index.js");
		if (existsSync(candidate)) yield candidate;
		if (dirname(dir) === dir) return;
	}
}

/**
 * Loads the pi-mcp module instance pi's built-in MCP support uses. Node's own `require()` of the ES
 * module, outside the extension loader, returns pi's cached instance, so patches reach pi's
 * connections. (A dynamic `import()` is not allowed in extension code.)
 */
export function loadPiMcpModule(): { module: PiMcpModule; file: string } | undefined {
	for (const file of listPiMcpModuleFiles()) {
		try {
			const module = createRequire(file)(file) as Record<string, unknown>;
			if (isPiMcpModule(module)) return { module, file };
		} catch {
			// Try the next candidate.
		}
	}
	return undefined;
}

/**
 * One elicitation dialog at a time, in arrival order. A waiting request that is aborted leaves the
 * queue at once. Each connection may have at most `perConnection` requests open or waiting, and may
 * start at most `perMinute` per minute; more are refused so one server cannot flood the user.
 */
export function createMcpElicitationQueue(limits: { perConnection: number; perMinute: number }) {
	const waiting: Array<() => void> = [];
	const open = new WeakMap<object, number>();
	const started = new WeakMap<object, number[]>();
	let busy = false;

	const next = () => {
		const start = waiting.shift();
		if (start) start();
		else busy = false;
	};

	return {
		/**
		 * Waits for this request's turn. Resolves to a release function, or undefined when the request
		 * was aborted or refused by the limits. Call release exactly once.
		 */
		async acquire(connection: object, signal: AbortSignal): Promise<(() => void) | undefined> {
			const now = Date.now();
			const recent = (started.get(connection) ?? []).filter((time) => now - time < 60_000);
			if (
				signal.aborted ||
				(open.get(connection) ?? 0) >= limits.perConnection ||
				recent.length >= limits.perMinute
			) {
				return undefined;
			}
			started.set(connection, [...recent, now]);
			open.set(connection, (open.get(connection) ?? 0) + 1);
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				open.set(connection, (open.get(connection) ?? 1) - 1);
				next();
			};
			if (!busy) {
				busy = true;
				return release;
			}
			return new Promise((done) => {
				const start = () => {
					signal.removeEventListener("abort", onAbort);
					done(release);
				};
				const onAbort = () => {
					const index = waiting.indexOf(start);
					if (index >= 0) waiting.splice(index, 1);
					open.set(connection, (open.get(connection) ?? 1) - 1);
					done(undefined);
				};
				signal.addEventListener("abort", onAbort, { once: true });
				waiting.push(start);
			});
		},
	};
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function expandHomePath(path: string): string {
	if (path === "~") return homedir();
	if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\"))) {
		return join(homedir(), path.slice(2));
	}
	return path;
}

/**
 * Names the server behind a connection from pi's configuration, matching URLs, or stdio commands,
 * arguments, and working directories the way pi expands them. Lists every match when several servers
 * share a connection, and falls back to what the server reports about itself.
 */
export function describeMcpElicitationServer(servers: McpServer[], origin: McpElicitationOrigin, cwd: string): string {
	const matches = servers.filter((server) => {
		if (isMcpHttpServer(server)) return origin.url !== undefined && URL.parse(server.config.url)?.href === origin.url;
		const config = server.config as { command?: string; args?: string[]; cwd?: string };
		if (origin.command === undefined || config.command === undefined) return false;
		if (expandHomePath(config.command) !== origin.command) return false;
		if ((config.args ?? []).map(expandHomePath).join("\0") !== (origin.args ?? []).join("\0")) return false;
		return origin.cwd === undefined || resolve(cwd, expandHomePath(config.cwd ?? ".")) === origin.cwd;
	});
	if (matches.length > 0) return `MCP server ${matches.map((server) => `"${server.name}"`).join(" / ")}`;
	const reported = origin.serverInfo?.title ?? origin.serverInfo?.name;
	const label = reported ? sanitizeMcpElicitationText(reported, { multiline: false, maxLength: 80 }) : "";
	return label ? `MCP server "${label}" (not in your config)` : "An MCP server";
}

/** What the `/mcp-extended` command uses from the elicitation feature. */
export type McpElicitationFeature = {
	/** One line about whether elicitation is active. */
	statusLine(): string;
};

/** Whether pi was started without an interactive UI (`-p`, `--print`, or `--mode json`). */
function startedWithoutUi(argv: string[] = process.argv): boolean {
	return argv.some(
		(arg, index) => arg === "-p" || arg === "--print" || (arg === "--mode" && argv[index + 1] === "json"),
	);
}

/**
 * Registers elicitation: patches pi's MCP client and answers requests with pi's dialogs, one at a
 * time. Without a UI (print mode), connections do not declare elicitation and requests are cancelled.
 */
export function registerMcpElicitation(pi: ExtensionAPI, runtime: McpExtendedRuntime): McpElicitationFeature {
	const loaded = loadPiMcpModule();
	if (!loaded) return { statusLine: () => "Elicitation: off (could not find pi's MCP client)" };

	const patch = installMcpElicitationPatch(loaded.module);
	// Best guess until session_start reports ctx.hasUI; pi may connect servers before that.
	patch.advertise = !startedWithoutUi();
	const queue = createMcpElicitationQueue(ELICITATION_LIMITS);
	const openedUrls = new WeakMap<object, Set<string>>();
	let ctx: ExtensionContext | undefined;

	const handler: McpElicitationHandler = async (request, origin, signal) => {
		const dialogSignal = AbortSignal.any([signal, runtime.shutdown]);
		const release = await queue.acquire(origin.connection, dialogSignal);
		if (!release) return { action: "cancel" };
		try {
			const current = ctx;
			if (dialogSignal.aborted || !current?.hasUI) return { action: "cancel" };
			const label = describeMcpElicitationServer(runtime.listServers(current), origin, current.cwd);
			if (request.mode === "form") return await runMcpElicitationForm(current.ui, request, label, dialogSignal);
			const result = await runMcpElicitationUrl(current.ui, request, label, dialogSignal, openUrlInBrowser);
			if (result.action === "accept") {
				const ids = openedUrls.get(origin.connection) ?? new Set<string>();
				ids.add(request.elicitationId);
				openedUrls.set(origin.connection, ids);
			}
			return result;
		} finally {
			release();
		}
	};

	const ownHandler: McpElicitationHandler = (request, origin, signal) =>
		runtime.track(handler(request, origin, signal));
	patch.handler = ownHandler;
	patch.onComplete = (elicitationId, origin) => {
		// Only the connection that sent the URL can complete it.
		if (!openedUrls.get(origin.connection)?.delete(elicitationId) || !ctx) return;
		const label = describeMcpElicitationServer(runtime.listServers(ctx), origin, ctx.cwd);
		runtime.notify(ctx, `${label}: the browser step is done.`);
	};

	pi.on("session_start", (_event, context) => {
		ctx = context;
		patch.advertise = context.hasUI;
	});
	pi.on("session_shutdown", () => {
		if (patch.handler !== ownHandler) return;
		patch.handler = undefined;
		patch.onComplete = undefined;
	});

	const where = loaded.file.split(sep).slice(-2).join("/");
	return {
		statusLine: () =>
			`Elicitation: on (form and url; pi's MCP client from ${where}). Servers connected before this extension loaded need a reconnect in /mcp.`,
	};
}
