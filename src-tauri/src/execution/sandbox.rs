//! Process and filesystem handling shared by the execution engines.
//!
//! Three defects lived here before and each is addressed by a type in this
//! module: timed-out processes were never killed, temp files were written into
//! the user's git workspace, and output accumulated without a ceiling.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::process::Command as AsyncCommand;

/// Ceiling on captured stdout/stderr.
///
/// Output used to accumulate into a `Vec<u8>` in the app process with no limit,
/// so a runaway print loop grew until something died.
pub const MAX_OUTPUT_BYTES: usize = 1024 * 1024;

/// A scratch directory for one run, removed when it drops.
///
/// Source and binaries used to be written as `.__exec_tmp_*` in the workspace
/// root. That is a git repository: the files showed up as untracked, they were
/// not in `.gitignore`, and the filesystem watcher did not filter them, so
/// every run triggered a reconcile pass.
pub struct RunDir {
    path: PathBuf,
}

impl RunDir {
    pub fn new(token: &str) -> Result<Self, String> {
        let safe: String = token
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(48)
            .collect();
        let path = std::env::temp_dir().join(format!("frontmatter-exec-{safe}-{}", std::process::id()));

        // A previous run that died before its drop ran would leave this behind.
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path)
            .map_err(|e| format!("Failed to create execution directory: {e}"))?;

        Ok(RunDir { path })
    }

    /// Used by tests to prove the directory is created and then removed.
    #[cfg(test)]
    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn write_source(&self, extension: &str, code: &str) -> Result<PathBuf, String> {
        let file = self.path.join(format!("main.{extension}"));
        std::fs::write(&file, code)
            .map_err(|e| format!("Failed to write source file: {e}"))?;
        Ok(file)
    }

    pub fn binary_path(&self) -> PathBuf {
        self.path.join(format!("main{}", std::env::consts::EXE_SUFFIX))
    }
}

impl Drop for RunDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

/// Whether a captured stream hit the ceiling.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Captured {
    pub text: String,
    pub truncated: bool,
}

pub fn capture(bytes: &[u8]) -> Captured {
    if bytes.len() <= MAX_OUTPUT_BYTES {
        return Captured { text: String::from_utf8_lossy(bytes).into_owned(), truncated: false };
    }

    // Cut on a character boundary so the tail is not mojibake.
    let mut end = MAX_OUTPUT_BYTES;
    while end > 0 && !bytes.is_char_boundary_at(end) {
        end -= 1;
    }

    let mut text = String::from_utf8_lossy(&bytes[..end]).into_owned();
    text.push_str(&format!(
        "\n\n[output truncated at {} KiB]",
        MAX_OUTPUT_BYTES / 1024
    ));
    Captured { text, truncated: true }
}

trait CharBoundary {
    fn is_char_boundary_at(&self, index: usize) -> bool;
}

impl CharBoundary for [u8] {
    fn is_char_boundary_at(&self, index: usize) -> bool {
        index == 0 || index >= self.len() || (self[index] & 0xC0) != 0x80
    }
}

/// Puts the child in its own process group so it can be killed as a unit.
///
/// A timed-out run used to leave its process — and anything it had spawned —
/// running forever: `tokio::time::timeout` only drops the future, and
/// `kill_on_drop` was never set, so nothing ever signalled the child.
fn detach(command: &mut AsyncCommand) {
    command.kill_on_drop(true);

    #[cfg(unix)]
    {
        // Safety: `setsid` is async-signal-safe and touches only the child.
        unsafe {
            command.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP);
    }
}

#[derive(Debug)]
pub struct Finished {
    pub stdout: Captured,
    pub stderr: Captured,
    pub exit_code: i32,
    pub success: bool,
}

#[derive(Debug)]
pub enum RunOutcome {
    Finished(Finished),
    TimedOut,
}

/// Which of a process's two output streams a chunk came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamKind {
    Stdout,
    Stderr,
}

impl StreamKind {
    pub fn as_str(self) -> &'static str {
        match self {
            StreamKind::Stdout => "stdout",
            StreamKind::Stderr => "stderr",
        }
    }
}

/// Receives output while the process is still running.
///
/// Output used to be collected with `.output()`, which resolves only once the
/// process has exited — so a block that printed progress showed nothing at all
/// until it was over, and a long run was indistinguishable from a hung one.
pub type StreamSink = Arc<dyn Fn(StreamKind, &str) + Send + Sync>;

/// Reads one pipe to exhaustion, forwarding as it goes.
///
/// Reads bytes rather than lines: a prompt written without a trailing newline
/// is exactly the case where seeing output early matters most.
async fn pump<R>(mut reader: R, kind: StreamKind, sink: Option<StreamSink>) -> Vec<u8>
where
    R: tokio::io::AsyncRead + Unpin,
{
    use tokio::io::AsyncReadExt;

    let mut collected: Vec<u8> = Vec::new();
    let mut buffer = [0u8; 8192];
    // A partial UTF-8 sequence at a chunk boundary is held back rather than
    // forwarded as replacement characters.
    let mut pending: Vec<u8> = Vec::new();

    loop {
        let read = match reader.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };

        let under_cap = collected.len() < MAX_OUTPUT_BYTES;
        collected.extend_from_slice(&buffer[..read]);

        let Some(sink) = sink.as_ref() else { continue };
        if !under_cap {
            continue;
        }

        pending.extend_from_slice(&buffer[..read]);
        match std::str::from_utf8(&pending) {
            Ok(text) => {
                if !text.is_empty() {
                    sink(kind, text);
                }
                pending.clear();
            }
            Err(e) => {
                let valid = e.valid_up_to();
                if valid > 0 {
                    // Safety: `valid_up_to` is the length of the valid prefix.
                    let text = unsafe { std::str::from_utf8_unchecked(&pending[..valid]) };
                    sink(kind, text);
                    pending.drain(..valid);
                }
            }
        }
    }

    collected
}

/// Runs one process to completion, or kills its whole group at the deadline.
///
/// `sink`, when given, receives output as it is produced; the same bytes are
/// still returned in full at the end.
pub async fn run(
    program: &Path,
    args: &[PathBuf],
    working_dir: &Path,
    timeout: Duration,
    sink: Option<StreamSink>,
) -> Result<RunOutcome, String> {
    let mut command = AsyncCommand::new(program);
    command
        .args(args)
        .current_dir(working_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    detach(&mut command);

    let mut child = command
        .spawn()
        .map_err(|e| format!("Failed to start {}: {e}", program.display()))?;

    let pid = child.id();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    // Both pipes must be drained concurrently with the wait. A pipe buffer that
    // fills up blocks the writing process, so reading only one of them — or
    // reading either only after the process exits — deadlocks any program that
    // produces more than a pipe's worth of output.
    let out_sink = sink.clone();
    let out_task = tokio::spawn(async move {
        match stdout {
            Some(pipe) => pump(pipe, StreamKind::Stdout, out_sink).await,
            None => Vec::new(),
        }
    });
    let err_task = tokio::spawn(async move {
        match stderr {
            Some(pipe) => pump(pipe, StreamKind::Stderr, sink).await,
            None => Vec::new(),
        }
    });

    match tokio::time::timeout(timeout, child.wait()).await {
        Ok(Ok(status)) => {
            // The pipes close when the process exits, so these finish promptly.
            let stdout_bytes = out_task.await.unwrap_or_default();
            let stderr_bytes = err_task.await.unwrap_or_default();

            Ok(RunOutcome::Finished(Finished {
                stdout: capture(&stdout_bytes),
                stderr: capture(&stderr_bytes),
                exit_code: status.code().unwrap_or(-1),
                success: status.success(),
            }))
        }
        Ok(Err(e)) => Err(format!("Process failed: {e}")),
        Err(_) => {
            // Killing the group, not just the leader, is what stops a shell
            // script's children from outliving it.
            if let Some(pid) = pid {
                kill_group(pid);
            }
            out_task.abort();
            err_task.abort();
            Ok(RunOutcome::TimedOut)
        }
    }
}

#[cfg(unix)]
fn kill_group(pid: u32) {
    // Negative pid targets the process group created by `setsid`.
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

#[cfg(windows)]
fn kill_group(pid: u32) {
    let _ = std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .output();
}

/// Rejects a working directory that resolves outside the workspace.
///
/// `working_dir` arrives from the IPC boundary and was used verbatim, so the
/// command accepted any absolute path on the machine.
pub fn resolve_working_dir(
    requested: Option<&str>,
    workspace: &Path,
) -> Result<PathBuf, String> {
    let Some(requested) = requested.filter(|value| !value.trim().is_empty()) else {
        return Ok(workspace.to_path_buf());
    };

    let candidate = {
        let raw = Path::new(requested);
        if raw.is_absolute() { raw.to_path_buf() } else { workspace.join(raw) }
    };

    let canonical_workspace = workspace
        .canonicalize()
        .map_err(|e| format!("Workspace path is not readable: {e}"))?;
    let canonical_candidate = candidate
        .canonicalize()
        .map_err(|_| format!("Working directory does not exist: {}", candidate.display()))?;

    if !canonical_candidate.starts_with(&canonical_workspace) {
        return Err(format!(
            "Working directory must be inside the workspace: {}",
            candidate.display()
        ));
    }

    Ok(canonical_candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_output_is_returned_whole() {
        let captured = capture(b"hello");
        assert_eq!(captured.text, "hello");
        assert!(!captured.truncated);
    }

    #[test]
    fn oversized_output_is_capped_and_says_so() {
        let huge = vec![b'x'; MAX_OUTPUT_BYTES + 5_000];
        let captured = capture(&huge);

        assert!(captured.truncated);
        assert!(captured.text.contains("output truncated"));
        assert!(captured.text.len() < MAX_OUTPUT_BYTES + 200);
    }

    #[test]
    fn truncation_does_not_split_a_multibyte_character() {
        // A wall of 3-byte characters guarantees the cut lands mid-character.
        let mut huge = "☃".repeat(MAX_OUTPUT_BYTES).into_bytes();
        huge.truncate(MAX_OUTPUT_BYTES + 2);

        let captured = capture(&huge);

        assert!(captured.truncated);
        assert!(!captured.text.contains('\u{FFFD}'), "cut produced a replacement character");
    }

    #[test]
    fn a_run_directory_is_removed_when_it_drops() {
        let path = {
            let dir = RunDir::new("drop-test").unwrap();
            let file = dir.write_source("py", "print(1)").unwrap();
            assert!(file.exists());
            dir.path().to_path_buf()
        };

        assert!(!path.exists(), "run directory outlived its owner");
    }

    #[test]
    fn run_directories_live_outside_the_workspace() {
        let dir = RunDir::new("location-test").unwrap();
        assert!(dir.path().starts_with(std::env::temp_dir()));
    }

    #[test]
    fn source_files_take_the_language_extension() {
        let dir = RunDir::new("ext-test").unwrap();
        let file = dir.write_source("rs", "fn main() {}").unwrap();
        assert_eq!(file.extension().unwrap(), "rs");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "fn main() {}");
    }

    #[test]
    fn an_absent_working_directory_defaults_to_the_workspace() {
        let workspace = std::env::temp_dir();
        let resolved = resolve_working_dir(None, &workspace).unwrap();
        assert_eq!(resolved, workspace);

        let blank = resolve_working_dir(Some("   "), &workspace).unwrap();
        assert_eq!(blank, workspace);
    }

    #[test]
    fn a_directory_inside_the_workspace_is_accepted() {
        let workspace = std::env::temp_dir().join("fm-wd-ok");
        let inner = workspace.join("nested");
        std::fs::create_dir_all(&inner).unwrap();

        let resolved = resolve_working_dir(Some("nested"), &workspace).unwrap();
        assert!(resolved.ends_with("nested"));

        let _ = std::fs::remove_dir_all(&workspace);
    }

    #[test]
    fn a_directory_outside_the_workspace_is_refused() {
        let workspace = std::env::temp_dir().join("fm-wd-escape");
        std::fs::create_dir_all(&workspace).unwrap();

        let err = resolve_working_dir(Some("/"), &workspace).unwrap_err();
        assert!(err.contains("inside the workspace"), "unexpected error: {err}");

        let traversal = resolve_working_dir(Some("../.."), &workspace).unwrap_err();
        assert!(traversal.contains("inside the workspace"));

        let _ = std::fs::remove_dir_all(&workspace);
    }

    #[tokio::test]
    async fn a_process_that_finishes_reports_its_output_and_status() {
        let outcome = run(
            Path::new("/bin/sh"),
            &[PathBuf::from("-c"), PathBuf::from("printf hi; exit 3")],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            None,
        )
        .await
        .unwrap();

        let RunOutcome::Finished(finished) = outcome else { panic!("expected completion") };
        assert_eq!(finished.stdout.text, "hi");
        assert_eq!(finished.exit_code, 3);
        assert!(!finished.success);
    }

    #[tokio::test]
    async fn a_process_that_overruns_is_killed_along_with_its_children() {
        // The regression: `timeout` only dropped the future, so this shell and
        // the `sleep` it spawned both kept running after the deadline.
        let marker = std::env::temp_dir().join("fm-orphan-marker");
        let _ = std::fs::remove_file(&marker);

        let script = format!(
            "sh -c 'sleep 30; touch {}' & sleep 30",
            marker.display()
        );

        let outcome = run(
            Path::new("/bin/sh"),
            &[PathBuf::from("-c"), PathBuf::from(script)],
            &std::env::temp_dir(),
            Duration::from_millis(300),
            None,
        )
        .await
        .unwrap();

        assert!(matches!(outcome, RunOutcome::TimedOut));

        // Well past when the orphan would have fired had it survived.
        tokio::time::sleep(Duration::from_millis(700)).await;
        assert!(!marker.exists(), "a child outlived the timed-out process group");
    }

    /// Records what a sink was handed, with the time each chunk arrived.
    fn recording_sink() -> (StreamSink, std::sync::Arc<std::sync::Mutex<Vec<(StreamKind, String, std::time::Instant)>>>) {
        let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink_log = log.clone();
        let sink: StreamSink = Arc::new(move |kind, text: &str| {
            sink_log
                .lock()
                .unwrap()
                .push((kind, text.to_string(), std::time::Instant::now()));
        });
        (sink, log)
    }

    #[tokio::test]
    async fn output_reaches_the_sink_before_the_process_exits() {
        // The point of streaming: a block that prints, waits, then prints again
        // must show the first line straight away rather than nothing for the
        // whole run.
        let (sink, log) = recording_sink();

        let started = std::time::Instant::now();
        let outcome = run(
            Path::new("/bin/sh"),
            &[
                PathBuf::from("-c"),
                PathBuf::from("printf early; sleep 1; printf late"),
            ],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            Some(sink),
        )
        .await
        .unwrap();

        let RunOutcome::Finished(finished) = outcome else { panic!("expected completion") };
        let entries = log.lock().unwrap().clone();

        let early = entries
            .iter()
            .find(|(_, text, _)| text.contains("early"))
            .expect("the first write never reached the sink");

        // Comfortably inside the second the process spent sleeping.
        assert!(
            early.2.duration_since(started) < Duration::from_millis(700),
            "output only arrived after the process finished"
        );

        // And the full text is still returned at the end.
        assert_eq!(finished.stdout.text, "earlylate");
    }

    #[tokio::test]
    async fn each_chunk_is_labelled_with_the_stream_it_came_from() {
        let (sink, log) = recording_sink();

        run(
            Path::new("/bin/sh"),
            &[PathBuf::from("-c"), PathBuf::from("printf out; >&2 printf err")],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            Some(sink),
        )
        .await
        .unwrap();

        let entries = log.lock().unwrap().clone();
        let joined = |kind: StreamKind| {
            entries
                .iter()
                .filter(|(k, _, _)| *k == kind)
                .map(|(_, text, _)| text.clone())
                .collect::<String>()
        };

        assert_eq!(joined(StreamKind::Stdout), "out");
        assert_eq!(joined(StreamKind::Stderr), "err");
    }

    #[tokio::test]
    async fn a_process_writing_heavily_to_stderr_does_not_deadlock() {
        // Both pipes are drained concurrently. Reading only one of them lets the
        // other's buffer fill, which blocks the writing process forever.
        let outcome = run(
            Path::new("/bin/sh"),
            &[
                PathBuf::from("-c"),
                PathBuf::from("i=0; while [ $i -lt 400 ]; do >&2 echo 'stderr padding line'; i=$((i+1)); done; echo done"),
            ],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            None,
        )
        .await
        .unwrap();

        let RunOutcome::Finished(finished) = outcome else { panic!("deadlocked or timed out") };
        assert!(finished.success);
        assert!(finished.stdout.text.contains("done"));
        assert!(finished.stderr.text.contains("stderr padding line"));
    }

    #[tokio::test]
    async fn a_run_with_no_sink_still_returns_its_output() {
        let outcome = run(
            Path::new("/bin/sh"),
            &[PathBuf::from("-c"), PathBuf::from("printf quiet")],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            None,
        )
        .await
        .unwrap();

        let RunOutcome::Finished(finished) = outcome else { panic!("expected completion") };
        assert_eq!(finished.stdout.text, "quiet");
    }

    #[tokio::test]
    async fn multibyte_characters_split_across_reads_are_not_mangled() {
        // A chunk boundary can fall inside a UTF-8 sequence; the partial bytes
        // are held back rather than forwarded as replacement characters.
        let (sink, log) = recording_sink();

        run(
            Path::new("/bin/sh"),
            &[
                PathBuf::from("-c"),
                PathBuf::from("i=0; while [ $i -lt 3000 ]; do printf '\u{2603}'; i=$((i+1)); done"),
            ],
            &std::env::temp_dir(),
            Duration::from_secs(10),
            Some(sink),
        )
        .await
        .unwrap();

        let streamed: String = log.lock().unwrap().iter().map(|(_, text, _)| text.clone()).collect();

        assert!(!streamed.contains('\u{FFFD}'), "a character was split across chunks");
        assert_eq!(streamed.chars().filter(|c| *c == '☃').count(), 3000);
    }

    #[tokio::test]
    async fn a_missing_program_is_reported_rather_than_panicking() {
        let err = run(
            Path::new("/nonexistent/binary"),
            &[],
            &std::env::temp_dir(),
            Duration::from_secs(1),
            None,
        )
        .await
        .unwrap_err();

        assert!(err.contains("Failed to start"));
    }
}
