// Runs the page tests: the component tests (`.test.tsx`) spread over a few processes, whose cases share a browser and a
// server, and each test of the whole app (`.page.ts`) in a process of its own.
// Usage, in the package's folder: `node scripts/run-page-tests.ts [--test-name-pattern=<pattern>] [file ...]`, by default
// every page test.

import { spawn } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

/** Each has a Chrome and servers of its own: more of them slow each other down. */
const COMPONENT_PROCESSES = 3;

const { values, positionals } = parseArgs({
	options: { "test-name-pattern": { type: "string", multiple: true, default: [] } },
	allowPositionals: true,
});
const files = positionals.length > 0 ? positionals : globSync("{plugins/*/test,shared}/*.{test.tsx,page.ts}");
const components = files.filter((file) => file.endsWith(".test.tsx"));
const wholeApp = files.filter((file) => file.endsWith(".page.ts"));
if (files.length === 0 || components.length + wholeApp.length < files.length)
	throw new Error("Takes page tests, *.test.tsx and *.page.ts, and runs in the package's folder.");

const exitCodes = await Promise.all([
	...spreadByCases(components).map((group) => runTests(["scripts/page-group.ts", ...group])),
	...wholeApp.map((file) => runTests([file])),
]);
process.exitCode = exitCodes.every((code) => code === 0) ? 0 : 1;

/** `files` in as many groups as there are processes, with about as many cases in each. */
function spreadByCases(files: readonly string[]): string[][] {
	const sized = files.map((file) => ({ file, cases: readFileSync(file, "utf8").match(/\bit\(/g)?.length ?? 0 }));
	const groups = Array.from({ length: COMPONENT_PROCESSES }, () => ({ cases: 0, files: [] as string[] }));
	for (const { file, cases } of sized.toSorted((a, b) => b.cases - a.cases)) {
		const smallest = groups.reduce((least, group) => (group.cases < least.cases ? group : least));
		smallest.files.push(file);
		smallest.cases += cases;
	}
	// In the order of their paths, a plugin's files follow each other, and can share a server.
	return groups.filter((group) => group.files.length > 0).map((group) => group.files.toSorted());
}

/** Runs `script` with its arguments as tests. Answers the exit code. */
function runTests(script: readonly string[]): Promise<number> {
	const options = [
		"--disable-warning=ExperimentalWarning",
		"--import",
		"@earendil-works/pi-roam/v1/testing/register",
		"--test-timeout=120000",
		// The browser and its connections would keep the process running.
		"--test-force-exit",
		...values["test-name-pattern"].map((pattern) => `--test-name-pattern=${pattern}`),
	];
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [...options, ...script], { stdio: "inherit" });
		child.on("error", reject);
		// Without a code a signal ended it.
		child.on("close", (code) => resolve(code ?? 1));
	});
}
