# Pi Roam plugins

My plugins for Pi Roam, one folder each in `plugins/`. Each has a README of its own.

- [Usage](plugins/usage/README.md): how much of your AI subscriptions is used, what your sessions used, and which models agents should use.
- [Claude Code](plugins/claude-code-provider/README.md): a Claude subscription as a model provider, through the Claude Code CLI.
- [Antigravity](plugins/antigravity-provider/README.md): a Google Antigravity subscription as a model provider, through its CLI.
- [Microsoft 365](plugins/microsoft-365/README.md): Outlook mail, calendar and Microsoft Graph for agents and apps.

## Install

Run `pnpm install` in the repository, then add this folder (`apps/pi-roam`) on Pi Roam's **Plugins** page. It is one source with every plugin; turn off those you don't want. After an edit, press **Apply** there.

## Develop

In this folder:

```bash
pnpm run check         # types, Pi Roam's rules, a build of every plugin, and that every test file has a suite
pnpm test              # rules and small servers, in seconds: after every change
pnpm run test:process  # whole servers and real processes: after a change to a plugin's server part, transport, storage or approvals, and before a release
pnpm run test:page     # page tests, in Chrome: after a change to a .tsx or .css
pnpm run test:live     # the real Claude Code and Antigravity CLIs, using quota
```

A test file's ending says its suite; [AGENTS.md](AGENTS.md#tests) has the table.

- The plugins share one `package.json`. Keep it without `dependencies`: Pi Roam builds a plugin only from packages installed inside this folder, and the workspace installs them at the repository's root.
- `shared/` holds code that more than one plugin uses. Import it, and other plugins, by relative path.
- `test-plugins/` holds plugins that only tests load. Pi Roam loads those in `plugins/` alone.
- Another repository can use a plugin's contract, for example `michalvavra-pi-roam-plugins/microsoft-365/contract`.
