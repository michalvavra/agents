// What counts as an email address, in one pattern: the config's accounts, the account a call names and the recipients a
// person types. No Node or page API here: the server and the page both load it.

const EMAIL_ADDRESS = /^[^@\s/\\<>]+@[^@\s/\\<>]+$/;

/** Whether `text` is one bare address: no name beside it, nothing around it. */
export function isEmailAddress(text: string): boolean {
	return EMAIL_ADDRESS.test(text);
}

/** `email` as accounts are compared and kept, trimmed and in small letters; throws when it is no address. */
export function normalizeEmailAddress(email: string): string {
	const normalized = email.trim().toLowerCase();
	if (!isEmailAddress(normalized)) throw new Error(`Invalid email address: ${email}`);
	return normalized;
}

/** The addresses in what a person typed, between commas, semicolons and line ends; none is checked yet. */
export function splitEmailAddresses(text: string): string[] {
	return text
		.split(/[,;\n]/)
		.map((one) => one.trim())
		.filter((one) => one !== "");
}
