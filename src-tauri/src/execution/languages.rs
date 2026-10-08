//! The one table describing how to run each language.
//!
//! Four separate tables used to encode this between them: `COMPILED_LANGUAGES`,
//! `RUNNER_LANGUAGES`, an extension `match`, and a narrower normaliser in the
//! frontend. They disagreed. The runner list, for instance, produced exactly the
//! same command as the interpreted path, so `go` was invoked as `go /tmp/x.go`
//! rather than `go run /tmp/x.go` and could never have worked; and a language
//! the frontend accepted could still be unknown to Rust.
//!
//! Everything about a language now lives in one `LanguageSpec`, and the
//! frontend reads this table over IPC instead of keeping its own.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// A placeholder in a command line, resolved per run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arg {
    /// The source file that was written for this run.
    File,
    /// The binary a compile step produces.
    Binary,
    /// A literal argument, such as the `run` in `go run`.
    Lit(&'static str),
}

/// How a language gets from source text to a running process.
#[derive(Debug, Clone, Copy)]
pub enum RunKind {
    /// The runtime executes the file directly: `python FILE`.
    Interpret { args: &'static [Arg] },
    /// The runtime has its own run subcommand: `go run FILE`.
    Runner { args: &'static [Arg] },
    /// Compile to a binary, then execute the binary: `rustc FILE -o BIN`.
    Compile { compile: &'static [Arg] },
}

/// How to write a comment, needed when splicing a chain separator into source.
///
/// The separator used to be hardcoded as `#`, which is a syntax error in every
/// language that does not use it — so chaining broke JavaScript, C, Rust and Go.
#[derive(Debug, Clone, Copy)]
pub struct Comment {
    pub prefix: &'static str,
    /// Non-empty only for languages with no line-comment form, such as OCaml.
    pub suffix: &'static str,
}

impl Comment {
    const fn line(prefix: &'static str) -> Self {
        Comment { prefix, suffix: "" }
    }

    pub fn wrap(&self, text: &str) -> String {
        if self.suffix.is_empty() {
            format!("{} {}", self.prefix, text)
        } else {
            format!("{} {} {}", self.prefix, text, self.suffix)
        }
    }
}

pub struct LanguageSpec {
    /// Canonical name. What the rest of the system stores and compares.
    pub id: &'static str,
    /// Other names a fence may use for this language.
    pub aliases: &'static [&'static str],
    pub extension: &'static str,
    pub comment: Comment,
    pub run: RunKind,
    /// Kernelspec languages that satisfy this language, preferred first.
    pub kernel_hints: &'static [&'static str],
    /// Executables to look for on PATH when detecting runtimes.
    pub executables: &'static [&'static str],
}

impl LanguageSpec {
    /// Only the table's own tests care; the engine matches on `run` directly.
    #[cfg(test)]
    pub fn produces_binary(&self) -> bool {
        matches!(self.run, RunKind::Compile { .. })
    }
}

const fn spec(
    id: &'static str,
    aliases: &'static [&'static str],
    extension: &'static str,
    comment: Comment,
    run: RunKind,
    kernel_hints: &'static [&'static str],
    executables: &'static [&'static str],
) -> LanguageSpec {
    LanguageSpec { id, aliases, extension, comment, run, kernel_hints, executables }
}

const FILE_ONLY: &[Arg] = &[Arg::File];

pub static LANGUAGES: &[LanguageSpec] = &[
    // ---- interpreted -----------------------------------------------------
    spec("python", &["py", "python3"], "py", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["python"], &["python3", "python"]),
    spec("javascript", &["js", "node"], "js", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["javascript"], &["node"]),
    spec("typescript", &["ts"], "ts", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["typescript"], &["tsx", "ts-node"]),
    spec("ruby", &["rb"], "rb", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["ruby"], &["ruby"]),
    spec("perl", &["pl"], "pl", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &[], &["perl"]),
    spec("php", &[], "php", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["php"], &["php"]),
    spec("lua", &[], "lua", Comment::line("--"),
         RunKind::Interpret { args: FILE_ONLY }, &["lua"], &["lua"]),
    spec("r", &["rlang"], "R", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["R"], &["Rscript"]),
    spec("julia", &["jl"], "jl", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["julia"], &["julia"]),
    spec("bash", &["sh", "shell"], "sh", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["bash"], &["bash", "sh"]),
    spec("zsh", &[], "zsh", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &[], &["zsh"]),
    spec("fish", &[], "fish", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &[], &["fish"]),
    spec("powershell", &["pwsh", "ps1"], "ps1", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &[], &["pwsh", "powershell"]),
    spec("elixir", &["exs"], "exs", Comment::line("#"),
         RunKind::Interpret { args: FILE_ONLY }, &["elixir"], &["elixir"]),
    spec("haskell", &["hs"], "hs", Comment::line("--"),
         RunKind::Interpret { args: FILE_ONLY }, &["haskell"], &["runghc", "runhaskell"]),
    spec("dart", &[], "dart", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["dart"], &["dart"]),
    spec("swift", &[], "swift", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["swift"], &["swift"]),
    spec("scala", &[], "scala", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["scala"], &["scala"]),
    spec("groovy", &[], "groovy", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &[], &["groovy"]),
    // `java Foo.java` runs a single file directly from JDK 11 onward.
    spec("java", &[], "java", Comment::line("//"),
         RunKind::Interpret { args: FILE_ONLY }, &["java"], &["java"]),
    spec("racket", &["rkt"], "rkt", Comment::line(";"),
         RunKind::Interpret { args: FILE_ONLY }, &["racket"], &["racket"]),
    spec("ocaml", &["ml"], "ml", Comment { prefix: "(*", suffix: "*)" },
         RunKind::Interpret { args: FILE_ONLY }, &["ocaml"], &["ocaml"]),

    // ---- run subcommands -------------------------------------------------
    spec("go", &["golang"], "go", Comment::line("//"),
         RunKind::Runner { args: &[Arg::Lit("run"), Arg::File] }, &["go"], &["go"]),
    spec("deno", &[], "ts", Comment::line("//"),
         RunKind::Runner { args: &[Arg::Lit("run"), Arg::Lit("-A"), Arg::File] },
         &["deno"], &["deno"]),
    spec("zig", &[], "zig", Comment::line("//"),
         RunKind::Runner { args: &[Arg::Lit("run"), Arg::File] }, &["zig"], &["zig"]),
    spec("crystal", &["cr"], "cr", Comment::line("#"),
         RunKind::Runner { args: &[Arg::Lit("run"), Arg::File] }, &["crystal"], &["crystal"]),
    spec("nim", &[], "nim", Comment::line("#"),
         RunKind::Runner { args: &[Arg::Lit("r"), Arg::Lit("--hints:off"), Arg::File] },
         &["nim"], &["nim"]),
    spec("d", &["dlang"], "d", Comment::line("//"),
         RunKind::Runner { args: &[Arg::Lit("-run"), Arg::File] }, &[], &["dmd", "rdmd"]),
    spec("kotlin", &["kts"], "kts", Comment::line("//"),
         RunKind::Runner { args: &[Arg::Lit("-script"), Arg::File] },
         &["kotlin"], &["kotlinc"]),
    spec("awk", &[], "awk", Comment::line("#"),
         RunKind::Runner { args: &[Arg::Lit("-f"), Arg::File] }, &[], &["awk", "gawk"]),

    // ---- compiled --------------------------------------------------------
    spec("rust", &["rs"], "rs", Comment::line("//"),
         RunKind::Compile { compile: &[Arg::File, Arg::Lit("-o"), Arg::Binary] },
         &["rust"], &["rustc"]),
    spec("c", &[], "c", Comment::line("//"),
         RunKind::Compile { compile: &[Arg::File, Arg::Lit("-o"), Arg::Binary] },
         &["c"], &["cc", "gcc", "clang"]),
    // `cc` is deliberately not an alias here — it conventionally names the C
    // compiler, and is listed among C's executables below.
    spec("cpp", &["c++", "cxx"], "cpp", Comment::line("//"),
         RunKind::Compile { compile: &[Arg::File, Arg::Lit("-o"), Arg::Binary] },
         &["cpp", "c++"], &["c++", "g++", "clang++"]),
];

/// Resolves a fence's language word to a spec, by canonical id or alias.
pub fn lookup(language: &str) -> Option<&'static LanguageSpec> {
    let needle = language.trim().to_lowercase();
    if needle.is_empty() {
        return None;
    }
    LANGUAGES
        .iter()
        .find(|spec| spec.id == needle || spec.aliases.contains(&needle.as_str()))
}

/// Expands a spec's argument template for a concrete run.
pub fn build_args(args: &[Arg], file: &Path, binary: Option<&Path>) -> Vec<PathBuf> {
    args.iter()
        .filter_map(|arg| match arg {
            Arg::File => Some(file.to_path_buf()),
            Arg::Binary => binary.map(|b| b.to_path_buf()),
            Arg::Lit(text) => Some(PathBuf::from(text)),
        })
        .collect()
}

/// What the frontend needs to know about a language, over IPC.
///
/// The frontend used to keep its own normaliser, so a language it accepted
/// could still be rejected by Rust. It now asks for this instead.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanguageInfo {
    pub id: String,
    pub aliases: Vec<String>,
    pub extension: String,
    pub kind: String,
    pub executables: Vec<String>,
}

pub fn language_catalog() -> Vec<LanguageInfo> {
    LANGUAGES
        .iter()
        .map(|spec| LanguageInfo {
            id: spec.id.to_string(),
            aliases: spec.aliases.iter().map(|s| s.to_string()).collect(),
            extension: spec.extension.to_string(),
            kind: match spec.run {
                RunKind::Interpret { .. } => "interpret",
                RunKind::Runner { .. } => "runner",
                RunKind::Compile { .. } => "compile",
            }
            .to_string(),
            executables: spec.executables.iter().map(|s| s.to_string()).collect(),
        })
        .collect()
}

/// Finds an executable on `PATH`.
///
/// Runtime configuration started empty and had to be typed in by hand, which
/// is why execution appeared not to work at all on a fresh install.
pub fn which(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exe_suffixes: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat", ""] } else { &[""] };

    std::env::split_paths(&path).find_map(|dir| {
        exe_suffixes.iter().find_map(|suffix| {
            let candidate = dir.join(format!("{program}{suffix}"));
            candidate.is_file().then_some(candidate)
        })
    })
}

/// A language whose runtime is installed, and where it lives.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedRuntime {
    pub language: String,
    pub executable_path: String,
}

/// Every language with an executable present on this machine.
pub fn detect_installed() -> Vec<DetectedRuntime> {
    LANGUAGES
        .iter()
        .filter_map(|spec| {
            // Executables are listed in preference order.
            spec.executables.iter().find_map(|program| {
                which(program).map(|path| DetectedRuntime {
                    language: spec.id.to_string(),
                    executable_path: path.to_string_lossy().into_owned(),
                })
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_canonical_id_resolves_to_itself() {
        for spec in LANGUAGES {
            let found = lookup(spec.id).expect(spec.id);
            assert_eq!(found.id, spec.id);
        }
    }

    #[test]
    fn every_alias_resolves_to_its_language() {
        for spec in LANGUAGES {
            for alias in spec.aliases {
                let found = lookup(alias).unwrap_or_else(|| panic!("alias {alias} unresolved"));
                assert_eq!(found.id, spec.id, "alias {alias} resolved to the wrong language");
            }
        }
    }

    #[test]
    fn no_name_is_claimed_twice() {
        let mut seen = HashSet::new();
        for spec in LANGUAGES {
            assert!(seen.insert(spec.id), "duplicate id {}", spec.id);
            for alias in spec.aliases {
                assert!(seen.insert(alias), "{alias} is claimed by more than one language");
            }
        }
    }

    #[test]
    fn lookup_is_case_and_whitespace_insensitive() {
        assert_eq!(lookup("  PYTHON ").unwrap().id, "python");
        assert_eq!(lookup("Rs").unwrap().id, "rust");
    }

    #[test]
    fn unknown_and_empty_languages_resolve_to_nothing() {
        assert!(lookup("").is_none());
        assert!(lookup("   ").is_none());
        assert!(lookup("brainfuck").is_none());
    }

    #[test]
    fn every_language_declares_a_comment_and_extension() {
        for spec in LANGUAGES {
            assert!(!spec.comment.prefix.is_empty(), "{} has no comment prefix", spec.id);
            assert!(!spec.extension.is_empty(), "{} has no extension", spec.id);
            assert!(!spec.executables.is_empty(), "{} lists no executables", spec.id);
        }
    }

    #[test]
    fn only_compiled_languages_reference_the_binary_placeholder() {
        for spec in LANGUAGES {
            let args = match spec.run {
                RunKind::Interpret { args } | RunKind::Runner { args } => args,
                RunKind::Compile { .. } => continue,
            };
            assert!(
                !args.contains(&Arg::Binary),
                "{} is not compiled but expects a binary",
                spec.id
            );
        }
    }

    #[test]
    fn every_template_writes_the_source_file_somewhere() {
        for spec in LANGUAGES {
            let args = match spec.run {
                RunKind::Interpret { args } | RunKind::Runner { args } => args,
                RunKind::Compile { compile } => compile,
            };
            assert!(args.contains(&Arg::File), "{} never passes the source file", spec.id);
        }
    }

    #[test]
    fn go_is_invoked_through_its_run_subcommand() {
        // The regression this table exists for: the old runner branch produced
        // `go FILE`, identical to the interpreted path, so Go never ran.
        let go = lookup("go").unwrap();
        let RunKind::Runner { args } = go.run else { panic!("go should be a runner") };
        let built = build_args(args, Path::new("/tmp/x.go"), None);
        assert_eq!(built, vec![PathBuf::from("run"), PathBuf::from("/tmp/x.go")]);
    }

    #[test]
    fn interpreted_languages_pass_only_the_file() {
        let python = lookup("py").unwrap();
        let RunKind::Interpret { args } = python.run else { panic!("python interprets") };
        assert_eq!(build_args(args, Path::new("/tmp/x.py"), None), vec![PathBuf::from("/tmp/x.py")]);
    }

    #[test]
    fn compiled_languages_name_their_output_binary() {
        let rust = lookup("rust").unwrap();
        let RunKind::Compile { compile } = rust.run else { panic!("rust compiles") };
        let built = build_args(compile, Path::new("/tmp/x.rs"), Some(Path::new("/tmp/x_bin")));
        assert_eq!(
            built,
            vec![
                PathBuf::from("/tmp/x.rs"),
                PathBuf::from("-o"),
                PathBuf::from("/tmp/x_bin")
            ]
        );
        assert!(rust.produces_binary());
    }

    #[test]
    fn a_binary_placeholder_with_no_binary_is_dropped_rather_than_guessed() {
        let built = build_args(&[Arg::File, Arg::Binary], Path::new("/tmp/x"), None);
        assert_eq!(built, vec![PathBuf::from("/tmp/x")]);
    }

    #[test]
    fn comments_wrap_for_line_and_block_syntaxes() {
        assert_eq!(Comment::line("#").wrap("note"), "# note");
        assert_eq!(Comment::line("//").wrap("note"), "// note");
        assert_eq!(Comment { prefix: "(*", suffix: "*)" }.wrap("note"), "(* note *)");
    }

    #[test]
    fn which_finds_a_program_that_is_on_path() {
        // `sh` exists on every platform this runs tests on.
        let found = which("sh");
        assert!(found.is_some(), "sh should be on PATH");
        assert!(found.unwrap().is_file());
    }

    #[test]
    fn which_reports_nothing_for_a_program_that_is_absent() {
        assert!(which("definitely-not-a-real-program-xyz").is_none());
    }

    #[test]
    fn detection_only_reports_languages_that_are_actually_installed() {
        let detected = detect_installed();

        for runtime in &detected {
            assert!(
                lookup(&runtime.language).is_some(),
                "detected an unknown language: {}",
                runtime.language
            );
            assert!(
                std::path::Path::new(&runtime.executable_path).is_file(),
                "{} points at something that is not a file",
                runtime.language
            );
        }

        // A machine running these tests has a shell, so this is never empty.
        assert!(detected.iter().any(|r| r.language == "bash"));
    }

    #[test]
    fn detection_reports_each_language_at_most_once() {
        let detected = detect_installed();
        let mut seen = HashSet::new();
        for runtime in &detected {
            assert!(seen.insert(runtime.language.clone()), "{} detected twice", runtime.language);
        }
    }

    #[test]
    fn the_catalog_exposes_every_language_to_the_frontend() {
        let catalog = language_catalog();
        assert_eq!(catalog.len(), LANGUAGES.len());
        let go = catalog.iter().find(|l| l.id == "go").unwrap();
        assert_eq!(go.kind, "runner");
        assert!(go.executables.contains(&"go".to_string()));
    }
}
