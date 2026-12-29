// Every text people read in the Microsoft 365 plugin.

import { formatNumber } from "@earendil-works/pi-roam/v1";
import { microsoft365Plugin } from "./plugin.ts";

const MEGABYTE = 1024 * 1024;

/** The plugin's texts, by key. */
export const messages = microsoft365Plugin.messages({
	en: {
		kindTitle: "Plugin",
		tickRead: "Read mail, calendar and files",
		tickWrite: "Write drafts; send and change with approval",
		tickView: "See mail and calendar in apps",
		tickManage: "Sign in and out",
		approvalTitle: "Approve a change in Microsoft 365",
		loading: "Loading…",
		accounts: "Accounts",
		signedIn: "Signed in",
		signedOut: "Signed out",
		signIn: "Sign in",
		signOut: "Sign out",
		openSignIn: "Continue at Microsoft",
		signInHint: "Open it in a browser on this Mac. This page updates once you're signed in.",
		noAccounts: (path: string) => `No accounts yet. Add your email, client_id and tenant to "accounts" in ${path}.`,
		kept: "Sign-ins are kept encrypted in Pi's vault.",
		sendTitle: "Send this email?",
		sendFrom: "From",
		sendReplyTo: "Replies go to",
		sendTo: "To",
		sendCc: "Cc",
		sendBcc: "Bcc",
		sendSubject: "Subject",
		sendText: "Message",
		sendAttachments: "Attachments",
		sendAttachment: (name: string, bytes: number) =>
			bytes < MEGABYTE
				? `${name} (${formatNumber(Math.max(1, Math.round(bytes / 1024)))} KB)`
				: `${name} (${formatNumber(bytes / MEGABYTE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB)`,
		sendQuote: "Quoted below",
		sendQuoteCut: "Shortened here. The whole mail is in Outlook.",
		sendFormatted:
			"This email has formatting that can't be shown or edited here. Check it in Outlook before sending.",
		sendOpen: "Open in Outlook",
		sendEdit: "Edit",
		sendNow: "Send",
		sendDecline: "Don't send",
		sendFailed: "Your answer didn't go through. Try again.",
		sendNoSubject: "(no subject)",
		badAddress: (address: string) => `"${address}" is not an email address.`,
		noRecipient: "Add at least one recipient.",
		textTooLong: "The message or subject is too long.",
	},
});
