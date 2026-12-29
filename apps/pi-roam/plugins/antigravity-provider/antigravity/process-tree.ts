import type { ChildProcess } from "node:child_process";

/** Detach on POSIX so the agent has no controlling tty and group kills reach its children. */
export const spawnDetached = process.platform !== "win32";

export function killProcessTree(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void {
	try {
		if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
		else child.kill(signal);
	} catch {
		// Already gone during cleanup.
	}
}
