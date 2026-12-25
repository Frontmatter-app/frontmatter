# Changelog

## Unreleased

- Replaced the built-in Git, GitHub OAuth/API, and repository-permissions stack with an integrated workspace terminal powered by `portable-pty` and `@xterm/xterm`.
- Added a resizable, theme-aware terminal drawer rooted at the open workspace folder, toggled via ``Cmd/Ctrl+` ``, **View → Show Terminal**, or the title bar terminal button.
- Simplified document history to use local SQLite snapshots and kept automatic `.app/` `.gitignore` protection when a workspace lives inside a git repository.

## v1.2.0

- Centralized all UI labels into a typed `i18next` + `react-i18next` setup under `src/i18n/`.
- Added multi-language support for English, Spanish, French, German, Japanese, and Chinese (Simplified), selectable in **Settings → Appearance** and persisted across sessions.



## v1.1.1

- Added `@frontmattercode/react` (`0.2.0`) as a dependency so release builds bundle the sandbox widget out of the box.
- Disabled video autoplay and defaulted looping to `false` in `@frontmattercode/react`.
- Updated the virtual module import to use `FrontmatterCode`.

## v1.1.0

- Enabled the `local-llm` (`llama-cpp-2`) Cargo feature in release builds with `cmake` across macOS, Windows, and Linux.


## v1.0.0

- Initial commit - This is the initial commit of the Frontmatter project.
  - Local-first writing app with git integration and productivity features.
