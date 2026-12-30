// Finding models by name, as Pi's own model list does: each word of the query begins a word of a name. Pure.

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
