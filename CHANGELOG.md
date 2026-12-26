# Change Log

All notable changes to the "cin" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

## [0.1.0] - 2026-12-27

First release.

- Semantic outline of the active file in a webview beside the editor: each top-level symbol gets a plain-language summary and nested logical blocks.
- Pluggable agents selected with `cin.agent`: Claude CLI (`claude -p`) or Grok CLI (`grok -p`).
- Persistent cache: unchanged files render without calling the agent; edited files re-run only the chunks that changed.
- Theme-aware UI: filter, fold, copy as Markdown, editor cursor tracking, hover highlighting, and keyboard navigation.
- `cin.fontSize` setting for the view's text size, independent of the editor.
- Commands: `cin: Open Semantic View`, `cin: Clear Outline Cache`.