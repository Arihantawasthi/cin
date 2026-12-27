# Change Log

All notable changes to the "cin" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.3.0] - 2026-12-27

### Changed

- Nothing is sent to the agent until you ask. Opening a file only draws its boxes and arrows. Click a box to explain it, or use **Explain all**. Saving an edit no longer calls the agent either.
- The panel no longer opens by itself. Use the new icon at the top right of the editor, or **cin: Open Graph**. Once closed, it stays closed.
- "Open Semantic View" is now "Open Graph", and "Clear Outline Cache" is now "Clear Saved Explanations".

### Added

- **cin: Explain This File**, and a **Stop** button while explanations are running.
- Go methods are grouped under their type.
- MIT license.

### Fixed

- Calls on lines starting with a pointer, like `*into = Append(…)`, were missed.
- Interface methods without a body no longer get a box.
- A `break` out of a loop is drawn as leaving it.

## [0.2.0] - 2026-12-27

### Added

- Graph view, now the default: the file's classes and functions as a canvas you can drag and zoom, with arrows for calls and dashed arrows for callbacks.
- Boxes open in place into flowcharts with decisions, loops and early exits.
- Hovering a function highlights its arrows and the exact boxes that make each call.
- Each explanation now says how, not only what, in one short sentence.
- Small variables and types are chips that show which functions use them.

### Changed

- Classes and very long wrapper functions are split into the functions inside them, so an edit re-runs less.
- The previous outline is still there as the list view. cin remembers which one you used last.
- Explanations cached by 0.1.0 are not reused, so each file is explained again the first time you open it.

### Fixed

- With reduced motion turned on, elements no longer animate for a split second.

## [0.1.0] - 2026-12-27

First release.

- Semantic outline of the active file in a webview beside the editor: each top-level symbol gets a plain-language summary and nested logical blocks.
- Pluggable agents selected with `cin.agent`: Claude CLI (`claude -p`) or Grok CLI (`grok -p`).
- Persistent cache: unchanged files render without calling the agent; edited files re-run only the chunks that changed.
- Theme-aware UI: filter, fold, copy as Markdown, editor cursor tracking, hover highlighting, and keyboard navigation.
- `cin.fontSize` setting for the view's text size, independent of the editor.
- Commands: `cin: Open Semantic View`, `cin: Clear Outline Cache`.