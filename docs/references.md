# References

A reference inserts a copy of a block from elsewhere in the workspace, and keeps
telling you whether that copy still matches its source.

The feature is one entry in the editor manifest (`src/features/editorFeatures.ts`,
id `references`). Remove the line and the editor still builds — existing markers
then render as ordinary Markdown comments.

## Making a block referenceable

A block is referenceable once it carries a `ref` attribute (or `rid`). Blocks
without one are never offered by the picker, so this is the step that makes a block
visible to the rest of the workspace. Tables, math blocks, diagrams, and images take
the attribute in a trailing `{ref="…"}`.

```markdown
| Region | Q1 | Q2 |
|---|---|---|
| North | $120k | $145k |
{ref="sales-table"}
```

```markdown
```mermaid
graph TD;
  A-->B;
```
{ref="flow-diagram"}
```

Choose an id that reads like a name — `sales-table`, `q3_revenue`, `fig-margins`.
Letters, digits, `_`, `.` and `-` are allowed.

## Inserting a reference

Type `@` in Write mode, then the name of the block. Press `Enter` to insert a copy of the block's current content.

`↑`/`↓` move through results, `Tab` cycles the search scope (this file, parent
folder, whole workspace), `Enter` inserts, `Esc` dismisses.

Revise renders references but does not insert them; `@` is inert there.

## What lands in the document

````markdown
<!-- ref: sales-table -->
| Region | Q1 | Q2 |
|---|---|---|
| North | $120k | $145k |
<!-- /ref -->
````

The marker records the `ref` id, not an internal identifier, which is what lets
a reference survive its source being edited or moved. Documents written before
this carry a 32-character hex UUID in the marker instead; both forms resolve, so
old documents keep working and need no migration.

The content between the markers is a **copy**, not a live view. That is
deliberate — the document stays readable as plain Markdown, in git and outside
this editor.

## The status bar

Each reference is preceded by a bar naming its source:

| State | Meaning |
| --- | --- |
| Synced | The copy matches the source. |
| Reference modified | The source has moved on. Press **Sync** to pull it in. |
| Source block not found in workspace | Nothing in the workspace declares that `ref` any more — it was renamed, or the attribute was removed. |
| Missing closing marker | The `<!-- /ref -->` was deleted. Nothing can be replaced until it is restored. |

In a shared room the synced/changed verdict is agreed through the document
itself, so pressing Sync clears the warning for everyone, not just locally.

## Finding what uses a block

Every marker is indexed into `doc_references` as documents are indexed, so a
block's usages can be listed workspace-wide (`find_references`) and per document
(`get_references_for_document`).

## Limits worth knowing

- Search returns at most 50 matches, newest first. Narrow the scope or the query
  rather than scrolling.
- Two blocks may declare the same `ref`. The most recently indexed one wins;
  ids are not enforced unique.
