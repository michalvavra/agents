// What Graph gives about mail: a reply as Outlook makes one, its words above the mail it quotes, and an answer around it.

import type { GraphAnswer } from "../contract.ts";

/** A reply's HTML. */
export const REPLY_HTML =
	'<html><head><style>p{color:red}</style></head><body dir="ltr"><div>Ahoj Petře,<br>posílám.</div>' +
	'<hr tabindex="-1"><div id="divRplyFwdMsg"><b>From:</b> Petr</div><div>Original <a href="https://x.test/">here</a></div></body></html>';

/** Graph's answer to Ann with `body`. */
export function annAnswer(body: GraphAnswer["body"], status = 200): GraphAnswer {
	return { account: "ann@example.com", status, headers: {}, bodyEncoding: "json", body };
}
