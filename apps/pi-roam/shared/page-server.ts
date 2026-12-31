// What the servers of the component tests start with: a home folder of their own, so that nothing reads or writes the
// person's, and only the built-in plugins needed. Every `.test.tsx` names it in a head line, because the file itself runs
// in the browser: `// roam-test: server shared/page-server.ts`. `scripts/check-tests.ts` holds them to it.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNNEEDED_BUILT_INS } from "./unneeded-built-ins.ts";

/** What one server starts with. Pi Roam calls it before each start. */
export async function server() {
	const home = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-page-tests-")));
	return {
		options: { leaveOut: UNNEEDED_BUILT_INS },
		env: { HOME: home, USERPROFILE: home },
		// Nothing to put back, but without a `reset` Pi Roam starts a new server for every case.
		reset: () => {},
		close: () => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
	};
}
