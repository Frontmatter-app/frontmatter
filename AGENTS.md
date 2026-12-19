# Agent notes for Frontmatter

This is a local-first markdown writing app. Documents are files in a folder,
optionally a git repository. There is no collaboration server in this tree.

## Load-bearing conventions

**Ports and adapters.** Every port in `src/data/ports.ts` has a real adapter
and an in-memory fake. UI components depend on the port types. Do not import a
backend SDK from a component.

**The feature registry.** Nothing outside `src/features/` may import a feature
module by path. Wire optional features through `src/features/registry.ts`.

**IPC is generated.** `src/ipc/generated.ts` is produced from the
`#[tauri::command]` functions in `src-tauri/`. Never edit it by hand. After
changing a command:

```bash
npm run ipc:gen
```

## Verification

```bash
npm run check
```

That runs ESLint, `tsc --noEmit`, the web tests, and the Rust tests.

## What this app is not

Do not restore collaboration, billing, Firebase, the Python server, Zola
publishing, or code execution unless the task explicitly asks for that work.
