# agents

My skills, extensions and plugins for AI coding agents.

- `AGENTS.md`: instructions every agent gets.
- `skills/`: my own skills.
- [`apps/pi-coding-agent/`](apps/pi-coding-agent/README.md): extensions and prompts for Pi.
- [`apps/pi-roam/`](apps/pi-roam/README.md): plugins for Pi Roam.
- `archive/`: retired skills and extensions, not loaded.

## Setup

```bash
git clone https://github.com/michalvavra/agents.git
cd agents
pnpm install
./scripts/link-skills.sh
```

`link-skills.sh` links each skill into `~/.agents/skills` (Pi, Codex, OpenCode, fx) and `~/.claude/skills` (Claude Code). Run it again after adding or removing one. It leaves other skills there alone, such as those installed with [`npx skills`](https://skills.sh/).

Then link the instructions into the agents you use. This replaces an existing file, so back it up first:

```bash
ln -sf "$PWD/AGENTS.md" ~/.pi/agent/AGENTS.md    # Pi
ln -sf "$PWD/AGENTS.md" ~/.config/pi/AGENTS.md   # Pi Roam
ln -sf "$PWD/AGENTS.md" ~/.codex/AGENTS.md       # Codex
ln -sf "$PWD/AGENTS.md" ~/.claude/CLAUDE.md      # Claude Code
ln -sf "$PWD/AGENTS.md" ~/.fx/AGENTS.md          # fx
```

[Pi](apps/pi-coding-agent/README.md#setup) and [Pi Roam](apps/pi-roam/README.md#install) need one more step each.

## Development

Needs Node 26.15.1 or newer.

```bash
pnpm run check    # lint, format, types and plugin builds
pnpm test
pnpm run format
```

## Credits

- [badlogic/pi-skills](https://github.com/badlogic/pi-skills)
- [steipete/agent-scripts](https://github.com/steipete/agent-scripts)
- [mitsuhiko/agent-stuff](https://github.com/mitsuhiko/agent-stuff)
- [trancong12102/pi-skills](https://github.com/trancong12102/pi-skills)
- [hjanuschka/shitty-extensions](https://github.com/hjanuschka/shitty-extensions)
- [nbbaier/agent-skills](https://github.com/nbbaier/agent-skills)
- [dmmulroy/.dotfiles](https://github.com/dmmulroy/.dotfiles)
- [mattpocock/skills](https://github.com/mattpocock/skills)
- [modem-dev/skills](https://github.com/modem-dev/skills)
- [humanlayer/skills](https://github.com/humanlayer/skills)
