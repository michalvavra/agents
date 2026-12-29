import { defineConfig } from "oxfmt";

// Mirrors pi's biome formatter settings (https://github.com/earendil-works/pi/blob/main/biome.json).
// Skills, docs and YAML are left as their authors wrote them.
export default defineConfig({
	useTabs: true,
	tabWidth: 3,
	printWidth: 120,
	semi: true,
	singleQuote: false,
	trailingComma: "all",
	arrowParens: "always",
	bracketSpacing: true,
	sortPackageJson: false,
	ignorePatterns: ["archive/**", "skills/**", "**/*.{md,yaml,yml,html}"],
});
