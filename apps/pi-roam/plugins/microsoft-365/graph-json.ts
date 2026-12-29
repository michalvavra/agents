// Reading Graph's JSON, which is anyone's words: each value is taken only as the type it should have, and an address
// becomes a link only when it is https.

/** `value` as an object; `{}` when it is none. */
export function graphRecord(value: unknown): Record<string, unknown> {
	// An object that is no list has string keys: all a record says.
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

/** `value` as a list of objects; `[]` when it is none. */
export function graphRecords(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.map(graphRecord) : [];
}

/** `value` as text; `""` when it is none. */
export function graphText(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/** `value` as an address a person may open; `""` unless it is https: an invitation's link is its sender's text. */
export function httpsLink(value: unknown): string {
	const link = graphText(value);
	return URL.canParse(link) && new URL(link).protocol === "https:" ? link : "";
}

/** A Graph recipient's address (`""`: none). */
export function recipientAddress(recipient: unknown): string {
	return graphText(graphRecord(graphRecord(recipient).emailAddress).address);
}

/** The addresses of a list of Graph recipients. */
export function recipientAddresses(list: unknown): string[] {
	return graphRecords(list).map(recipientAddress);
}

/** A Graph recipient as an agent reads it: `Ann <ann@example.com>`. */
export function recipientLabel(recipient: unknown): string {
	const name = graphText(graphRecord(graphRecord(recipient).emailAddress).name);
	const address = recipientAddress(recipient);
	return name === "" || name === address ? address : `${name} <${address}>`;
}
