<div align="center">

# ✻ Claude Code Wrapped

**Your AI coding year, roasted. Right in your terminal.**

Spotify Wrapped for Claude Code, Codex and Cursor. It reads what your AI tools left on your laptop,<br>
then tells you who you cheated on, how many times your AI reached for `sed`, and how many times you typed "done?".

```bash
npx github:snehaa-eth/claude-code-wrapped
```

[**Website**](https://codewrapped-2026.vercel.app) · [**Sample wrap**](https://codewrapped-2026.vercel.app/s#sample) · [⭐ Star if it roasted you](https://github.com/snehaa-eth/claude-code-wrapped)

<img src="docs/terminal.gif" alt="claude-code-wrapped running in a terminal" width="760">

</div>

## What you get

An 18-screen animated show in your terminal, then a shareable video.

| | |
|---|---|
| **The AI roster** | Which AIs you used and how much. Your main gets "Main character", the next gets "Side piece", the third is "The ex you still text". |
| **The sed count** | Every shell command your agents ran, split and counted, `sed -i` included. It's *their* habit, so it roasts them, not you. |
| **Tokens burned** | Total across every tool, plus how many novels' worth of text was written to you. |
| **The 3 AM ratio** | A 24-hour chart of when you summon them, and which AI got which hour. |
| **Coding age** | A slot machine that guesses how old you code, from *your* habits only. |
| **Your catchphrase** | The short reply you typed most. "done?" ×93 rains down the screen. |
| **Pop quizzes** | Guess which command your AIs ran most (grep? sed? git?) and your favourite project. Press 1-4. |
| **Your year as a commit** | `git log -1` with every AI as a co-author. |
| **Your persona** | The 3 AM Goblin, The AI Polyamorist, Middle Manager of Robots, and more. |
| **Live roast** *(optional)* | Say yes and your own `claude` CLI writes every joke from your real numbers. |

<div align="center">
<img src="docs/share-video.gif" alt="the share video" width="380">
<p><sub>Press <b>S</b> at the end to make this video in your browser, then post it on X.</sub></p>
</div>

## Supported tools

It uses whichever of these you have. One tool works. All three is funnier.

| Tool | What it reads | What it counts |
|---|---|---|
| **Claude Code** | `~/.claude/projects/**/*.jsonl`, `history.jsonl`, `stats-cache.json` | sessions, prompts, tokens, tools, shell commands, sub-agents, skills, models, lines written |
| **Codex** | `~/.codex/sessions/**/rollout-*.jsonl` | sessions, prompts, tokens, shell commands, `apply_patch` edits, models, weekly-limit % |
| **Cursor** | Cursor's local `state.vscdb` (read-only, via `sqlite3`) | chats, prompts, tool calls, terminal commands, models, tokens |

## Privacy

- **Nothing is uploaded.** The script reads local files and draws in your terminal.
- **Live roast is opt-in.** It runs `claude -p` on your own account and sends only summary numbers.
- **The share video is made in your browser.** Your numbers travel in the link's `#fragment`, and browsers never send that part to a server. Project names are left out of the link.
- **It's one readable file**, with no dependencies: [`cli/claude-wrapped.mjs`](cli/claude-wrapped.mjs).

## Options

```bash
npx github:snehaa-eth/claude-code-wrapped              # your wrap
npx github:snehaa-eth/claude-code-wrapped --sample     # made-up data, try it first
npx github:snehaa-eth/claude-code-wrapped --year 2025  # another year
npx github:snehaa-eth/claude-code-wrapped --no-ai      # built-in jokes only
npx github:snehaa-eth/claude-code-wrapped --json       # raw stats
npx github:snehaa-eth/claude-code-wrapped --link       # just print your share link
```

No npx? `curl -fsSL https://codewrapped-2026.vercel.app/wrap.mjs -o /tmp/wrap.mjs && node /tmp/wrap.mjs`

Keys: **Enter / →** next · **←** back · **1-4** quizzes · **S** share · **q** quit. Needs Node 18+.

## Contributing

Pull requests are welcome, especially **readers for more tools**: Windsurf, GitHub Copilot, Aider, Gemini CLI, Zed. Each reader is one function that returns the same shape (see `readCodex` in the CLI), and the merge, roasts and video pick it up automatically.

Better jokes are welcome too. The built-in roasts live in `roasts()`.

```bash
git clone https://github.com/snehaa-eth/claude-code-wrapped && cd claude-code-wrapped
npm run sample        # play the terminal show with sample data
npm run site:dev      # landing + share page on http://localhost:3000
```

## Layout

```
cli/claude-wrapped.mjs   the whole terminal app (zero dependencies)
site/public/             landing page, share/video page (s.html), og image
site/server.mjs          optional tiny server for self-hosting
```

---

<div align="center">

If it made you laugh, **[⭐ star it](https://github.com/snehaa-eth/claude-code-wrapped)** and follow **[@snehaa-eth](https://github.com/snehaa-eth)**.

<sub>Unofficial fan project. Not affiliated with Anthropic, OpenAI or Anysphere.</sub>

</div>
