# End-to-end test: references

Open this file in Frontmatter and work down. Every check says what to do and what
should happen.

This test validates transclusion references across the workspace: inserting copies of
tables, diagrams, math formulas, and images, and verifying live synchronization,
stale change detection, and scoping.

---

## 1. The Reference Picker

### 1.1 Triggering the picker

**Do:** type `@` on a blank line below, then type `sales`.

**Expect:**
- The kami-styled reference picker opens at the caret with an eyebrow header and count badge.
- Search results show the block type icon (e.g. table grid icon), reference name (`sales-summary`), type badge (`Table`), and source file.
- Code blocks and execution outputs do **not** appear; only referenceable content blocks are listed.

**Keys:**
- `↑` / `↓` navigate through items.
- `Tab` / `Shift+Tab` cycle the scope pill between **This file**, **Folder**, and **Workspace**.
- `Enter` inserts a transclusion block into the document.
- `Esc` closes the picker.

**Then:** press `Enter` on **sales-summary**. A synced copy of the table is inserted below:

@

---

## 2. Referenceable Content Types

Each of the following content blocks is declared with a `ref="..."` attribute and can be referenced via `@`.

### 2.1 Tables

```markdown
| Quarter | Target | Revenue | Growth |
| :--- | :--- | :--- | :--- |
| Q1 2026 | $100k | $112k | +12% |
| Q2 2026 | $120k | $135k | +12.5% |
| Q3 2026 | $140k | $158k | +12.8% |
{ref="sales-summary"}
```

| Quarter | Target | Revenue | Growth |
| :--- | :--- | :--- | :--- |
| Q1 2026 | $100k | $112k | +12% |
| Q2 2026 | $120k | $135k | +12.5% |
| Q3 2026 | $140k | $158k | +12.8% |
{ref="sales-summary"}

### 2.2 Diagrams (Mermaid)

```mermaid
graph LR
  A[Client Editor] -->|Transclude| B(Workspace Index)
  B --> C[(SQLite Store)]
  C -->|Resolve| A
```
{ref="arch-flow"}

### 2.3 Math formulas

$$
f(x) = \frac{1}{\sigma \sqrt{2\pi}} \exp\left( -\frac{1}{2}\left(\frac{x-\mu}{\sigma}\right)^{\!2}\,\right)
$$
{ref="gaussian-dist"}

### 2.4 Images

![Architecture Diagram](https://raw.githubusercontent.com/yjs/yjs/master/assets/yjs-logo.png)
{ref="yjs-logo"}

---

## 3. Two references in one document — the Sync test

Below are two transclusion references.

<!-- ref: sales-summary -->
| Quarter | Target | Revenue | Growth |
| :--- | :--- | :--- | :--- |
| Q1 2026 | $100k | $112k | +12% |
| Q2 2026 | $120k | $135k | +12.5% |
| Q3 2026 | $140k | $158k | +12.8% |
<!-- /ref -->

<!-- ref: arch-flow -->
```mermaid
graph LR
  A[Client Editor] -->|Old Version| B(Local Copy)
```
<!-- /ref -->

**Do:**
1. Look at the status bar above the second block (`arch-flow`). It should show **Reference modified** because the local copy differs from the source block in 2.2.
2. Press **Sync** on the second block.

**Expect:**
- The second block updates in place with the latest diagram from 2.2.
- The status bar turns green and reads **Reference: arch-flow (Synced)**.
- The first block (`sales-summary`) remains completely untouched.
- The synced copy does not contain duplicate `ref=` attributes.

---

## 4. Stale and Modified References

**Do:**
1. Edit one of the numbers in the source table in section 2.1 above (e.g., change `$158k` to `$175k`).
2. Observe the status bar on the transcluded copy in section 3.

**Expect:**
- The status bar changes to **Reference modified** with a warm warning indicator.
- Pressing **Sync** updates the table copy to `$175k` and turns the bar green (**Synced**).

---

## 5. Broken and Orphaned References

### 5.1 A reference whose source does not exist

**Expect:** the status bar below reads **Source block not found in workspace**.
It appears once workspace lookup completes and stays cleanly formatted in danger styling.

<!-- ref: non-existent-source-block -->
| Column A | Column B |
| :--- | :--- |
| 1 | 2 |
<!-- /ref -->

### 5.2 A malformed reference (unclosed marker)

**Expect:** the bar below reads **Missing closing `<!-- /ref -->` marker**.
It is flagged immediately by the scanner without waiting for workspace lookup.

<!-- ref: sales-summary -->
| Column A | Column B |
| :--- | :--- |
| 1 | 2 |

---

## 6. Identity Survives Editing

**Do:**
1. Insert several blank lines or paragraphs *above* the source table in section 2.1.
2. Reload or check the reference in section 3.

**Expect:**
- The reference still resolves to `sales-summary` without breaking.
- Reference identity is permanently bound to the author-assigned `ref="sales-summary"` attribute, rather than line numbers or volatile UUIDs.

---

## 7. Clean Transclusion Copies

**Expect:**
- When a reference is synced or inserted, the transcluded copy inside `<!-- ref: ... -->` does not declare a new `ref=` attribute.
- This prevents the workspace indexer from indexing the copy as a duplicate source target, keeping picker results unique and uncluttered.
