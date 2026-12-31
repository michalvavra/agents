// Runs the component test files named as arguments in this one process: one bundle, one browser, and a server handed from
// case to case. `run-page-tests.ts` starts it.

/** The part of Pi Roam's `run-in-page.js` used here. */
type InPage = { runInPage(files: readonly string[]): Promise<void> };

// Pi Roam doesn't export it, so it is found beside the exported `testing/register`: a computed import, which fails at once
// if an update moves it. Without it: `node --import … --test --test-concurrency=4 --test-force-exit` over the files.
const register = import.meta.resolve("@earendil-works/pi-roam/v1/testing/register");
const { runInPage } = (await import(new URL("./testing/in-page/run-in-page.js", register).href)) as InPage;
await runInPage(process.argv.slice(2));
