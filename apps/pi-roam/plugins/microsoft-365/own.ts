// What only this plugin's own files share: how much of a mail or a call a person is shown before they approve it, and
// where a sign-in comes back to. Private: no other plugin may import it.

/** A mail's longest text: what a person is shown whole before it goes. */
export const MAIL_TEXT_CHARS_MAX = 20_000;

/** How much of the quoted mail a person is shown. */
export const MAIL_QUOTE_CHARS_MAX = 10_000;

/** How many people one mail may go to: all of them are shown. */
export const MAIL_RECIPIENTS_MAX = 200;

/** The longest Graph call a person is shown whole. */
export const APPROVAL_CHARS_MAX = 20_000;

/** How many accounts one connection has at most. */
export const ACCOUNTS_MAX = 50;

/** How many accounts or sign-ins are read at once: version 0.3 may have left sign-ins beside those of the accounts. */
export const ACCOUNTS_READ_MAX = 1000;

/**
 * Where Microsoft sends the browser after the sign-in of an account that names no address of its own: a port of the
 * machine Pi runs on. The account's app registers it.
 */
export const REDIRECT_URI_DEFAULT = "http://localhost:53134/callback";

/** What an account signs in for; `offline_access` keeps it signed in beyond an hour. */
export const SIGN_IN_SCOPES = ["offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];
