<h1 align="center">cin</h1>

<p align="center">
  <b>Turn the file you're reading into a map you can explore.</b><br>
  A VS Code extension that draws your functions as a graph and explains them in plain language.
</p>

<p align="center">
  <a href="https://github.com/Arihantawasthi/cin/tags"><img src="https://img.shields.io/github/v/tag/Arihantawasthi/cin?label=version" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Arihantawasthi/cin" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.150%2B-007ACC" alt="VS Code 1.150 or newer">
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#features">Features</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#faq">FAQ</a>
</p>

![A file drawn as a graph. One function is open, showing its flowchart, and its calls to two other functions are highlighted.](docs/images/graph.png)

You open a file you've never seen. It's 600 lines long. You scroll down, find the function you need, see that it calls three others, scroll to those, and by the time you're back you've forgotten where you started.

cin gives you the map first. Every function is a box, and the arrows show who calls whom. When a box looks interesting, click it. You get a sentence on what it does, a sentence on how, and a flowchart of the steps inside.

It's handy when you join a project, review a pull request, come back to your own code after six months, or want to check what an AI just wrote for you.

## Installation

You'll need [VS Code](https://code.visualstudio.com) 1.150 or newer, [Node.js](https://nodejs.org), and one of these command line tools, installed and signed in:

- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (the default)
- Grok CLI

cin isn't on the Marketplace yet, so build it yourself. It takes about a minute:

```bash
git clone https://github.com/Arihantawasthi/cin.git
cd cin
npm install
npx @vscode/vsce package -o cin.vsix
code --install-extension cin.vsix
```

Then reload VS Code. To update later, run `git pull` and repeat the last three commands, adding `--force` to the last one.

## Getting started

1. Open any source file.
2. Click the graph icon at the top right of the editor, or run **cin: Open Graph** from the Command Palette.
3. Click a box to have it explained. **Explain all** does the whole file.

The graph follows you from file to file until you close it.

## Features

### See the shape of a file before reading it

Drawing the graph costs nothing and uses no AI. Solid arrows are calls. Dashed arrows are functions passed along as callbacks. Methods sit under their class, and small variables and types become chips. Hover a chip to see which functions use it.

![The same file before anything is explained. Each box shows its first line of code and an Explain button.](docs/images/unexplained.png)

### Open a function and follow its logic

An explained box opens in place into a flowchart, with its decisions, loops and early exits. Keep as many open as you like. Every step has a line range, and clicking it takes you to the code.

### Find out exactly where a call happens

Hover a function and its arrows light up, along with the steps inside it that make each call. Hover the function on the other end to see who calls it, and from where. That's what the blue boxes are in the first screenshot.

### Prefer a list? There's a list

The same explanations, top to bottom. It suits a narrow panel. Both views use your VS Code theme, light or dark.

<p>
  <img src="docs/images/graph-light.png" width="49%" alt="The graph in a light theme">
  <img src="docs/images/list-light.png" width="49%" alt="The list view of the same file">
</p>

### Pay for an explanation once

Explanations are saved on your machine and survive restarts. If you edit one function, only that one needs explaining again.

## Controls

| Do this | To |
| --- | --- |
| Drag, scroll or use the arrow keys | Move around |
| Pinch, <kbd>Ctrl/Cmd</kbd> + scroll, or <kbd>+</kbd> / <kbd>-</kbd> | Zoom |
| Press <kbd>0</kbd> | Fit the whole file on screen |
| Click a box | Explain it, then open or close it |
| Click a line range, like `L49–52` | See that code. Double-click to edit it |
| Click a function name inside a box | Jump to that function |
| Press <kbd>/</kbd> | Search, with <kbd>Enter</kbd> for the next match |

The buttons at the top open or close every box, redraw the graph, explain everything again, copy it all as Markdown, and switch between graph and list.

## Settings

Everything works out of the box with Claude Code. If you want to change something, search for "cin" in VS Code's settings.

| Setting | Default | What it does |
| --- | --- | --- |
| `cin.agent` | `claude` | Which tool writes the explanations: `claude` or `grok` |
| `cin.claude.path` | `claude` | Where to find Claude Code |
| `cin.claude.model` | `haiku` | Which Claude model to use |
| `cin.grok.path` | `grok` | Where to find the Grok CLI |
| `cin.grok.model` | | Which Grok model to use |
| `cin.grok.args` | `[]` | Extra arguments for the Grok CLI |
| `cin.fontSize` | `16` | Text size in the graph and list. `0` matches your editor |

> [!TIP]
> If cin says `"claude" not found`, VS Code can't see it on your `PATH`. Run `which claude` in a terminal and put the result in `cin.claude.path`.

## FAQ

**Does it send my code anywhere?**
Only when you ask for an explanation. Then that function's code goes to the tool you picked, just as if you had pasted it in yourself. For a file or class box, only the declarations inside it are sent. Opening files, exploring the graph and saving send nothing.

**What does it cost?**
cin is free. Explanations count towards your Claude or Grok usage, at one short request per box.

**Which languages does it work with?**
Any language VS Code can list functions for. It has been tried on TypeScript, JavaScript, Python and Go. Most languages need their VS Code extension installed.

**Why is my whole file one big box?**
VS Code didn't report any functions in it. Either there aren't any, or the extension for that language is missing.

**Can I trust the explanations?**
Mostly, but check anything important. The arrows come from VS Code's own understanding of your code. The words and flowcharts are written by an AI, which can get things wrong. That's why every step links to its lines.

**Can a saved explanation go out of date?**
Not without you noticing. Change a function and its explanation is dropped. [How it works](docs/how-it-works.md) has the details.

## What it can't do yet

- Follow calls into other files. Each graph covers one file.
- Update while you type. It redraws when you save.
- Promise much about Grok. It has had far less testing than Claude, so please [open an issue](https://github.com/Arihantawasthi/cin/issues) if something breaks.

## Contributing

Bug reports, ideas and pull requests are all welcome. If a graph looks wrong, a small file that reproduces it helps a lot.

To work on cin, open the folder in VS Code and press <kbd>F5</kbd>. A second window opens with your version running. Run `npm test` before sending a pull request.

[How it works](docs/how-it-works.md) explains what each part of the code does.

## License

[MIT](LICENSE). The graph layout uses [dagre](https://github.com/dagrejs/dagre), also MIT.

<sub>The screenshots show a small sample file. The explanations in them are real, unedited output from Claude Haiku.</sub>
