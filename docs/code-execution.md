# Code execution

Code blocks run in place. What you get back — plain text, a plot, a table —
depends on which of the two engines ran the block.

## Trust comes first

Running a block executes code on your machine, as you, with your files and your
network. In a shared document anyone with write access can add one, so a
workspace has to be trusted before anything runs.

The first time you press Run, Frontmatter asks. The answer is recorded per
workspace path, in the application's data directory — deliberately not inside
the workspace, so a repository cannot mark itself trusted. Settings → Code
Blocks shows the current workspace's state and can revoke it.

## Setting up a runtime

Settings → Code Blocks → **Detect installed** scans your `PATH` for every
language Frontmatter knows and configures what it finds. You can also add one by
hand with a language and the path to its executable.

Where several runtimes are configured for a language, the one marked **Default**
is used.

## The two engines

| | Script engine | Kernel engine |
|---|---|---|
| Used when | the default | the block declares `session=` and a Jupyter kernel is installed for the language |
| State between blocks | none | kept for the life of the session |
| Output | text | text, images, HTML, Markdown, JSON |
| Needs | the language's runtime | a Jupyter kernel |

A machine with no kernels installed behaves exactly as it did before: everything
runs on the script engine.

### Languages

The script engine runs about thirty languages out of the box — Python,
JavaScript, TypeScript, Deno, Ruby, Go, Rust, C, C++, Java, Swift, Kotlin,
Scala, PHP, Perl, Lua, R, Julia, Elixir, Haskell, Dart, Zig, Nim, Crystal, D,
OCaml, Racket, Groovy, AWK, and the shells.

Each is invoked the way that language expects: `python FILE`, `go run FILE`,
`rustc FILE -o BIN` followed by the binary. The list is the single source of
truth for both Rust and the editor, so a language the picker offers is one that
can actually run.

The kernel engine adds whatever kernels are installed, which is most of the rest
of the Jupyter ecosystem.

## Sessions

Blocks sharing a `session=` name share one kernel, so values persist:

````markdown
```python ref="load" session="analysis"
import pandas as pd
df = pd.read_csv("data.csv")
```

```python ref="describe" session="analysis"
df.describe()      # df is still here
```
````

The session ends when the workspace closes, or from Settings.

## Chaining

`chain=` is the older mechanism, and still the only one available to the script
engine. It prepends the source of every block a block continues from and
re-runs the lot:

````markdown
```javascript ref="setup" id="setup"
const total = 2 + 2;
```

```javascript ref="report" chain=setup
console.log(total);
```
````

Prefer `session=` where a kernel exists: chaining re-executes its ancestors
every time, so any side effects they have happen again.

## Output

While a block runs, whatever it prints appears under its status bar as it is
produced — a loop that reports progress shows that progress, and a slow run is
distinguishable from a stuck one. Both engines stream: the script engine reads
the process's pipes as they fill, and the kernel engine forwards each message
the kernel publishes.

Streaming output is **not** written to the document. The document is written
once, when the run finishes, between `<!-- exec: id -->` and `<!-- /exec -->`.
That keeps a shared room from being flooded with updates, and keeps partial
output out of everyone else's copy of the file.

Text arrives in a fence; images are saved into the document's image folder as
ordinary files and linked, so they are committed and cleaned up like any other
asset. HTML from a kernel is sanitised before it reaches the document.

Output is capped at 1 MiB, and a run is stopped after 30 seconds. A stopped run
takes its whole process group with it, so nothing it spawned is left behind.

Scratch files live in the system temporary directory and are deleted when the
run ends — nothing is written into your repository.

## When something does not run

| Message | Meaning |
| --- | --- |
| Run code from this workspace? | The workspace is not trusted yet. |
| Unknown Language | The fence declares no language, or one with no runner. |
| Runtime Not Configured | No runtime for that language. Try **Detect installed**. |
| Execution timed out | The block exceeded its time limit and was stopped. |

See also [references.md](references.md) for how blocks are referenced and kept in
sync.
