// The built-in plugins that no server test here needs, for `testServer`'s `leaveOut`: without them a server starts sooner.
// `runner` isn't among them: it runs the sessions' workers. A name that Pi Roam drops makes `testServer` refuse the list.

/** Built-in plugins a server test of these plugins runs without, by folder name. */
export const UNNEEDED_BUILT_INS: readonly string[] = [
	"agent-to-agent",
	"backup",
	"canvas",
	"chrome",
	"control",
	"debug",
	"docs",
	"git",
	"home",
	"host-bridge",
	"html-widgets",
	"layout",
	"markdown-documents",
	"mcp",
	"mentions",
	"model-tools",
	"onboarding",
	"ports",
	"public-address",
	"search",
	"ssh",
	"subagents",
	"terminals",
	"transcript",
	"translations",
	"vcs",
];
