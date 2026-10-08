//! The one-shot engine: write the source to a scratch file, run it, collect
//! what it printed.
//!
//! This is the right model for shells, compiled languages, and anything else
//! that has no notion of a session. Languages that carry state between blocks
//! are served by the kernel engine instead.

use std::path::Path;
use std::time::Duration;

use super::languages::{build_args, LanguageSpec, RunKind};
use super::sandbox::{self, RunDir, RunOutcome, StreamSink};

#[derive(Debug, Clone)]
pub struct ScriptOutcome {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub success: bool,
    pub truncated: bool,
}

impl ScriptOutcome {
    /// A run that produced no process output of its own — a timeout, or a
    /// compiler that refused the source.
    ///
    /// Reported as a failed run rather than a command error so the message
    /// lands in the document next to the block, where the user is looking,
    /// instead of in a modal dialog.
    fn failed(stderr: String) -> Self {
        ScriptOutcome {
            stdout: String::new(),
            stderr,
            exit_code: -1,
            success: false,
            truncated: false,
        }
    }
}

pub async fn run_script(
    spec: &LanguageSpec,
    runtime_path: &Path,
    token: &str,
    code: &str,
    working_dir: &Path,
    timeout: Duration,
    sink: Option<StreamSink>,
) -> Result<ScriptOutcome, String> {
    if !runtime_path.exists() {
        return Err(format!("Runtime not found at path: {}", runtime_path.display()));
    }

    // Everything for this run lives here and is removed when `dir` drops,
    // including on the error paths below.
    let dir = RunDir::new(token)?;
    let source = dir.write_source(spec.extension, code)?;

    match spec.run {
        RunKind::Interpret { args } | RunKind::Runner { args } => {
            let argv = build_args(args, &source, None);
            finish(sandbox::run(runtime_path, &argv, working_dir, timeout, sink).await?, timeout)
        }

        RunKind::Compile { compile } => {
            let binary = dir.binary_path();
            let argv = build_args(compile, &source, Some(&binary));

            // Compiler diagnostics are not the block's output, so they are not
            // streamed into the document as though they were.
            match sandbox::run(runtime_path, &argv, working_dir, timeout, None).await? {
                RunOutcome::TimedOut => Ok(ScriptOutcome::failed(format!(
                    "Compilation timed out after {} seconds",
                    timeout.as_secs()
                ))),
                RunOutcome::Finished(compiled) if !compiled.success => {
                    // The compiler's diagnostics are the useful part; they are
                    // what the author needs to read.
                    Ok(ScriptOutcome {
                        stdout: compiled.stdout.text,
                        stderr: compiled.stderr.text,
                        exit_code: compiled.exit_code,
                        success: false,
                        truncated: compiled.stderr.truncated,
                    })
                }
                RunOutcome::Finished(_) => {
                    finish(sandbox::run(&binary, &[], working_dir, timeout, sink).await?, timeout)
                }
            }
        }
    }
}

fn finish(outcome: RunOutcome, timeout: Duration) -> Result<ScriptOutcome, String> {
    Ok(match outcome {
        RunOutcome::Finished(done) => ScriptOutcome {
            truncated: done.stdout.truncated || done.stderr.truncated,
            stdout: done.stdout.text,
            stderr: done.stderr.text,
            exit_code: done.exit_code,
            success: done.success,
        },
        RunOutcome::TimedOut => ScriptOutcome::failed(format!(
            "Execution timed out after {} seconds",
            timeout.as_secs()
        )),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::languages::lookup;

    fn workspace() -> std::path::PathBuf {
        std::env::temp_dir()
    }

    /// Resolves an executable on PATH, so these tests skip rather than fail on
    /// a machine without the toolchain.
    fn which(program: &str) -> Option<std::path::PathBuf> {
        let path = std::env::var_os("PATH")?;
        std::env::split_paths(&path)
            .map(|dir| dir.join(program))
            .find(|candidate| candidate.is_file())
    }

    #[tokio::test]
    async fn a_missing_runtime_is_reported_before_anything_is_written() {
        let spec = lookup("python").unwrap();
        let err = run_script(
            spec,
            Path::new("/nonexistent/python"),
            "missing-runtime",
            "print(1)",
            &workspace(),
            Duration::from_secs(5),
            None,
        )
        .await
        .unwrap_err();

        assert!(err.contains("Runtime not found"), "unexpected error: {err}");
    }

    #[tokio::test]
    async fn an_interpreted_script_returns_what_it_printed() {
        let Some(sh) = which("sh") else { return };
        let spec = lookup("bash").unwrap();

        let outcome = run_script(
            spec,
            &sh,
            "interpreted",
            "printf 'hello from bash'",
            &workspace(),
            Duration::from_secs(10),
            None,
        )
        .await
        .unwrap();

        assert!(outcome.success);
        assert_eq!(outcome.stdout, "hello from bash");
        assert_eq!(outcome.exit_code, 0);
    }

    #[tokio::test]
    async fn a_failing_script_reports_its_status_and_stderr() {
        let Some(sh) = which("sh") else { return };
        let spec = lookup("bash").unwrap();

        let outcome = run_script(
            spec,
            &sh,
            "failing",
            ">&2 printf 'it broke'; exit 7",
            &workspace(),
            Duration::from_secs(10),
            None,
        )
        .await
        .unwrap();

        assert!(!outcome.success);
        assert_eq!(outcome.exit_code, 7);
        assert_eq!(outcome.stderr, "it broke");
    }

    #[tokio::test]
    async fn a_script_that_overruns_reports_a_timeout_instead_of_erroring() {
        let Some(sh) = which("sh") else { return };
        let spec = lookup("bash").unwrap();

        let outcome = run_script(
            spec,
            &sh,
            "overrun",
            "sleep 30",
            &workspace(),
            Duration::from_millis(300),
            None,
        )
        .await
        .unwrap();

        assert!(!outcome.success);
        assert!(outcome.stderr.contains("timed out"), "got: {}", outcome.stderr);
    }

    #[tokio::test]
    async fn the_scratch_directory_does_not_survive_a_run() {
        let Some(sh) = which("sh") else { return };
        let spec = lookup("bash").unwrap();

        run_script(spec, &sh, "cleanup", "true", &workspace(), Duration::from_secs(10), None)
            .await
            .unwrap();

        let leaked: Vec<_> = std::fs::read_dir(std::env::temp_dir())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("frontmatter-exec-cleanup"))
            .collect();

        assert!(leaked.is_empty(), "scratch directory outlived the run");
    }

    #[tokio::test]
    async fn nothing_is_written_into_the_working_directory() {
        // The old executor wrote `.__exec_tmp_*` into the workspace, which is a
        // git repository.
        let Some(sh) = which("sh") else { return };
        let dir = std::env::temp_dir().join("fm-script-workdir");
        std::fs::create_dir_all(&dir).unwrap();

        let spec = lookup("bash").unwrap();
        run_script(spec, &sh, "workdir", "true", &dir, Duration::from_secs(10), None)
            .await
            .unwrap();

        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "run left files behind");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_runner_language_uses_its_run_subcommand() {
        // Go is the case that never worked: it was invoked as `go FILE`.
        let Some(go) = which("go") else { return };
        let spec = lookup("go").unwrap();

        let outcome = run_script(
            spec,
            &go,
            "go-run",
            "package main\nimport \"fmt\"\nfunc main() { fmt.Print(\"go works\") }\n",
            &workspace(),
            Duration::from_secs(120),
            None,
        )
        .await
        .unwrap();

        assert!(outcome.success, "go run failed: {}", outcome.stderr);
        assert_eq!(outcome.stdout, "go works");
    }

    #[tokio::test]
    async fn a_compiled_language_builds_then_runs() {
        let Some(cc) = which("cc") else { return };
        let spec = lookup("c").unwrap();

        let outcome = run_script(
            spec,
            &cc,
            "c-compile",
            "#include <stdio.h>\nint main(){printf(\"c works\");return 0;}\n",
            &workspace(),
            Duration::from_secs(120),
            None,
        )
        .await
        .unwrap();

        assert!(outcome.success, "compile/run failed: {}", outcome.stderr);
        assert_eq!(outcome.stdout, "c works");
    }

    #[tokio::test]
    async fn a_compile_error_surfaces_the_compiler_diagnostics() {
        let Some(cc) = which("cc") else { return };
        let spec = lookup("c").unwrap();

        let outcome = run_script(
            spec,
            &cc,
            "c-broken",
            "int main(){ this is not c }\n",
            &workspace(),
            Duration::from_secs(120),
            None,
        )
        .await
        .unwrap();

        assert!(!outcome.success);
        assert!(!outcome.stderr.is_empty(), "compiler said nothing");
    }
}
