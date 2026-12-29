// Limits this plugin's own files share: how much of a mail or a call a person is shown before they approve it. Private:
// no other plugin may import it.

/** A mail's longest text: what a person is shown whole before it goes. */
export const MAIL_TEXT_CHARS_MAX = 20_000;

/** How much of the quoted mail a person is shown. */
export const MAIL_QUOTE_CHARS_MAX = 10_000;

/** How many people one mail may go to: all of them are shown. */
export const MAIL_RECIPIENTS_MAX = 200;

/** The longest Graph call a person is shown whole. */
export const APPROVAL_CHARS_MAX = 20_000;
