# How cin works

This page is for anyone curious about the internals or planning to change them.

## From file to graph

1. **Boxes.** cin asks VS Code for the functions and classes in the file. Classes, and very long functions that mostly wrap other functions, are split into the functions inside them. Small variables and types become chips. (`src/chunker.ts`)
2. **Arrows.** For every mention of a function's name, cin asks VS Code where that name is defined, the same way "Go to Definition" does. This keeps two functions with the same name apart and gives the exact line of each call. If the language can't answer, cin matches names instead and may miss some calls. (`src/links.ts`)
3. **Layout.** [dagre](https://github.com/dagrejs/dagre) decides the rows and their order. cin then does its own horizontal spacing, which keeps big files compact. (`media/graph.js`)

None of this involves an AI.

## From box to explanation

When you click a box, cin sends its code to the CLI you chose and gets back a summary, a sentence on how it works, and a flowchart. The reply is checked before it's drawn. Line numbers are kept inside the function, and shapes that can't be drawn are repaired. (`src/outline.ts`)

A file or class is explained from the declarations inside it, not its full code. That way, editing one method doesn't mean explaining the whole class again.

The CLI runs in a temporary folder, not in your project, so it isn't pointed at the rest of your code.

## What gets saved

Each explanation is stored under a fingerprint of the exact text that was sent, plus the tool and model that answered. (`src/cache.ts`)

- **Moving code keeps its explanation.** Line numbers are counted from the start of the function, so its position in the file doesn't matter.
- **Editing code drops its explanation.** Different text means a different fingerprint.
- **Editing one function can't make another's explanation wrong.** Each request contains only that function's own code, so asking again would send exactly the same thing.
- **Changing the tool or model starts fresh.**

cin keeps the 3,000 most recently used explanations. **cin: Clear Saved Explanations** deletes them all.

## Where things are

| Path | What's there |
| --- | --- |
| `src/extension.ts` | Commands and editor events |
| `src/panel.ts` | The panel, and the queue of boxes being explained |
| `src/chunker.ts`, `src/links.ts` | Finding boxes and arrows |
| `src/outline.ts`, `src/summarizer.ts` | Prompts, and checking the replies |
| `src/agents/` | One small adapter per CLI |
| `src/cache.ts` | Saved graphs and explanations |
| `media/` | The graph and list, in plain JavaScript and CSS with no build step |

To support another CLI, add an adapter in `src/agents/` that takes a prompt and returns the reply as text. Then add it to `src/agents/index.ts` and to the `cin.agent` setting.

## Commands for development

```bash
npm run watch   # rebuild as you edit
npm test        # lint, type-check, and run the tests in a real VS Code
```
