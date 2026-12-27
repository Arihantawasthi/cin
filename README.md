# cin

The file you're reading, drawn as a graph you can move around in, with every function explained in plain language.

When you open a file you didn't write, the first few minutes go to scrolling and working out what each function does and what calls it. cin does that part for you. Each function becomes a box, and arrows show who calls whom. Click a box to find out what it does and how, and to open a flowchart of its steps, decisions and loops. The words come from an AI coding CLI you already use (Claude Code or Grok), and only for the boxes you ask about.

![orders.ts as a graph. placeOrder is open, showing its flowchart, and the boxes that call validateOrder and priceOrder are highlighted.](docs/images/graph.png)

<sub>The screenshots use a small sample file. The explanations are unedited output from `claude` with the `haiku` model.</sub>

## What you get

**A graph of the file.** The file sits at the top, with its classes and functions below. An arrow means one calls the other, and a dashed arrow means a function is passed along as a callback. A helper used in five places is one box with five arrows. Small variables and types are chips on the file or class they belong to. Hover a chip to see which functions use it.

**Explanations when you want them.** Drawing the graph is free and instant, and sends nothing anywhere. Click a box to have it explained, or use **Explain all** for the whole file.

**A flowchart inside each function.** Opening an explained box draws its steps in place: decisions with their branches, loops with their way back, and early exits off to the side. You can keep several open at once.

**The exact spot of every call.** Hover a function and its arrows light up, along with the boxes inside it that make each call. Hover the function being called to see the same thing from the other end.

**The editor stays in step.** Hovering a box highlights its lines, clicking a line range shows them, and the box under your cursor is marked. Saving the file updates the graph.

If the panel is narrow, or you'd rather read top to bottom, switch to the list with the button at the top. Both views use your VS Code theme.

<p>
  <img src="docs/images/graph-light.png" width="49%" alt="The graph in a light theme with priceOrder opened">
  <img src="docs/images/list-light.png" width="49%" alt="The same file in the list view">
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
code --install-extension cin-0.3.0.vsix
```

## Using it

Click the graph icon at the top right of the editor, or run **cin: Open Graph** from the Command Palette. The graph opens beside your code and follows you from file to file until you close it.

Boxes start out showing only their first line of code. **Explain** on a box asks the agent about that one. **Explain all** (also **cin: Explain This File** in the Command Palette) asks about every box that isn't explained yet, and turns into **Stop** while it runs.

| In the graph | What happens |
| --- | --- |
| Drag, scroll, or arrow keys | Move around. |
| Pinch, <kbd>Ctrl/Cmd</kbd> + scroll, or <kbd>+</kbd> <kbd>-</kbd> | Zoom. <kbd>0</kbd> fits everything. |
| Click a box | Explains it the first time. After that, opens or closes its flowchart. Decisions and loops fold the same way. |
| Click a line range, like `L49–52` | Shows those lines in the editor. Double-click to start editing there. |
| Click a function name inside a box | Goes to that function's box. |
| <kbd>/</kbd> or <kbd>Ctrl/Cmd</kbd> + <kbd>F</kbd> | Finds boxes by text. <kbd>Enter</kbd> goes to the next match. |

In the list, clicking a block shows its code and <kbd>Enter</kbd> jumps there to edit. <kbd>↑</kbd> <kbd>↓</kbd> move between blocks and <kbd>←</kbd> <kbd>→</kbd> fold them.

The other buttons at the top open or close every box, redraw the graph, explain again from scratch, and copy everything as Markdown.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `cin.agent` | `claude` | Which CLI writes the explanations: `claude` or `grok`. |
| `cin.claude.path` | `claude` | Path to the Claude CLI, if it isn't on your `PATH`. |
| `cin.claude.model` | `haiku` | Model passed with `--model`. Leave empty to use the CLI's default. |
| `cin.grok.path` | `grok` | Path to the Grok CLI. |
| `cin.grok.model` | | Model passed with `--model`. Leave empty to use the CLI's default. |
| `cin.grok.args` | `[]` | Extra arguments placed before `-p <prompt>`. |
| `cin.fontSize` | `16` | Text size in pixels, before zooming. It doesn't change the editor's font. Set it to `0` to match `editor.fontSize`. |

For example, to use Grok on a machine where it isn't on `PATH`:

```jsonc
// settings.json
"cin.agent": "grok",
"cin.grok.path": "/usr/local/bin/grok"
```

Haiku is the default because it's fast and cheap, and summaries this short don't gain much from a larger model.

## Caching

Each function is explained separately, and the result is cached under a hash of the exact prompt plus the agent and model that answered it.

- Explanations you already have appear as soon as you open the file.
- If you edit a function and save, only that function loses its explanation. Click it, or **Explain all**, to get a new one.
- Moving code around doesn't count as a change. Prompts number lines from the start of the function, so one that moved twenty lines down still matches.
- Files and classes are explained from the declarations inside them, so editing a function's body leaves them alone.
- Switching agent or model starts fresh, because both are part of the cache key.

A natural question is whether editing one function can leave another function's cached explanation stale. It can't. Each prompt contains only that function's own code, so asking again would send exactly the same thing.

The arrows don't involve the agent at all. cin finds them by asking VS Code's language support where each name is defined.

The cache lives in VS Code's extension storage. It survives restarts and keeps the most recently used 3,000 explanations across 500 files. **cin: Clear Saved Explanations** empties it.

## Privacy

Nothing is sent until you ask. When you click **Explain**, cin sends that box's code to the CLI you picked, and that CLI sends it to its provider. Opening files, moving around the graph and saving never do. That's the same thing that happens when you paste code into that tool yourself. Only use cin on code you're allowed to share with that provider.

The CLI runs from a temporary directory, not from your workspace, so it gets only the code in the prompt and can't read other files in your project. Apart from those CLI calls, nothing leaves your machine.

## Known limitations

- Boxes and arrows come from VS Code's language support, so they're only as good as the extension you have for that language. Where it can't look up definitions, cin matches names instead and may miss calls. Go, for example, needs the Go extension. Without one, the whole file is a single box.
- The graph covers one file. Calls into other files don't get arrows.
- The flowcharts are written by a model. The line ranges are there so you can check them.
- The graph updates when you save, not as you type.
- Grok support has had far less use than Claude. If your Grok build expects different flags, pass them through `cin.grok.args`, and please open an issue.

## Development

```bash
npm run watch   # rebuild on change, then F5 in VS Code
npm test        # lint, type-check the webview, run the tests
```

The extension code is in `src/`. `chunker.ts` splits a file into boxes, `links.ts` finds the arrows, `outline.ts` holds the prompts, `cache.ts` the cache and `panel.ts` ties them together. The agent adapters are in `src/agents/`. The webview is plain JavaScript and CSS in `media/`, with no framework and no build step. The graph's rows are ordered by [dagre](https://github.com/dagrejs/dagre) (MIT), bundled in `media/vendor/`.

Issues and pull requests are welcome.

## License

[MIT](LICENSE)
