# Microsoft 365

Outlook mail, calendar and the rest of Microsoft Graph for agents and apps. Sign-ins are kept in Pi's vault. Agents read and draft freely; a person sees, edits and approves each email, and approves every other change.

## For people

One connection per Pi: **Global's Settings → Microsoft 365**. Admins add accounts there, change, remove and sign them in
and out. An account needs an app registration in Microsoft Entra:

- its **Application (client) ID** and **Directory (tenant) ID**, both on the registration's Overview. The tenant may also
  be a domain, or `common` (the default), `organizations` or `consumers`.
- a **Redirect URI**, registered under mobile and desktop applications: `http://localhost:53134/callback`, or another one
  typed at the account exactly as it is registered. It is `http` on `localhost` or `127.0.0.1`, with a port from 1024 to
  65535 and any path, without a query or fragment.

Sign in from a browser on the machine Pi runs on. Changing the client ID or the tenant signs the account out,
changing the redirect URI doesn't, and removing an account deletes its sign-in. An account with another email is another
account.

**An email an agent wants to send** shows in the conversation and the Inbox: Send, Edit or Don't send. If the draft
changes in Outlook meanwhile, nothing is sent. Text with formatting can only be edited in Outlook.

## For agents

`michalvavra__microsoft_365__connection`:

- `search_mail`: finds mail; with `texts` it also gives what each says, so what is new takes one call.
- `read_thread`: a whole conversation.
- `draft_mail`, `draft_reply`: save to Outlook's Drafts, without approval.
- `send_draft`: waits for a person, then answers the mail as it went, with their edits.
- `accounts`, `read` (Graph's GET) and `write` (POST, PATCH, PUT, DELETE) for the rest. A `write` shows a person the
  whole call, up to 20,000 characters, and waits for their yes.

```ts
const { rows } = await tools.michalvavra__microsoft_365__connection__search_mail({ search: { folder: "inbox", unread: true, texts: true } });
const { draft } = await tools.michalvavra__microsoft_365__connection__draft_reply({ reply: { message: rows[0].id, text: "…" } });
return await tools.michalvavra__microsoft_365__connection__send_draft({ draft });
```

## Who may do what

Agents of every session on this Pi may read as the signed-in accounts, so mail is within reach of whoever may talk to
an agent here. Give the agents None on the connection, or disable it at a place, to keep them out.

## Where the sign-ins are

Encrypted by Pi's vault, never in a chat, a tool's answer or a backup in the clear. The vault's key is by default a
file your user can read (**Settings → Things → Vault** can move it to the macOS Keychain), so an agent that may run
commands on this Mac as you is trusted with it. The approval guards the tools, not the machine.

## For other plugins

`contract.ts`: `Microsoft365Kind`, with `listUnreadMail` and `listEvents` for people at Editor.

## Develop

Needs the Node version in the package's `package.json`, and Chrome for the page tests. In the package's folder:

```sh
pnpm run check
pnpm run test
pnpm run test:process
pnpm run test:page
```

`server.ts`, `worker.ts` and `web.tsx` only wire things up; each other file's head says what it holds. What a live Pi
keeps must stay as it is: the kind's versions (`contract-history.ts`), the tables (`account-store.ts`), the sign-ins'
JSON (`sign-in-store.ts`), the approvals' memos (`approval-gates.ts`) and the draft's digest (`mail-drafts.ts`).

## License

MIT, see `LICENSE`.
