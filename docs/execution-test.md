# End-to-end test: references and code execution

Open this file in Frontmatter and work down. Every check says what to do and what
should happen. Blocks marked **optional** need a toolchain you may not have.

Run **Settings → Code Blocks → Detect installed** first, and note which languages
it finds — skip the checks for anything it did not.

---

## 0. Trust

**Do:** press **Run** on the first executable block below (check 2.1).

**Expect:** a dialog asking whether to run code from this workspace. Decline —
nothing runs. Press Run again and accept. It runs, and no further prompts appear
for this workspace.

**Also check:** Settings → Code Blocks shows *This workspace is trusted*, and
**Revoke trust** brings the prompt back.

---

## 1. References

### 1.1 The picker

**Do:** type `@` on a blank line, then `hello`.

**Expect:** one row per block — `hello-source`, `greet-source` and so on, named
by the `ref=` you wrote rather than a generated name like *Code Block afc9ce19*.
Each row is a single line with its language and file dimmed on the right. Only
blocks carrying `ref="…"` appear; that is what makes them referenceable.

**Typing filters.** `@hello` narrows to `hello-source`. An exact ref sorts above
one that merely starts with what you typed, which sorts above a partial match.
Searching used to match the block's *name*, which for an unnamed block is a
content hash — so typing what you could see returned nothing.

**Keys**, shown in the footer: `↵` inserts a reference, `⌘↵` runs a code block
and inserts its output, `↑`/`↓` move, `⇥` cycles the scope (*Workspace* by
default, then *This file*, then *Parent folder*), `Esc` closes. Running is a
modifier rather than a second row per block, which used to double the length of
the list.

**Also check:** each scope returns results. Switching scope re-runs the search
rather than filtering what is already on screen, so *This file* must list the
blocks in this document rather than coming back empty.

**Then:** press `Enter` on **hello-source**. A synced copy is inserted.

Here is the block it will find:

```bash ref="hello-source"
echo "hello from the referenced block"
```

### 1.2 Two references in one document — the Sync regression

Below are two hand-written references. Neither has a recorded hash yet, so both
report **Reference modified**.

**Do:** press **Sync** on the *second* one first.

**Expect:** the second block updates and turns green; the first is untouched.
This is the case that used to fail silently — the end marker was matched from the
start of the document, so anything but the first reference did nothing at all.

<!-- ref: hello-source -->
```bash
echo "this copy is deliberately stale"
```
<!-- /ref -->

<!-- ref: greet-source -->
```python
# also deliberately stale
print("old text")
```
<!-- /ref -->

The second one refers to this:

```python ref="greet-source"
print("hello from python")
```

### 1.3 A reference whose source is gone

**Expect:** the bar below reads **Source block not found in workspace**. It
appears shortly after the file opens, once the lookup comes back empty — it does
not flash "not found" while still loading.

<!-- ref: this-ref-does-not-exist -->
```text
nothing declares this ref
```
<!-- /ref -->

### 1.4 A malformed reference

**Expect:** the bar below reads **Missing closing `<!-- /ref -->` marker**, and
says so immediately — no lookup is needed to know the markup is broken.

<!-- ref: hello-source -->
```text
this block is never closed
```

### 1.5 Identity survives editing

**Do:** add a blank line *above* the `hello-source` block in 1.1, then reload.

**Expect:** the references in 1.2 still resolve. Identity comes from `ref=`, not
from the block's line number.

---

## 2. Languages

Each of these is a separate engine path. Press **Run** on each.

### 2.1 Interpreted — `python FILE`

```python ref="run-python"
print("python works")
```

### 2.2 Interpreted — a shell

```bash ref="run-bash"
echo "bash works"; echo "exit code follows"; true
```

### 2.3 Compiled — `cc FILE -o BIN`, then the binary

```c ref="run-c"
#include <stdio.h>
int main(void) { printf("c works\n"); return 0; }
```

### 2.4 A run subcommand — `go run FILE` **(optional: needs Go)**

This is the case that never worked: Go used to be invoked as `go /tmp/file.go`.

```go ref="run-go"
package main

import "fmt"

func main() { fmt.Println("go works") }
```

### 2.5 Others **(optional)**

```javascript ref="run-node"
console.log("node works");
```

```ruby ref="run-ruby"
puts "ruby works"
```

### 2.6 A compile error reports the compiler, not a dialog

**Expect:** the block fails and the compiler's diagnostics appear in the output,
in the document — not in a modal.

```c ref="run-c-broken"
int main(void) { this is not valid c }
```

---

## 3. Streaming

### 3.1 Output appears while the block is still running

**Do:** press **Run** and watch the area under the status bar.

**Expect:** `step 1` … `step 5` appear one per second as they happen, not all at
once at the end. When the run finishes the live area disappears and the whole
output is written into the document.

```bash ref="stream-progress"
for i in 1 2 3 4 5; do
  echo "step $i"
  sleep 1
done
echo "done"
```

### 3.2 Streaming is not written to the document

**Expect:** while 3.1 is running, the document text does not change. Only when it
finishes does the `exec` block appear. In a shared room, collaborators see
nothing until then.

### 3.3 stderr is streamed too, and kept separate

**Expect:** both lines appear live; in the final output stdout comes first and
stderr after.

```bash ref="stream-both"
echo "to stdout"; sleep 1; >&2 echo "to stderr"
```

### 3.4 A re-run does not append to the last one

**Do:** run 3.1 twice.

**Expect:** the live area starts empty the second time rather than continuing
from `done`.

---

## 4. Chaining

`chain=` prepends the source of the block it points at and re-runs both.

### 4.1 The comment-separator bug

The separator used to be written as `# --- continuation of … ---` in every
language, which is a syntax error anywhere `#` is not a comment.

**Do:** run the second block.

**Expect:** it prints `4`. Before the fix this failed with a JavaScript syntax
error on the separator line.

```javascript ref="chain-setup" id="chain-setup"
const total = 2 + 2;
```

```javascript ref="chain-user" chain=chain-setup
console.log(total);
```

### 4.2 Chaining in a `#` language still works

```python ref="py-setup" id="py-setup"
value = 21
```

```python ref="py-user" chain=py-setup
print(value * 2)
```

---

## 5. Sessions **(optional: needs a Jupyter kernel)**

Install one with `pip install ipykernel` if you want to test this. Without a
kernel these two blocks fall back to the script engine and the second one fails
with `NameError` — which is itself the correct fallback behaviour.

### 5.1 State persists between blocks

**Do:** run 5.1, then 5.2.

**Expect with a kernel:** 5.2 prints `43` without re-running 5.1. No source is
copied and no side effect is repeated — this is what `session=` always meant and
never did.

```python ref="session-set" session="demo"
answer = 42
print("stored")
```

```python ref="session-get" session="demo"
print(answer + 1)
```

### 5.2 Sessions are per workspace

**Expect:** Settings → Code Blocks lists the live session. Closing the workspace
shuts the kernel down — check with `ps aux | grep ipykernel` that nothing
survives.

---

## 6. Rich output **(optional: needs a Jupyter kernel)**

### 6.1 An image becomes a real file

**Do:** run this with `matplotlib` installed.

**Expect:** the plot appears in the document as a Markdown image, and the file
lands in the document's image folder — not as a base64 data URI. `git status`
should show a new asset.

```python ref="rich-plot" session="demo"
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.plot([1, 4, 9, 16])
plt.title("squares")
plt.show()
```

### 6.2 HTML is sanitised at the boundary

**Expect:** the bold text survives; the `<script>` and the `onclick` do not.

```python ref="rich-html" session="demo"
from IPython.display import HTML
HTML("<b>safe</b><script>alert(1)</script><p onclick='steal()'>also safe</p>")
```

### 6.3 JSON comes back in its own fence

```python ref="rich-json" session="demo"
import json
print(json.dumps({"ok": True, "items": [1, 2, 3]}))
```

---

## 7. Limits and safety

### 7.1 A timed-out run leaves nothing behind

**Do:** run this. It takes 30 seconds to hit the default timeout.

**Expect:** the output says it timed out. Then check nothing survived:

```
ps aux | grep -c "[s]leep 300"
```

That should print `0`. The whole process group is killed, so the `sleep` this
block spawns in the background dies with it — it used to be orphaned and run
forever.

```bash ref="limit-timeout"
sleep 300 &
sleep 300
```

### 7.2 Output is capped

**Expect:** the run completes and the output ends with a truncation notice rather
than growing until something falls over.

```bash ref="limit-output"
i=0
while [ $i -lt 40000 ]; do
  echo "line $i padding padding padding padding padding padding"
  i=$((i + 1))
done
```

### 7.3 Nothing is written into the repository

**Do:** run several blocks above, then `git status`.

**Expect:** no `.__exec_tmp*` files. Scratch files live in the system temp
directory and are removed when the run ends.

### 7.4 A stderr-heavy run does not hang

**Expect:** completes rather than deadlocking. Both pipes are drained
concurrently; reading only one lets the other's buffer fill and block the writer.

```bash ref="limit-stderr"
i=0
while [ $i -lt 2000 ]; do >&2 echo "noise $i"; i=$((i + 1)); done
echo "finished"
```

---

## 8. Failure messages

### 8.1 No language

**Expect:** *This block does not declare a language.* No guessing — this used to
be piped through whichever runtime was marked default.

```text ref="fail-no-language"
this is prose, not code
```

### 8.2 A language with no runtime configured

**Expect:** *No runtime is configured for "haskell"* — and Settings offers to
detect one. Remove the Haskell runtime first if you have one.

```haskell ref="fail-no-runtime"
main = putStrLn "haskell works"
```

### 8.3 A non-zero exit is reported, not swallowed

**Expect:** the failure message appears in the output, and the block is marked
failed.

```bash ref="fail-exit"
echo "before the failure"
exit 3
```

---

## 9. Settings

- **Detect installed** fills the runtime list from your `PATH`.
- **Remove** actually removes a runtime. This never worked before: the call sent
  `language` to a command expecting `runtimeId`, and the typed IPC layer had a
  hole that let it compile.
- **Set default** decides which runtime runs a language when several are
  configured. It was recorded and then ignored.

---

## Known wrinkle

Pressing **Sync** on a reference rewrites the copy with the source's fence
attributes, including its `ref=`. The copy is then indexed as another block
declaring the same reference id, and a later lookup resolves to whichever was
indexed most recently. It does not break these checks, but if you sync 1.2 and
then re-run the picker you may see the same name twice. Worth deciding on
separately — either the copy should be written without `ref=`, or reference ids
should be unique per workspace.
