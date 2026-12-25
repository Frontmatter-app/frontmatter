# Frontmatter

**Writing app built for developer writers.**

![Frontmatter write view](docs/assets/intro.png)

I write a lot as a developer — tutorials, docs, random notes — always in markdown, and most writing apps aren't built for that. Every one I tried was either bloated with features I didn't need or missing the basics I did.

So I built Frontmatter (the name has nothing to do with YAML frontmatter syntax, I just liked it).

If you're a developer who writes a lot, give it a try. It stays simple without getting in your way, and you can still customize it to fit how you work.

Free and open source under the [AGPL-3.0](LICENSE).

---

## Features

**Workflow** — the editor is split into three views:
- **Draft:** for outlining and dumping thoughts before you start writing. Basically a nicer notepad.
- **Write:** for writing the actual piece. It does nothing special on purpose to avoid distractions.
- **Revise:** for reading your work like someone else wrote it and making changes non-destructively.

**No AI** — maybe not a feature for everyone, but it is for me. I want to write first without AI drama, so there's no AI in this app (not now, not ever). There is an optional local model for grammar and prose improvement (I'm not counting that as AI since it only polishes what you already wrote).
- **Provenance:** tracks text you paste from outside the app, so if you do copy something from elsewhere you can still tell what's yours and what isn't.

**Sandbox for writing code** — Writing and explaining code is a core part of my tutorials, so I needed a way to write and display code snippets in a sandbox environment.

![Frontmatter code sandbox](docs/assets/code.png)

**Focus Mode** — dims everything else on screen so it's just you and the line you're writing.

![Frontmatter focus mode](docs/assets/focus.png)

**Annotate Images** — annotate images right inside the app, plus a whiteboard for sketching things out while you plan.

![Annotating an image inside Frontmatter](docs/assets/banana.png)

**Multi-language** — use Frontmatter in English, Spanish, French, German, Japanese, or Chinese (Simplified), switchable anytime from Settings → Appearance.

![Frontmatter in multiple languages](docs/assets/languages.png)

**Git** — open a folder, init a repo, commit, branch, and push to GitHub. Connect a GitHub account to clone repos and commit the open document through the API, with conflict reconciliation.

**Local-first** — a SQLite index per workspace, a file watcher that picks up external edits, full-text search, and version snapshots.

**Export** — export your work to markdown or HTML.

**Customizable** — themes, fonts, keybindings, color mode, and more.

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

You do **not** need a `.env` file or an account — everything runs locally with empty config. Copy [`.env.example`](.env.example) only if you want to point the GitHub device flow at your own OAuth app.

### Build a release

```bash
npm run tauri build
```

Run `npm run check` to verify types, lint, web tests, and Rust tests (including the IPC contract check).

---

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, testing, and architectural conventions. Report security issues via [SECURITY.md](SECURITY.md), not the public issue tracker.

## License

Frontmatter is licensed under the **GNU Affero General Public License v3.0 or later** — see [LICENSE](LICENSE).

You can use, modify, self-host, and redistribute it freely. If you run a modified version as a network service for others, you must share its source with those users. Third-party components are listed in [NOTICE](NOTICE).

For a commercial license that lifts the AGPL's source-sharing requirement, contact [me](mailto:spruceemmanuel@gmail.com).
