# Frontmatter

**A local-first markdown writing app. Your documents are files in a git repository you control.**

Frontmatter is a desktop writing environment for people who write seriously in
markdown — documentation, books, blogs, knowledge bases. It has a real editor, a
draft → write → revise workflow, prose linting, and git-backed history.

What makes it different is where your writing lives. There is no proprietary
vault, no export-only copy, no database you cannot read. **Your documents are
plain markdown files in a folder on your machine**, and that folder can be a
git repository.

Free and open source under the [AGPL-3.0](LICENSE).

> **Status:** v1 is a local-first, git-native writing app. Real-time
> collaboration and static-site publishing are planned as later releases. See
> [Roadmap](#roadmap).

---

## Why

| | Frontmatter |
|---|---|
| **vs. Obsidian** | Sync is your own git repository rather than a paid proprietary service |
| **vs. Notion / Google Docs** | Plain markdown in a repo you own, with real version control — not an export button |
| **vs. HackMD / Outline** | They keep the source of truth on their servers. Here the files on disk are |
| **vs. VS Code** | That is a code tool. This has writing stages, prose linting, annotations, and suggestions |

---

## Features

**Editor** — CodeMirror 6 with inline live preview, KaTeX math, Mermaid
diagrams, syntax-highlighted code fences, callout blocks, and `@`-referenceable
blocks you can transclude across documents.

**Workflow** — three stages with different affordances. *Draft* for structure,
*Write* for prose, *Revise* for editing passes with annotations and tracked
suggestions.

**Prose linting** — readability scoring, offline grammar checking via
[Harper](https://github.com/automattic/harper), and inclusive-language checks.
No text leaves your machine.

**Git** — open a folder, initialise a repository, commit, branch, and push to
GitHub. Connect a GitHub account to clone a repository and to commit the open
document through the provider API, with conflict reconciliation.

**Local-first** — a SQLite index per workspace, a file watcher that reconciles
changes made outside the app, full-text search, and version snapshots.

---

## Getting started

### Requirements

- [Node.js](https://nodejs.org) 20+
- [Rust](https://rustup.rs) stable
- Platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/)
- `git` on your `PATH` (Frontmatter drives the system `git` binary)

### Run it

```bash
git clone https://github.com/frontmatter-app/frontmatter.git
cd frontmatter

npm install
npm run tauri dev
```

You do **not** need a `.env` file or an account. The app runs fully local with
empty config. Copy [`.env.example`](.env.example) only if you want to point the
GitHub device flow at your own OAuth app.

### Build a release

```bash
npm run tauri build
```

`npm run check` is the verification command: typecheck, lint, web tests, and
Rust tests. A failing test or a stale IPC contract fails that command.

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│  Desktop app (Tauri 2)                          │
│                                                 │
│  React 19 + CodeMirror 6      ←→   Rust core    │
│  Yjs documents                     SQLite index │
│                                    File watcher │
│                                    git          │
└─────────────────────────────────────────────────┘
```

| Path | What lives there |
|---|---|
| `src/editor/` | CodeMirror setup and extensions |
| `src/workflow/` | Draft / Write / Revise stage views |
| `src/yjs/` | Documents, annotations, suggestions, anchors |
| `src/review/` | Readability, grammar, inclusive-language linting |
| `src/data/` | Ports-and-adapters data boundary |
| `src/features/` | Feature registry — the only wiring point for optional features |
| `src/ipc/` | Generated Rust↔TypeScript command contract |
| `src/forge/` | GitHub adapter, device flow, document commit |
| `src-tauri/src/` | Rust core: SQLite, watcher, indexer, git, grammar, export |

Two conventions are load-bearing and enforced by tests:

**Ports and adapters.** Every data port in [`src/data/ports.ts`](src/data/ports.ts)
has at least two implementations — a real one and an in-memory fake — so UI
components render without a network. Components never import a backend SDK
directly.

**The feature registry.** Nothing outside `src/features/` may import a feature
module by path. A feature can be deleted by removing its directory and its line
from the manifest, and the app still boots. Each feature carries a `selfTest()`
that the build gate runs.

The IPC contract in `src/ipc/generated.ts` is generated from the Rust commands.
Never edit it by hand; run `npm run ipc:gen` after changing a command.

---

## Roadmap

v1 is the local writing app.

- [x] Local workspaces, SQLite index, full-text search, snapshots
- [x] Editor, workflow stages, prose linting
- [x] Git: init, commit, branch, push, pull, GitHub device flow
- [x] Commit the open document to its repository, with conflict reconciliation
- [ ] Signed builds, notarization, and an in-app updater
- [ ] Real-time collaboration
- [ ] Static-site publishing

---

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the
development setup, testing requirements, and the architectural conventions
above. Security issues go to [SECURITY.md](SECURITY.md), not the public issue
tracker.

## License

Frontmatter is licensed under the **GNU Affero General Public License v3.0 or
later** — see [LICENSE](LICENSE).

The AGPL means you may use, modify, self-host, and redistribute Frontmatter
freely. If you run a modified version as a network service for others, you must
offer those users its source. Third-party components ship under their own
licenses, listed in [NOTICE](NOTICE).

For a commercial license that lifts the AGPL's source-sharing requirement,
contact [licensing@frontmatter.app](mailto:licensing@frontmatter.app).
