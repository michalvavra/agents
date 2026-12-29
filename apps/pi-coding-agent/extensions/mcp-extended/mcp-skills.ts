/**
 * Skills over MCP: skills that servers serve as `skill://<path>/SKILL.md` resources (the
 * `io.modelcontextprotocol/skills` capability), cached locally and loaded by pi as normal skills.
 *
 * - Caches skills at `<cache>/skills/<server>/<path>/SKILL.md` and hands the server directories to pi
 *   from `resources_discover`.
 * - Servers do not list supporting files, so the files each SKILL.md links to (for example
 *   `references/kv/README.md`) are fetched by URI during the sync. A `read` of any other missing file
 *   inside a cached skill downloads `skill://<path>/<file>` first; `bash` reads do not.
 * - Servers without a cache sync before skills load, for up to 8 seconds. Others refresh in the
 *   background (hourly, daily for servers without skills) and ask for `/reload` when their skills change.
 * - Connections are short-lived and reuse pi's MCP sign-ins (see mcp-oauth-credential-store.ts).
 */

import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { isToolCallEventType, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { McpAuthRequiredError, McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import {
	createMcpAuthProvider,
	McpOAuthAuthorizationRequiredError,
	type McpAuthProvider,
} from "@earendil-works/pi-mcp/oauth";

import {
	acquireMcpFileLock,
	createMcpOAuthCredentialStore,
	PI_CLIENT_METADATA_DOCUMENTS,
} from "./mcp-oauth-credential-store.ts";
import {
	errorMessage,
	isMcpSkillServer,
	isRecord,
	resolveMcpConfigValue,
	stripBom,
	type McpHttpServer,
} from "./mcp-server-config.ts";
import type { McpExtendedRuntime } from "./mcp-extended-runtime.ts";

/** Capability key of the MCP skills extension: skills served as `skill://` resources. */
export const MCP_SKILLS_CAPABILITY = "io.modelcontextprotocol/skills";

const STARTUP_SYNC_WAIT_MS = 8_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const REFRESH_SKILL_SERVER_AFTER_MS = 60 * 60 * 1000;
const RECHECK_SKILLLESS_SERVER_AFTER_MS = 24 * 60 * 60 * 1000;
const RETRY_FAILED_SERVER_AFTER_MS = 10 * 60 * 1000;
const MAX_SKILLS_PER_SERVER = 200;
const MAX_LINKED_FILES_PER_SERVER = 500;
const SKILL_READ_CONCURRENCY = 6;
const SKILL_URI_PATTERN = /^skill:\/\/(.+)\/SKILL\.md$/;
const SAFE_SKILL_PATH_SEGMENT = /^[A-Za-z0-9._@+-]+$/;

/** Outcome of a server's last sync, stored in `<cache>/state/<server>.json`. */
export type McpSkillServerState = {
	url: string;
	/** Epoch milliseconds of the last attempt. */
	checkedAt: number;
	/** Skill paths the server served at the last successful sync. */
	skills: string[];
	error?: string;
	/** Skills that failed to download in an otherwise successful sync. */
	warnings?: string[];
};

/** What a sync and a lazy download need besides the server. */
export type McpSkillSyncOptions = {
	agentDir: string;
	cacheRoot: string;
	signal: AbortSignal;
	providerToken: (provider: string) => Promise<string | undefined>;
};

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

/** A short-lived MCP connection. `close()` also waits until refreshed tokens are saved. */
type McpSkillConnection = { client: McpClient; close: () => Promise<void> };

/** Token refreshes still saving; shutdown waits for these so rotated refresh tokens are not lost. */
const pendingMcpSkillTokenSaves = new Set<Promise<void>>();

/** Waits for token refreshes of closed connections to be saved to mcp-auth.json. */
export async function waitForMcpSkillTokenSaves(): Promise<void> {
	await Promise.allSettled([...pendingMcpSkillTokenSaves]);
}

/** Builds the auth provider pi would use: a `/login` provider token, OAuth, or none for static headers. */
function createMcpSkillAuthProvider(
	server: McpHttpServer,
	headers: Record<string, string>,
	options: Pick<McpSkillSyncOptions, "agentDir" | "providerToken">,
): McpAuthProvider | undefined {
	const { config, name } = server;
	const provider = config.auth?.provider;
	if (provider) {
		return {
			token: async () => {
				const token = await options.providerToken(provider);
				if (!token) throw new Error(`MCP skills: server "${name}" needs /login ${provider}`);
				return token;
			},
			settled: async () => {},
		};
	}
	if (Object.keys(headers).some((header) => header.toLowerCase() === "authorization")) return undefined;

	const oauth = config.oauth ?? {};
	const store = createMcpOAuthCredentialStore(options.agentDir, name, config.url);
	// pi-mcp reads settings only while refreshing, under the refresh lock: resolve the secret there.
	let clientSecret: string | undefined;
	return createMcpAuthProvider({
		serverUrl: config.url,
		store: {
			...store,
			withRefreshLock: (fn) =>
				store.withRefreshLock(async () => {
					if (oauth.clientSecret !== undefined && clientSecret === undefined) {
						clientSecret = await resolveMcpConfigValue(
							oauth.clientSecret,
							`MCP server "${name}" oauth.clientSecret`,
						);
					}
					return fn();
				}),
		},
		settings: () => ({
			clientId: oauth.clientId,
			clientSecret,
			callbackPort: oauth.callbackPort,
			callbackUrl: oauth.callbackUrl,
			scope: oauth.scope,
			clientName: oauth.clientName,
			clientRegistration: oauth.clientRegistration,
			authServerMetadataUrl: oauth.authServerMetadataUrl ? new URL(oauth.authServerMetadataUrl) : undefined,
		}),
		onChallenge: () => {},
		clientName: "pi",
		clientMetadataDocuments: PI_CLIENT_METADATA_DOCUMENTS,
	});
}

/** Connects to a server for listing and reading skill resources. Throws when sign-in is needed. */
async function openMcpSkillConnection(
	server: McpHttpServer,
	options: Pick<McpSkillSyncOptions, "agentDir" | "signal" | "providerToken">,
): Promise<McpSkillConnection> {
	const { config, name } = server;
	const { signal } = options;
	signal.throwIfAborted();

	const headers: Record<string, string> = {};
	for (const [header, value] of Object.entries(config.headers ?? {})) {
		headers[header] = await resolveMcpConfigValue(value, `MCP server "${name}" header "${header}"`, signal);
	}
	const authProvider = createMcpSkillAuthProvider(server, headers, options);
	const client = new McpClient({
		name: "pi-mcp-skills",
		version: "1.0.0",
		requestTimeoutMs: config.timeout ? config.timeout * 1000 : DEFAULT_REQUEST_TIMEOUT_MS,
		capabilities: { extensions: { [MCP_SKILLS_CAPABILITY]: {} } } as Record<string, unknown>,
	});

	// Close once: a second close() would return before the first finished closing the transport.
	let closing: Promise<void> | undefined;
	const closeClient = () => (closing ??= client.close().catch(() => undefined));
	const close = async () => {
		await closeClient();
		const saved = authProvider?.settled().catch(() => undefined);
		if (!saved) return;
		pendingMcpSkillTokenSaves.add(saved);
		await saved.finally(() => pendingMcpSkillTokenSaves.delete(saved));
	};
	const closeOnAbort = () => void closeClient();
	signal.addEventListener("abort", closeOnAbort, { once: true });
	try {
		await client.connect(
			new StreamableHttpTransport({ url: config.url, headers, authProvider, openGetStream: false }),
		);
		signal.throwIfAborted();
	} catch (error) {
		await close();
		throw error;
	} finally {
		signal.removeEventListener("abort", closeOnAbort);
	}
	return { client, close };
}

/** Reads one text resource. Throws when it has no text content. */
async function readMcpSkillResourceText(client: McpClient, uri: string, signal: AbortSignal): Promise<string> {
	const result = await client.readResource(uri, { signal });
	const content = result.contents.find((item) => "text" in item);
	if (!content || !("text" in content)) throw new Error(`MCP skills: resource ${uri} has no text content`);
	return String(content.text);
}

/**
 * Error text for state and notifications. Sign-in problems point where pi would: `/login <provider>`
 * for `auth.provider` servers, `/mcp` for OAuth servers; static-header servers get the raw error.
 */
export function describeMcpSkillError(server: McpHttpServer, error: unknown): string {
	if (error instanceof McpOAuthAuthorizationRequiredError || error instanceof McpAuthRequiredError) {
		const provider = server.config.auth?.provider;
		if (provider) return `needs sign-in; run /login ${provider}`;
		const hasAuthorizationHeader = Object.keys(server.config.headers ?? {}).some(
			(header) => header.toLowerCase() === "authorization",
		);
		if (!hasAuthorizationHeader) return "needs sign-in; run /mcp to sign in";
	}
	return errorMessage(error);
}

// ---------------------------------------------------------------------------
// Skill cache
// ---------------------------------------------------------------------------

/** The cache directory of one server's skills: `<cache>/skills/<server>`. */
export function mcpSkillServerDir(cacheRoot: string, serverName: string): string {
	return join(cacheRoot, "skills", serverName);
}

function mcpSkillStatePath(cacheRoot: string, serverName: string): string {
	return join(cacheRoot, "state", `${serverName}.json`);
}

/** Reads a server's sync state, or undefined when it was never synced or the file is unreadable. */
export function readMcpSkillServerState(cacheRoot: string, serverName: string): McpSkillServerState | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(mcpSkillStatePath(cacheRoot, serverName), "utf8"));
		return isRecord(parsed) && typeof parsed.url === "string" && Array.isArray(parsed.skills)
			? (parsed as McpSkillServerState)
			: undefined;
	} catch {
		return undefined;
	}
}

/** Writes a file through a temporary file and a rename, so readers never see a partial file. */
function writeFileAtomically(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	writeFileSync(temporary, content, { flag: "wx" });
	try {
		renameSync(temporary, path);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}

/**
 * True for a relative `skill://` path whose segments use only letters, digits, and `._@+-`, so it
 * cannot leave the cache, name a drive, or break out of Markdown code spans. No segment may be
 * `SKILL.md` in any case: skill files come only from the listed resources.
 */
export function isSafeMcpSkillPath(path: string): boolean {
	return path
		.split("/")
		.every(
			(segment) =>
				SAFE_SKILL_PATH_SEGMENT.test(segment) &&
				segment !== "." &&
				segment !== ".." &&
				segment.toLowerCase() !== "skill.md",
		);
}

/** Adds a provenance note after the frontmatter so the model knows where linked files come from. */
export function addMcpSkillProvenance(text: string, serverName: string, uri: string): string {
	const body = stripBom(text);
	const note =
		`> This skill comes from the \`${serverName}\` MCP server (\`${uri}\`). ` +
		"The files it links to are cached next to it. A linked file that is missing downloads when you open it with the read tool.\n";
	const frontmatter = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(body);
	if (!frontmatter) return `${note}\n${body}`;
	const head = frontmatter[0].endsWith("\n") ? frontmatter[0] : `${frontmatter[0]}\n`;
	return `${head}\n${note}${body.slice(frontmatter[0].length)}`;
}

/**
 * Lists the files a SKILL.md links to inside its own skill directory, such as `references/kv/README.md`,
 * as paths relative to that directory. Skips URLs, anchors, directories, other skills, and unsafe paths.
 */
export function listMcpSkillLinkedFiles(skillPath: string, markdown: string): string[] {
	const files = new Set<string>();
	for (const match of markdown.matchAll(/\]\(\s*<?([^)\s>]+)>?/g)) {
		const target = (match[1] ?? "").split(/[?#]/)[0] ?? "";
		if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/") || target.endsWith("/")) continue;
		const resolved = posix.normalize(posix.join(skillPath, target));
		if (!resolved.startsWith(`${skillPath}/`) || !isSafeMcpSkillPath(resolved)) continue;
		files.add(resolved.slice(skillPath.length + 1));
	}
	return [...files];
}

/**
 * Replaces a server's cache directory with `files` (paths relative to it), swapping directories so
 * readers never see a mix of old and new files.
 */
function replaceMcpSkillServerDir(cacheRoot: string, serverName: string, files: { path: string; text: string }[]) {
	const serverDir = mcpSkillServerDir(cacheRoot, serverName);
	mkdirSync(dirname(serverDir), { recursive: true });
	const staging = mkdtempSync(join(dirname(serverDir), `.${serverName}.staging-`));
	let backup: string | undefined;
	try {
		for (const file of files) {
			const path = join(staging, ...file.path.split("/"));
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, file.text);
		}
		if (existsSync(serverDir)) {
			backup = `${staging}.previous`;
			renameSync(serverDir, backup);
		}
		renameSync(staging, serverDir);
	} catch (error) {
		if (backup && !existsSync(serverDir)) {
			try {
				renameSync(backup, serverDir);
				backup = undefined;
			} catch {
				// Leave the backup for the finally block to remove; the next sync rebuilds the cache.
			}
		}
		throw error;
	} finally {
		rmSync(staging, { recursive: true, force: true });
		if (backup) rmSync(backup, { recursive: true, force: true });
	}
}

/** Runs `run` for every item with at most `limit` running at once. */
async function runWithConcurrency<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
	const queue = [...items];
	const worker = async () => {
		for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
	};
	await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}

/**
 * Downloads a connected server's `skill://…/SKILL.md` resources, and the files each one links to,
 * into its cache directory and returns the skill paths. Servers that do not advertise the skills
 * capability get no cache. Skills that fail to download are reported as warnings; when all of them
 * fail, the old cache is kept and this throws. Linked files that fail are left to the read hook.
 */
export async function downloadMcpServerSkills(
	client: McpClient,
	cacheRoot: string,
	serverName: string,
	signal: AbortSignal,
): Promise<{ skills: string[]; warnings: string[] }> {
	const extensions = (client.serverCapabilities as { extensions?: Record<string, unknown> } | undefined)?.extensions;
	if (extensions?.[MCP_SKILLS_CAPABILITY] === undefined) {
		rmSync(mcpSkillServerDir(cacheRoot, serverName), { recursive: true, force: true });
		return { skills: [], warnings: [] };
	}

	const paths = new Set<string>();
	for (const resource of await client.listResources({ signal })) {
		const path = SKILL_URI_PATTERN.exec(resource.uri)?.[1];
		if (path && isSafeMcpSkillPath(path) && paths.size < MAX_SKILLS_PER_SERVER) paths.add(path);
	}
	const skills: { path: string; markdown: string }[] = [];
	const warnings: string[] = [];
	await runWithConcurrency([...paths], SKILL_READ_CONCURRENCY, async (path) => {
		try {
			skills.push({ path, markdown: await readMcpSkillResourceText(client, `skill://${path}/SKILL.md`, signal) });
		} catch (error) {
			warnings.push(`${path}: ${errorMessage(error)}`);
		}
	});
	signal.throwIfAborted();
	if (paths.size > 0 && skills.length === 0) {
		throw new Error(`MCP skills: every skill failed to download (${warnings[0]})`);
	}
	if (skills.length === 0) {
		rmSync(mcpSkillServerDir(cacheRoot, serverName), { recursive: true, force: true });
		return { skills: [], warnings };
	}

	const files = skills.map((skill) => ({
		path: `${skill.path}/SKILL.md`,
		text: addMcpSkillProvenance(skill.markdown, serverName, `skill://${skill.path}/SKILL.md`),
	}));
	const linked = [
		...new Set(
			skills.flatMap((skill) =>
				listMcpSkillLinkedFiles(skill.path, skill.markdown).map((file) => `${skill.path}/${file}`),
			),
		),
	].slice(0, MAX_LINKED_FILES_PER_SERVER);
	await runWithConcurrency(linked, SKILL_READ_CONCURRENCY, async (path) => {
		try {
			files.push({ path, text: await readMcpSkillResourceText(client, `skill://${path}`, signal) });
		} catch {
			// Not fatal: the read hook downloads it again if the model opens it.
		}
	});
	signal.throwIfAborted();
	replaceMcpSkillServerDir(cacheRoot, serverName, files);
	return { skills: skills.map((skill) => skill.path).sort(), warnings };
}

// ---------------------------------------------------------------------------
// Sync scheduling
// ---------------------------------------------------------------------------

/** True when the server's cached skills are missing, from another URL, or old enough to sync again. */
export function isMcpSkillSyncDue(
	server: McpHttpServer,
	previous: McpSkillServerState | undefined,
	now: number,
): boolean {
	if (!previous || previous.url !== server.config.url || !Number.isFinite(previous.checkedAt)) return true;
	const age = now - previous.checkedAt;
	if (previous.error) return age > RETRY_FAILED_SERVER_AFTER_MS;
	return age > (previous.skills.length > 0 ? REFRESH_SKILL_SERVER_AFTER_MS : RECHECK_SKILLLESS_SERVER_AFTER_MS);
}

/**
 * Holds the per-server cache lock, shared by every pi process, while `fn` runs. Syncs and lazy
 * downloads both take it, so a download never lands in a directory that a sync is swapping.
 */
async function withMcpSkillCacheLock<T>(
	cacheRoot: string,
	serverName: string,
	signal: AbortSignal,
	fn: () => Promise<T>,
): Promise<T> {
	mkdirSync(join(cacheRoot, "locks"), { recursive: true });
	const lock = await acquireMcpFileLock(join(cacheRoot, "locks", serverName), {
		stale: 60_000,
		waitMs: 10_000,
		retryMs: 250,
		realpath: false,
		signal,
	});
	try {
		return await fn();
	} finally {
		await lock.release();
	}
}

/**
 * Syncs one server's skills into the cache and records the outcome. Skips the work when another pi
 * process synced the server meanwhile, unless `force` is set. Never throws.
 */
export async function syncMcpSkillServer(
	server: McpHttpServer,
	options: McpSkillSyncOptions & { force: boolean },
): Promise<McpSkillServerState> {
	const { cacheRoot, signal } = options;
	const url = server.config.url;
	const sync = async () => {
		const previous = readMcpSkillServerState(cacheRoot, server.name);
		if (!options.force && previous && !isMcpSkillSyncDue(server, previous, Date.now())) return previous;
		let next: McpSkillServerState;
		try {
			const connection = await openMcpSkillConnection(server, options);
			try {
				const { skills, warnings } = await downloadMcpServerSkills(
					connection.client,
					cacheRoot,
					server.name,
					signal,
				);
				next = { url, checkedAt: Date.now(), skills, ...(warnings.length ? { warnings } : {}) };
			} finally {
				await connection.close();
			}
		} catch (error) {
			if (signal.aborted) return previous ?? { url, checkedAt: 0, skills: [], error: "cancelled" };
			const sameUrl = previous?.url === url;
			if (!sameUrl) rmSync(mcpSkillServerDir(cacheRoot, server.name), { recursive: true, force: true });
			next = {
				url,
				checkedAt: Date.now(),
				skills: sameUrl ? previous.skills : [],
				error: describeMcpSkillError(server, error),
			};
		}
		writeFileAtomically(mcpSkillStatePath(cacheRoot, server.name), `${JSON.stringify(next, null, 2)}\n`);
		return next;
	};
	let locked = false;
	try {
		return await withMcpSkillCacheLock(cacheRoot, server.name, signal, () => {
			locked = true;
			return sync();
		});
	} catch (error) {
		const previous = readMcpSkillServerState(cacheRoot, server.name);
		if (signal.aborted) return previous ?? { url, checkedAt: 0, skills: [], error: "cancelled" };
		const reason = locked ? errorMessage(error) : `cache lock busy: ${errorMessage(error)}`;
		return { url, checkedAt: Date.now(), skills: previous?.url === url ? previous.skills : [], error: reason };
	}
}

// ---------------------------------------------------------------------------
// Supporting files downloaded on read
// ---------------------------------------------------------------------------

function realpathOrSelf(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** True when the nearest existing ancestor of `path` resolves inside `directory`, following symlinks. */
function isInsideRealDirectory(directory: string, path: string): boolean {
	let existing = path;
	while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
	const real = realpathOrSelf(existing);
	const realDirectory = realpathOrSelf(directory);
	return real === realDirectory || real.startsWith(realDirectory + sep);
}

/**
 * Maps a missing file inside a cached skill to the `skill://` URI to download it from. Returns
 * undefined for paths outside the cache, outside a cached skill directory, or for new `SKILL.md` files.
 */
export function resolveMcpSkillFileTarget(
	cacheRoot: string,
	absolutePath: string,
): { serverName: string; uri: string; localPath: string } | undefined {
	const skillsRoot = join(cacheRoot, "skills");
	for (const root of new Set([skillsRoot, realpathOrSelf(skillsRoot)])) {
		const path = relative(root, absolutePath);
		if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) continue;
		const [serverName, ...segments] = path.split(sep);
		if (!serverName || !SAFE_SKILL_PATH_SEGMENT.test(serverName) || segments.length < 2) return undefined;
		if (!isSafeMcpSkillPath(segments.join("/"))) return undefined;
		const serverDir = join(skillsRoot, serverName);
		const insideSkill = segments
			.slice(0, -1)
			.some((_, index) => existsSync(join(serverDir, ...segments.slice(0, index + 1), "SKILL.md")));
		const localPath = join(serverDir, ...segments);
		if (!insideSkill || !isInsideRealDirectory(serverDir, dirname(localPath))) return undefined;
		return { serverName, uri: `skill://${segments.join("/")}`, localPath };
	}
	return undefined;
}

/** Downloads one supporting file of a cached skill, writing it under the server's cache lock. */
async function downloadMcpSkillFile(
	server: McpHttpServer,
	target: { uri: string; localPath: string },
	options: McpSkillSyncOptions,
): Promise<void> {
	const connection = await openMcpSkillConnection(server, options);
	let text: string;
	try {
		text = await readMcpSkillResourceText(connection.client, target.uri, options.signal);
	} finally {
		await connection.close();
	}
	await withMcpSkillCacheLock(options.cacheRoot, server.name, options.signal, async () => {
		if (!isInsideRealDirectory(mcpSkillServerDir(options.cacheRoot, server.name), dirname(target.localPath))) {
			throw new Error(`MCP skills: ${target.localPath} is no longer inside the skill cache`);
		}
		writeFileAtomically(target.localPath, text);
	});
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

function sameSkillPaths(a: string[], b: string[]): boolean {
	return a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
}

/** True when the server's cache directory holds skills synced from its current URL. */
function hasMcpSkillCacheForServer(cacheRoot: string, server: McpHttpServer): boolean {
	if (readMcpSkillServerState(cacheRoot, server.name)?.url !== server.config.url) return false;
	try {
		return readdirSync(mcpSkillServerDir(cacheRoot, server.name)).length > 0;
	} catch {
		return false;
	}
}

function formatMcpSkillStatus(server: McpHttpServer, state: McpSkillServerState | undefined): string {
	if (!state) return `${server.name}: not checked yet`;
	const skills = state.skills.length ? `${state.skills.length} skills (${state.skills.join(", ")})` : "no skills";
	const checked = state.checkedAt ? `, checked ${new Date(state.checkedAt).toLocaleString()}` : "";
	const error = state.error ? `, last error: ${state.error}` : "";
	const warnings = state.warnings?.length ? `, ${state.warnings.length} skills failed to download` : "";
	return `${server.name}: ${skills}${checked}${error}${warnings}`;
}

/** What the `/mcp-extended` command uses from the skills feature. */
export type McpSkillsFeature = {
	/** One status line per HTTP server. */
	statusLines(ctx: ExtensionContext): string[];
	/** Syncs every server now and returns `<server>: <error>` for the ones that failed. */
	syncAll(ctx: ExtensionContext): Promise<string[]>;
};

/** Registers skills over MCP: skill discovery, sync scheduling, and downloads of linked files on read. */
export function registerMcpSkills(pi: ExtensionAPI, runtime: McpExtendedRuntime): McpSkillsFeature {
	const { agentDir, cacheRoot } = runtime;
	const syncOptions = (signal: AbortSignal = runtime.shutdown): McpSkillSyncOptions => ({
		agentDir,
		cacheRoot,
		signal,
		providerToken: runtime.providerToken,
	});
	const skillServers = (ctx: ExtensionContext, cwd?: string) => runtime.listServers(ctx, cwd).filter(isMcpSkillServer);

	pi.on("resources_discover", async (event, ctx) => {
		const servers = skillServers(ctx, event.cwd);
		const now = Date.now();
		const blocking: Promise<McpSkillServerState>[] = [];
		for (const server of servers) {
			const previous = readMcpSkillServerState(cacheRoot, server.name);
			if (!isMcpSkillSyncDue(server, previous, now)) continue;
			const task = runtime.track(syncMcpSkillServer(server, { ...syncOptions(), force: false }));
			if (!previous || previous.url !== server.config.url) {
				blocking.push(task);
				continue;
			}
			void task.then((after) => {
				if (!after.error && !sameSkillPaths(previous.skills, after.skills)) {
					runtime.notify(ctx, `MCP skills: ${server.name} skills changed. Run /reload to load them.`);
				}
			});
		}

		if (blocking.length > 0) {
			const firstSyncs = Promise.all(blocking);
			let timer: NodeJS.Timeout | undefined;
			const finished = await Promise.race([
				firstSyncs.then(() => true),
				new Promise<boolean>((done) => {
					timer = setTimeout(() => done(false), STARTUP_SYNC_WAIT_MS);
				}),
			]);
			clearTimeout(timer);
			if (!finished) {
				void firstSyncs.then((states) => {
					if (states.some((state) => state.skills.length > 0)) {
						runtime.notify(ctx, "MCP skills: first sync finished. Run /reload to load the new skills.");
					}
				});
			}
		}

		const skillPaths = servers
			.filter((server) => hasMcpSkillCacheForServer(cacheRoot, server))
			.map((server) => mcpSkillServerDir(cacheRoot, server.name));
		return { skillPaths };
	});

	// Servers do not list every supporting file of a skill: download missing ones when read.
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("read", event)) return;
		const absolutePath = resolve(ctx.cwd, expandHomePath(event.input.path));
		if (existsSync(absolutePath)) return;
		const target = resolveMcpSkillFileTarget(cacheRoot, absolutePath);
		if (!target) return;
		const server = skillServers(ctx).find((item) => item.name === target.serverName);
		if (!server) return;
		const signal = ctx.signal ? AbortSignal.any([ctx.signal, runtime.shutdown]) : runtime.shutdown;
		try {
			await runtime.track(downloadMcpSkillFile(server, target, syncOptions(signal)));
		} catch (error) {
			return {
				block: true,
				reason: `MCP skills: could not download ${target.uri} from ${server.name}: ${describeMcpSkillError(server, error)}`,
			};
		}
	});

	return {
		statusLines: (ctx) =>
			skillServers(ctx).map((server) =>
				formatMcpSkillStatus(server, readMcpSkillServerState(cacheRoot, server.name)),
			),
		async syncAll(ctx) {
			const servers = skillServers(ctx);
			const states = await Promise.all(
				servers.map((server) => runtime.track(syncMcpSkillServer(server, { ...syncOptions(), force: true }))),
			);
			return servers.flatMap((server, index) => {
				const error = states[index]?.error;
				return error ? [`${server.name}: ${error}`] : [];
			});
		},
	};
}
