# Changelog

## v1.1.1

- Added `@frontmattercode/react` (`0.2.0`) as a dependency so release builds bundle the sandbox widget out of the box.
- Disabled video autoplay and defaulted looping to `false` in `@frontmattercode/react`.
- Updated the virtual module import to use `FrontmatterCode`.

## v1.1.0

- Enabled the `local-llm` (`llama-cpp-2`) Cargo feature in release builds with `cmake` across macOS, Windows, and Linux.
- Simplified **Settings** from 8 tabs to 6 with no duplicate toggles (`General` merged into `Editor`, `Colours` merged into `Appearance`).
- Added **Advanced** settings to toggle optional editor and workspace features on or off.
- Unified select controls across Settings using `DsSelect`.
- Simplified **Activity Monitor** layout and stats cards.
- Fixed missing utility spacing classes in Settings and Activity Monitor.
- Extracted `activity-monitor`, `keyboard-shortcuts`, `repo-picker`, and `git-sync` into standalone shell features.
- Updated `PromptDialog` with native styling for macOS, Windows, and Linux and removed the duplicated description.

## v1.0.0

- Initial commit - This is the initial commit of the Frontmatter project.
  - Local-first writing app with git integration and productivity features.
