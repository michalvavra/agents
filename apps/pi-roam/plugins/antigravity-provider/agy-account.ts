// The account agy is logged in to: its address (`agy login --status`), its plan, and how agy says there is no login.
// The credential itself stays with the CLI; nothing here reads it.

import { AcpClient } from "./acp-client.ts";
import { type AgyCommandOptions, type AgyEnvironment, runAgyCommand } from "./agy-cli.ts";
import { makeAgyHome } from "./agy-home.ts";

const LOGIN_TIMEOUT_MS = 10_000;
const SIGNED_IN_AS = /signed in as (\S+@\S+)/i;
const LOGGED_OUT =
	/(?:please|need to|must)\s+(?:log|sign)\s+in|not\s+(?:logged|signed)\s+in|authentication\s+required/i;

/** Where and as what to ask. */
type AccountQuestion = { readonly env: AgyEnvironment; readonly signal?: AbortSignal };

/** Whether a failed command's output says that nobody is logged in. */
export function saysLoggedOut(output: string): boolean {
	return LOGGED_OUT.test(output);
}

/** The account's email address; `undefined` when agy doesn't say. Rejects only once `signal` aborts. */
export async function readAgyAccount(command: string, question: AccountQuestion): Promise<string | undefined> {
	const options: AgyCommandOptions = { ...question, timeoutMs: LOGIN_TIMEOUT_MS };
	try {
		const { stdout } = await runAgyCommand(command, ["login", "--status"], options);
		return SIGNED_IN_AS.exec(stdout)?.[1];
	} catch {
		question.signal?.throwIfAborted();
		return undefined;
	}
}

/**
 * The plan's name (`Google AI Pro`); `undefined` when agy doesn't say. Only an ACP session names it, so one is opened
 * and closed, without a prompt. Rejects only once `signal` aborts.
 */
export async function readAgyPlan(command: string, { env, signal }: AccountQuestion): Promise<string | undefined> {
	signal?.throwIfAborted();
	const home = makeAgyHome();
	const client = new AcpClient({ command, env, home });
	const close = () => void client.close();
	signal?.addEventListener("abort", close, { once: true });
	try {
		await client.initialize();
		return (await client.newSession()).plan;
	} catch {
		signal?.throwIfAborted();
		return undefined;
	} finally {
		signal?.removeEventListener("abort", close);
		await client.close();
		home.remove();
	}
}
