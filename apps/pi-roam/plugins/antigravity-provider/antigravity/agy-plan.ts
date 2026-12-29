// The plan of the account agy is logged in to. Only an ACP session names it: one is opened and closed, without a prompt.

import { makeAgyHome } from "./agy-home.ts";
import { AcpClient } from "./client.ts";

/** The plan's name (`Google AI Pro`); undefined when agy doesn't say, or `signal` aborts. */
export async function agyPlan(
	command: string,
	env: NodeJS.ProcessEnv,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const home = makeAgyHome();
	const client = new AcpClient({
		spawn: { command, args: ["acp", "--gemini-dir", home.data], env },
		cwd: home.workspace,
		clientInfo: { name: "pi-roam", version: "0.1.0" },
	});
	const close = () => void client.close();
	signal?.addEventListener("abort", close, { once: true });
	try {
		await client.initialize();
		return (await client.newSession(home.workspace)).plan;
	} catch {
		return undefined;
	} finally {
		signal?.removeEventListener("abort", close);
		await client.close();
		home.remove();
	}
}
