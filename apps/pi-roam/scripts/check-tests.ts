// Fails for a test file that no command would run, and for one that could reach the person's home folder.
// Usage: `node scripts/check-tests.ts`.

import { globSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const PACKAGE = join(import.meta.dirname, "..");
process.exitCode = checkTests() ? 0 : 1;

/** Prints what is wrong with the test files. Answers whether nothing is. */
function checkTests(): boolean {
	const sources = globSync("{plugins,shared,test-plugins}/**/*.{ts,tsx,mjs}", { cwd: PACKAGE }).map(readSource);
	const checked = sources.filter(({ path }) => /^(?:plugins\/[^/]+\/test|shared)\//.test(path));
	const problems = checked.flatMap((source) => {
		const problem = problemOf(source, sources);
		return problem === undefined ? [] : [`${source.path}: ${problem}`];
	});
	for (const problem of problems) console.error("PROBLEM", problem);
	if (problems.length === 0) console.log("ok      every test file has a suite and a home folder of its own");
	return problems.length === 0;
}

type Source = {
	/** From the package's folder. */
	readonly path: string;
	readonly text: string;
	/** Its words, file names among them. */
	readonly words: ReadonlySet<string>;
};

function readSource(path: string): Source {
	const text = readFileSync(join(PACKAGE, path), "utf8");
	return { path, text, words: new Set(text.match(/[\w.-]+/g)) };
}

/** What is wrong with `source`, a file beside the tests; `undefined` if nothing. */
function problemOf(source: Source, sources: readonly Source[]): string | undefined {
	const { path, text } = source;
	const name = basename(path);
	const ending = /\.(?:test\.tsx?|process\.ts|page\.ts|live\.ts)$/.exec(name)?.[0];
	if (ending === undefined) {
		// Helpers and stand-ins are named by the tests that use them.
		if (sources.some((other) => other !== source && other.words.has(name))) return undefined;
		return "no command runs it and no file names it. A test ends in .test.ts, .process.ts, .test.tsx, .page.ts or .live.ts";
	}
	if (!/^(?:plugins\/[^/]+\/test|shared)\/[^/]+$/.test(path)) return "no command runs a test in a folder below";
	switch (ending) {
		case ".live.ts":
			// The real CLIs need the person's sign-in.
			return undefined;
		case ".test.tsx": {
			const line = "// roam-test: server shared/page-server.ts";
			return text.split("\n").includes(line) ? undefined : `lacks the line \`${line}\``;
		}
		default: {
			const home = relative(dirname(path), "shared/test-home.ts");
			const line = `import "${home.startsWith(".") ? home : `./${home}`}";`;
			return /^import\b.*$/m.exec(text)?.[0] === line ? undefined : `its first import has to be \`${line}\``;
		}
	}
}
