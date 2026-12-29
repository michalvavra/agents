// A draft's HTML as a person reads and edits it: plain words above, and what it quotes below, which stays as it is.
// And a received mail as an agent reads it. Pure text work: nothing here is ever drawn as HTML.

/** What starts the quoted mail in a reply Outlook makes. */
const QUOTE = /(?:<hr\b[^>]*>\s*)?<div\b[^>]*\bid="?(?:x_)?divRplyFwdMsg"?/i;
/** The tags a text needs. Words among others may look different from what `htmlToText` shows. */
const PLAIN_TAGS = new Set(["div", "p", "br", "span"]);
const BLOCK_END = /<\/(?:div|p|tr|li|h[1-6]|blockquote|table|ul|ol)\s*>/gi;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** A draft's HTML, read. */
export type DraftBody = {
	/** The words above the quote. */
	readonly text: string;
	/** Whether `text` is all there is to see above the quote: only then may a person's words replace it. */
	readonly plain: boolean;
	/** The quoted mail as text (`""`: none). */
	readonly quote: string;
};

/** Reads a draft's HTML: its words, whether they may be edited as plain text, and its quote. */
export function readDraftBody(html: string): DraftBody {
	const { top, quote } = splitAtQuote(html);
	const tags = [...top.matchAll(/<\/?([a-z!][^\s/>]*)/gi)].map(([, name = ""]) => name.toLowerCase());
	return {
		text: htmlToText(top),
		plain: tags.every((name) => PLAIN_TAGS.has(name)) && !/\bstyle\s*=[^>]*(?:display|visibility|url\()/i.test(top),
		quote: htmlToText(quote),
	};
}

/** `html` with `text` above its quote. */
export function replaceDraftText(html: string, text: string): string {
	const { before, quote } = splitAtQuote(html);
	return `${before}${textToHtml(text)}${quote}`;
}

/** Plain text as HTML that `htmlToText` gives back as it was. */
export function textToHtml(text: string): string {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	const escaped = lines.map((line) =>
		line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("  ", " &nbsp;"),
	);
	return `<div>${escaped.join("<br>")}</div>`;
}

/** What a received mail says, for an agent: no links' addresses, nor the blanks newsletters pad their preview with. */
export function receivedMailText(html: string): string {
	return htmlToText(html.replace(/<a\b[^>]*>/gi, "<a>"))
		.replace(/\u034f|[\u00ad\u200b\u200c\u2060\ufeff]/g, "")
		.replace(/[^\S\n]+/g, " ")
		.replace(/ ?\n ?/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** What `html` says: its words, line breaks and links' addresses. */
export function htmlToText(html: string): string {
	return html
		.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/\s+/g, " ")
		.replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>(.*?)<\/a\s*>/gi, (_all, href: string, words: string) =>
			words.includes(href) || href === "" ? words : `${words} (${href})`,
		)
		.replace(/<br\b[^>]*>(?=\s*<\/(?:div|p)\s*>)/gi, "\n")
		.replace(/<br\b[^>]*>/gi, "\n")
		.replace(/<hr\b[^>]*>/gi, "\n---\n")
		.replace(BLOCK_END, "\n")
		.replace(/<[^>]*>/g, "")
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity)
		.replaceAll("\u00a0", " ")
		.replace(/[ \t]*\n[ \t]?/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** `html` cut into what stands before its body, the words above the quote, and the rest from the quote on. */
function splitAtQuote(html: string): { readonly before: string; readonly top: string; readonly quote: string } {
	const body = /<body\b[^>]*>/i.exec(html);
	const start = body === null ? 0 : body.index + body[0].length;
	const rest = html.slice(start);
	const quoted = QUOTE.exec(rest)?.index;
	const end = quoted ?? /<\/body\s*>/i.exec(rest)?.index ?? rest.length;
	return { before: html.slice(0, start), top: rest.slice(0, end), quote: rest.slice(end) };
}

/** The character an entity stands for; one unknown stays as written. */
function decodeEntity(all: string, name: string): string {
	if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? all;
	const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
	return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
}
