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
		accounts: "Accounts",
		signedIn: "Signed in",
		signedOut: "Signed out",
		signIn: "Sign in",
		signOut: "Sign out",
		openSignIn: "Continue at Microsoft",
		signInHint: "Open it in a browser on this Mac. This page updates once you're signed in.",
		noAccounts: "No accounts yet.",
		addAccount: "Add account…",
		addTitle: "Add an account",
		editAccount: (email: string) => `Edit ${email}`,
		editTitle: "Edit account",
		appHelp: (redirectUri: string) =>
			`Both IDs are on the app registration's Overview in Microsoft Entra, where ${redirectUri} has to be a redirect URI for mobile and desktop applications.`,
		email: "Email",
		clientId: "Application (client) ID",
		tenant: "Directory (tenant)",
		tenantHint: "An ID, a domain, or common, organizations or consumers. Empty means common.",
		redirectUri: "Redirect URI",
		redirectUriHint: "Where the browser comes back to on the machine Pi runs on. Empty means the default.",
		add: "Add",
		save: "Save",
		saveSignsOut: "Save and sign out",
		cancel: "Cancel",
		editSignsOut: (email: string) =>
			`Saving signs ${email} out: its sign-in belongs to the app it was made with. Sign in again afterwards.`,
		removeAccount: (email: string) => `Remove ${email}`,
		removeTitle: (email: string) => `Remove ${email}?`,
		removeSignedIn: "It's signed out here and its sign-in is deleted. Nothing changes in the mailbox.",
		removeSignedOut: "Agents and apps can't use it any more. Nothing changes in the mailbox.",
		remove: "Remove",
		badClientId: "Copy the application (client) ID as it is: 32 letters and digits in five groups.",
		badTenant: "Enter a directory ID, a domain like example.com, or common, organizations or consumers.",
		badRedirectUri:
			"Enter http://localhost or http://127.0.0.1 with a port from 1024 to 65535 and any path, like http://localhost:8400/callback. Nothing after ? or #.",
		accountExists: (email: string) => `${email} is here already.`,
		accountGone: (email: string) => `${email} is not one of the accounts any more.`,
		tooManyAccounts: (most: number) => `A connection has ${formatNumber(most)} accounts at most.`,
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
