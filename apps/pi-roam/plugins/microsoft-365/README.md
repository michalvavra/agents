# Microsoft 365

Outlook mail, calendar and the rest of Microsoft Graph for agents and apps. Sign-ins are kept in Pi's vault. Agents read and draft freely; a person sees, edits and approves each email, and approves every other change.

## For people

One connection per Pi, "Microsoft 365" in Global's Settings: its accounts, Sign in and Sign out (Admins). Accounts are
those of `~/.pi/microsoft-365/config.json`, which holds no secret:

```json
{ "accounts": [{ "email": "you@example.com", "client_id": "…", "tenant": "…" }] }
```

Sign in from a browser on the machine Pi runs on.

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
pnpm run test:page
```

`server.ts`, `worker.ts` and `web.tsx` only wire things up; each other file's head says what it holds. What a live Pi
keeps must stay as it is: the kind's versions (`contract-history.ts`), the sign-ins' JSON (`sign-in-store.ts`), the
approvals' memos (`write-approval.ts`, `send-approval.ts`) and the draft's digest (`mail-drafts.ts`).
