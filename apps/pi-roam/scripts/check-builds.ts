// Builds every facet of every plugin the way Pi Roam does when it installs a repository, so a facet Pi would refuse
// fails here first. Usage: `node scripts/check-builds.ts [repository folder]`, by default this package's.

import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type AppApi, type BuildOptions, buildFacet, discoverPlugins } from "@earendil-works/chord/plugins";

type FacetKinds = Readonly<Record<string, Pick<BuildOptions, "hostPackages" | "platform">>>;

/** The installed Pi Roam's real folder, from the nearest `node_modules` above `from` (pnpm hoists it to the root's). */
async function findPiRoamFolder(from: string): Promise<string> {
	for (let folder = from; ; folder = dirname(folder)) {
		const candidate = join(folder, "node_modules", "@earendil-works", "pi-roam");
		if (existsSync(join(candidate, "package.json"))) return realpath(candidate);
		if (folder === dirname(folder)) throw new Error(`No node_modules above ${from} has @earendil-works/pi-roam.`);
	}
}

/** Pi Roam's facet kinds and API rules, which its package doesn't export: read from its files. */
async function loadBuildRules(): Promise<{ kinds: FacetKinds; api: AppApi }> {
	const source = join(await findPiRoamFolder(import.meta.dirname), "dist", "src");
	const app = (await import(pathToFileURL(join(source, "app.js")).href)) as { KINDS: FacetKinds };
	const install = (await import(pathToFileURL(join(source, "install.js")).href)) as { PLUGIN_API: AppApi };
	return { kinds: app.KINDS, api: install.PLUGIN_API };
}

/** Builds every facet of `repository`'s plugins, printing each one's result. Answers how many failed. */
async function checkPluginBuilds(repository: string): Promise<number> {
	const { kinds, api } = await loadBuildRules();
	const root = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-check-builds-")));
	try {
		// Pi finds a repository through a link in its sources folder.
		await symlink(await realpath(repository), join(root, "repository"), "dir");
		const { plugins, problems } = await discoverPlugins([root], { kinds: Object.keys(kinds) }, BACKGROUND_CONTEXT);
		let failures = problems.length;
		for (const { error } of problems) console.error("PROBLEM", error);
		for (const plugin of plugins) {
			for (const kind of Object.keys(plugin.facets)) {
				const rules = kinds[kind];
				if (rules === undefined) throw new Error(`${plugin.name} has a facet of an unknown kind: ${kind}`);
				const { hostPackages, platform } = rules;
				const built = await buildFacet(plugin, kind, { hostPackages, platform, api, plugins }, BACKGROUND_CONTEXT);
				if (built.kind === "failed") {
					failures += 1;
					console.error("FAILED ", plugin.name, kind, built.errors);
				} else {
					console.log("ok     ", plugin.name, kind);
				}
			}
		}
		return failures;
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

const failures = await checkPluginBuilds(resolve(process.argv[2] ?? join(import.meta.dirname, "..")));
if (failures > 0) console.error(`${failures} failed.`);
// Explicit: esbuild's service would keep the process running.
process.exit(failures === 0 ? 0 : 1);
