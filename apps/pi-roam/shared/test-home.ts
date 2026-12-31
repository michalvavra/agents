// A home folder of a Node test's own, so that nothing it runs reads or writes the person's. Every `.test.ts`,
// `.process.ts` and `.page.ts` imports it before anything else, as a module may read the home folder while it loads;
// `scripts/check-tests.ts` holds them to it. A `.test.tsx` has `page-server.ts` instead.

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-roam-test-home-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home });
// A process the test ended may still be writing there.
process.on("exit", () => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
