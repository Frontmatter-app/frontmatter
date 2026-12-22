# Frontmatter

**Writing app built for developer writers.**

[add the intro image here from my desktop]

I write a lot as a devloper, tutorials, documentions or just random notes and all the time in markdown, but i always found that most writing apps aren't built for developers. I tried a lot of other apps, they weren't specifically built for developer writers, either they were too bloated with features i didnt need or simply lacked the most basic ones i needed.

So i decided to build Frontmatter(name does not have anything to do with actual frontmatter syntax, i just liked the name).

So if you're a developer who writes a lot you should try frontmatter, it's simple enough for it to still be powerful and yet flexible enough for you to customize it to your needs.


Free and open source under the [AGPL-3.0](LICENSE).

---

## Features

**Work flow** — I split the editor into three views
- Draft: used for drafting and outlining your thoughts, basically just a fancy note pad but better, all my ideas go here before i begin writing anything at all.
- Write: used for writing and editing the actual content, after planning in draft mode, it does nothing special onpurpose to avoid distrations 
- Revise: used for editing and revising your content, the idea here is to read your content as if someone else wrote it and apply changes in a non-destructive way.

**No AI** — I know for most this is not a feature but to me it is, i want to write first without any AI drama, so there's no AI on this app(not now, not ever). although there's an option to download a local model for grammer and prose improvement (i'm not counting this as ai because it's not generating content, just improving your existing content).
- Provenance: I even added a feature to track all the content you pasted from external sources, just incase i copy content from external ai, so i see what is mine and whats not.

**Focus Mode** — I added a focus mode to help you focus on your writing, it hides all other UI elements and leaves you with just the editor.

[add the focus mode screenshot here]

**Anotate Images** — I added a feature to anotate images in app, you also get a whiteboard incase you want to get creative and draw things or plan out your content.

[add the banana image here]


**Git** — open a folder, initialise a repository, commit, branch, and push to
GitHub. Connect a GitHub account to clone a repository and to commit the open
document through the provider API, with conflict reconciliation.

**Local-first** — a SQLite index per workspace, a file watcher that reconciles
changes made outside the app, full-text search, and version snapshots.

**Export** — Export your work to markdown or html.

**Customizable** — Customize the app to your needs, you can change the Theme, Fonts, keybindings, Color mode and much more.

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
contact [me](mailto:[EMAIL_ADDRESS]).
