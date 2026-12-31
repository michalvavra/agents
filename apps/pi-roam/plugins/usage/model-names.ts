// Reading models' names. A model's family is read from its id: "claude-opus-5" is a Claude, "deepseek/deepseek-v4" a
// DeepSeek. The preferences keep a family by its key, so it takes in the models that come later. And models are found by
// name as Pi's own model list does: each word of the query begins a word of a name. Pure.

/** A family of models: its key, which the preferences store, and its name. */
export type ModelFamily = { readonly key: string; readonly label: string };

/** Names that aren't their key with a capital. */
const FAMILY_LABELS: Readonly<Record<string, string>> = {
	deepseek: "DeepSeek",
	glm: "GLM",
	gpt: "GPT",
	minimax: "MiniMax",
};

/** The family of key `key`. */
export function familyOfKey(key: string): ModelFamily {
	return { key, label: FAMILY_LABELS[key] ?? `${key.charAt(0).toUpperCase()}${key.slice(1)}` };
}

/** The family of the model `id`: its name's first word, without the maker some providers put before it (`maker/`). */
export function modelFamilyOf(id: string): ModelFamily {
	const name = id.slice(id.lastIndexOf("/") + 1).toLowerCase();
	// OpenAI's "o3" and "chatgpt-4o" are GPTs by another name.
	if (/^(?:o\d|chatgpt)/u.test(name)) return familyOfKey("gpt");
	return familyOfKey(/^[a-z]+/u.exec(name)?.[0] ?? name);
}

/** The families of `ids`, each once, by name. */
export function modelFamiliesOf(ids: readonly string[]): readonly ModelFamily[] {
	const byKey = new Map(ids.map(modelFamilyOf).map((family) => [family.key, family]));
	return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** The words of `text`: runs of letters and digits, without case and accents, as Pi's model search folds them. */
function searchWords(text: string): readonly string[] {
	const folded = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	return folded.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Whether each word of `query` begins a word of one of `texts`; no words match anything. */
export function matchesModelQuery(query: string | undefined, texts: readonly string[]): boolean {
	const words = texts.flatMap(searchWords);
	return searchWords(query ?? "").every((asked) => words.some((word) => word.startsWith(asked)));
}
