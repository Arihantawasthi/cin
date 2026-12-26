# cin

A plain-language outline of the file you're reading, kept open next to the code.

When you open a file you didn't write, the first few minutes go to scrolling and working out what each function does. cin does that part for you. It asks an AI coding CLI you already use (Claude Code or Grok) to describe each function and class in one sentence. It then splits the body into the handful of steps it actually performs. Click a step and the editor jumps to those lines.

![cin's outline of orders.ts beside the editor. The block containing the cursor is highlighted.](docs/images/outline.png)

<sub>The screenshots use a small sample file. The summaries are unedited output from `claude` with the `haiku` model.</sub>

## What you get

Every top-level function, class and constant gets a card with a short summary. Bigger ones are split into their logical parts: validation, pricing, talking to the database and so on. They are grouped by what the code is for, not explained line by line.

The outline stays in sync with the editor:

- The block under your cursor is highlighted, and the outline scrolls to it as you move around.
- Hovering a block highlights its lines in the editor.
- Switching files switches the outline.
- Saving updates it.

You can filter blocks by text, fold and unfold them, and copy the whole outline as Markdown. The colours come from your VS Code theme, so light, dark and high-contrast themes all work.

<p>
  <img src="docs/images/filter-light.png" width="49%" alt="Filtering the outline for 'stock' in a light theme">
  <img src="docs/images/summarizing.png" width="49%" alt="Cards filling in while the remaining blocks are summarized">
</p>

## Requirements

- VS Code 1.150 or newer
- One of these CLIs, installed and signed in:
  - [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (`claude`)
  - Grok CLI (`grok`)

cin never handles API keys. It runs the CLI you've already set up, the same way you would run it in a terminal.

## Installing

cin isn't on the Marketplace yet, so for now you build it from source:

```bash
git clone https://github.com/Arihantawasthi/cin.git
cd cin
npm install
npm run compile
```

Open the folder in VS Code and press <kbd>F5</kbd>. A second VS Code window opens with cin loaded.

To install it in your everyday editor instead, package it as a `.vsix`:

```bash
npx @vscode/vsce package
code --install-extension cin-0.1.0.vsix
```

## Using it

The outline opens beside your editor when you open a file. If you've closed it, run **cin: Open Semantic View** from the Command Palette.

| Action | What happens |
| --- | --- |
| Click a block | Shows its code in the editor. Focus stays in the outline. |
| Double-click, or <kbd>Enter</kbd> | Jumps to the code and puts the cursor there. |
| <kbd>Space</kbd> | Shows the code without leaving the outline. |
| <kbd>↑</kbd> <kbd>↓</kbd> | Move between blocks. <kbd>Home</kbd> / <kbd>End</kbd> go to the first and last block. |
| <kbd>←</kbd> <kbd>→</kbd> | Fold and unfold blocks. |
| <kbd>/</kbd> or <kbd>Cmd/Ctrl</kbd>+<kbd>F</kbd> | Filter blocks by text. |

The buttons at the top refresh the outline, regenerate it from scratch without the cache, fold everything, and copy the outline as Markdown.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `cin.agent` | `claude` | Which CLI writes the outline: `claude` or `grok`. |
| `cin.claude.path` | `claude` | Path to the Claude CLI, if it isn't on your `PATH`. |
| `cin.claude.model` | `haiku` | Model passed with `--model`. Leave empty to use the CLI's default. |
| `cin.grok.path` | `grok` | Path to the Grok CLI. |
| `cin.grok.model` | | Model passed with `--model`. Leave empty to use the CLI's default. |
| `cin.grok.args` | `[]` | Extra arguments placed before `-p <prompt>`. |
| `cin.fontSize` | `16` | Text size in the outline, in pixels. It doesn't change the editor's font. Set it to `0` to match `editor.fontSize`. |

For example, to use Grok on a machine where it isn't on `PATH`:

```jsonc
// settings.json
"cin.agent": "grok",
"cin.grok.path": "/usr/local/bin/grok"
```

Haiku is the default because it's fast and cheap, and summaries this short don't gain much from a larger model.

## Caching

Each block is summarized separately, and the result is cached under a hash of the exact prompt plus the agent and model that answered it.

- If you reopen a file that hasn't changed, cin makes no agent calls. It doesn't even ask VS Code for the file's symbols.
- If you edit one function and save, only that function goes back to the agent. Everything else comes from the cache.
- Moving code around doesn't count as a change. Prompts number lines from the start of the block, so a function that moved twenty lines down still matches its cached summary.
- Switching agent or model starts fresh, because both are part of the cache key.

A natural question is whether editing one function can leave another function's cached summary stale. It can't. Each block's prompt contains only that block's own code. Editing one function never changes another block's prompt, so asking again would send exactly the same thing.

The cache lives in VS Code's extension storage. It survives restarts and keeps the most recently used 3,000 blocks across 500 files. **cin: Clear Outline Cache** empties it. The regenerate button skips it for the current file.

## Privacy

To summarize your code, cin sends it to the CLI you picked, and that CLI sends it to its provider. That's the same thing that happens when you paste code into that tool yourself. Only use cin on code you're allowed to share with that provider.

The CLI runs from a temporary directory, not from your workspace, so it gets only the block in the prompt and can't read other files in your project. Apart from those CLI calls, nothing leaves your machine.

## Known limitations

- Blocks come from VS Code's symbol provider, so the outline is only as good as the language support you have installed. A file with no symbols is summarized as one block.
- Every top-level symbol gets its own card, including one-line constants. In a file full of small declarations the outline can feel busy.
- The outline updates when you save, not as you type.
- Grok support has had far less use than Claude. If your Grok build expects different flags, pass them through `cin.grok.args`, and please open an issue.

## Development

```bash
npm run watch   # rebuild on change, then F5 in VS Code
npm test        # lint, type-check the webview, run the tests
```

The extension code is in `src/`. The agent adapters are in `src/agents/`, the cache is `src/cache.ts`, and the panel logic is `src/panel.ts`. The webview is plain JavaScript and CSS in `media/`, with no framework and no build step.

Issues and pull requests are welcome.
