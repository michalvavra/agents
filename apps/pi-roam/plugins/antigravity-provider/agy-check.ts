// One check of the Antigravity CLI: whether it is installed and logged in, as whom, and the models it lists.

import { redactedErrorText, redactedStart } from "../../shared/secret-redaction.ts";
import { readAgyAccount, readAgyPlan, saysLoggedOut } from "./agy-account.ts";
import { type AgyEnvironment, findAgyCommand, runAgyCommand } from "./agy-cli.ts";
import { type AgyModel, parseAgyModels } from "./agy-models.ts";

const VERSION_TIMEOUT_MS = 10_000;
const MODELS_TIMEOUT_MS = 30_000;
const DETAIL_LENGTH = 300;
/** The limit of a whole check, over its commands' own limits together: none may block the next check for good. */
const CHECK_DEADLINE_MS = 2 * 60 * 1000;

/** What is known of an installed CLI. */
type AgyInstall = { readonly command: string; readonly version?: string };

/** What one check found. */
export type AgyCheck =
	| { readonly kind: "missing" }
	| ({ readonly kind: "loggedOut" } & AgyInstall)
	/** Installed, but it gave no models, and said nothing of its login beyond `account`; `detail` is why, redacted. */
	| ({ readonly kind: "failed"; readonly account?: string; readonly detail: string } & AgyInstall)
	| ({
			readonly kind: "listed";
			readonly account?: string;
			readonly plan?: string;
			readonly models: readonly AgyModel[];
	  } & AgyInstall);

/** Where to look for the CLI, and what bounds the check. */
export type AgyCheckOptions = {
	readonly env: AgyEnvironment;
	readonly signal?: AbortSignal;
	/** Two minutes by default. */
	readonly deadlineMs?: number;
};

/** Checks the CLI `env` names. Rejects only once `signal` aborts; past the deadline the check has failed. */
export async function checkAgyCli(options: AgyCheckOptions): Promise<AgyCheck> {
	const { env, signal: ended, deadlineMs = CHECK_DEADLINE_MS } = options;
	const command = findAgyCommand(env);
	if (command === undefined) return { kind: "missing" };
	const deadline = AbortSignal.timeout(deadlineMs);
	const signal = ended === undefined ? deadline : AbortSignal.any([ended, deadline]);
	let known: AgyInstall & { readonly account?: string } = { command };
	const failed = (detail: string): AgyCheck => ({
		...known,
		kind: "failed",
		detail: redactedStart(detail, DETAIL_LENGTH),
	});
	try {
		const asked = await runAgyCommand(command, ["--version"], { env, timeoutMs: VERSION_TIMEOUT_MS, signal });
		const version = asked.code === 0 ? asked.stdout.trim().split(/\r?\n/)[0] : undefined;
		known = { command, version };
		known = { ...known, account: await readAgyAccount(command, { env, signal }) };
		const listed = await runAgyCommand(command, ["models"], { env, timeoutMs: MODELS_TIMEOUT_MS, signal });
		if (listed.timedOut) return failed("`agy models` timed out.");
		const models = listed.code === 0 ? parseAgyModels(listed.stdout) : [];
		if (models.length > 0) {
			return { ...known, kind: "listed", plan: await readAgyPlan(command, { env, signal }), models };
		}
		const output = `${listed.stderr}\n${listed.stdout}`.trim();
		if (saysLoggedOut(output)) return { kind: "loggedOut", command, version };
		return failed(output === "" ? "`agy models` listed no models." : output);
	} catch (error) {
		ended?.throwIfAborted();
		return failed(deadline.aborted ? "The Antigravity CLI didn't answer in time." : redactedErrorText(error));
	}
}
