# Changelog

## [0.5.0]

- Each account can have its own redirect URI, for an app registration that has another one than
  `http://localhost:53134/callback`. Accounts there already keep that default.
- It has to be `http` on `localhost` or `127.0.0.1` with a port from 1024 to 65535. Changing it leaves the account signed
  in, and ends its sign-in still waiting for the browser.
- Sign-ins of version 0.3 are no longer moved over: after an update straight from 0.3, add the account again and sign in.
- An update stores the accounts anew: version 0.4 can't read them afterwards.

## [0.4.2]

- Says "Plugin" at the end of its row in the sidebar too.

## [0.4.1]

- A malformed request to the port a sign-in waits on no longer stops Pi: it is refused, and the sign-in goes on waiting.
- The code a browser brings back is used once, also when two requests bring it at the same time.
- MIT license.

## [0.4.0]

- Accounts are added, changed and removed on the connection's Settings face, by Admins. Accounts in
  `~/.pi/microsoft-365/config.json` are not read any more; the file is left as it is.
- A signed-in account moves over by itself, still signed in. One that was only in the file is added again in Settings.
- Changing an account's client ID or tenant signs it out, and says so first; removing one deletes its sign-in.
- The redirect URI is always `http://localhost:53134/callback`, and new sign-ins ask for the default scopes.
- An approval sends one mail at most, also when it is used again or Microsoft didn't answer.
- A sign-in still waiting for the browser ends when the plugin is updated or its connection deleted, so the next one no
  longer finds its port in use.
- Signing one account in or out no longer blocks the other accounts' buttons.
- Unread mail and events stop being read once the page that asked is gone.

## [0.3.3]

- Says "Plugin" at the end of its row in Settings, and as what it is on its own page.

## [0.3.2]

- Microsoft 365's current (Copilot) icon, in one colour like Pi's other icons.

## [0.3.1]

- Microsoft 365's own icon.

## [0.3.0]

- A search gives what the mails say (`texts`) and takes `since`: what is new, or finding and reading a mail, is one call.
- Tools find the connection by themselves. Outlook links come only when asked for.
- Many calls at once no longer fail: they take turns, and one Microsoft had no room for is made again.

## [0.2.0]

- Sign-ins are kept encrypted in Pi's vault, no longer in files shared with the pi extension: sign in once more.
- Mail tools: search, read a conversation, draft, reply. A draft needs no approval.
- Sending shows the email itself, to edit, send or decline.

## [0.1.0]

- Graph reads, approved writes, unread mail and events for apps, sign-in shared with the pi extension.
