//! The `execute_block` command.
//!
//! Everything this used to do inline — language dispatch, chain walking,
//! process spawning, temp files, output capture — now lives in `crate::execution`
//! so each part can be tested without a running app. What is left here is the
//! Tauri surface: resolve the workspace, check it is trusted, run, persist.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::path::PathBuf;
use std::time::Duration;

use crate::execution::languages::{self, LanguageInfo};
use crate::execution::sandbox::{StreamKind, StreamSink};
use crate::execution::{chain, kernel, script, trust};

/// How long a single run may take before its process group is killed.
const DEFAULT_TIMEOUT_SECS: u64 = 30;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExecutionRequest {
    pub object_uuid: String,
    pub language: String,
    pub code: String,
    pub runtime_path: String,
    pub session_id: Option<String>,
    pub continue_of: Option<String>,
    pub working_dir: Option<String>,
    /// Seconds before the run is killed. Falls back to the default.
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExecutionResult {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    /// Whether output hit the size ceiling and was cut.
    pub truncated: bool,
    /// Rich output a kernel produced — images, HTML, JSON. Always empty for the
    /// script engine, which only ever sees bytes on stdout and stderr.
    #[serde(default)]
    pub outputs: Vec<kernel::RichOutput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OutputQueryResult {
    pub uuid: String,
    pub parent_object_uuid: String,
    pub output_type: String,
    pub content_hash: String,
    pub file_path: Option<String>,
    pub content: Option<String>,
    pub updated_at: String,
}

/// Output produced while a block is still running.
///
/// Emitted as it arrives so a long run shows progress instead of looking hung.
/// The document itself is written once, when the run finishes — streaming into
/// it would flood a shared room with updates and leave partial output in
/// everyone's file.
#[derive(Debug, Clone, Serialize)]
pub struct OutputChunk {
    pub object_uuid: String,
    pub stream: String,
    pub text: String,
}

/// The event carrying `OutputChunk` to the editor.
pub const OUTPUT_EVENT: &str = "execution-output";

/// Builds the sink that forwards a run's output to the window that asked for it.
fn output_sink(window: &tauri::Window, object_uuid: &str) -> StreamSink {
    use tauri::Emitter;

    let window = window.clone();
    let object_uuid = object_uuid.to_string();

    std::sync::Arc::new(move |kind: StreamKind, text: &str| {
        // A closed window is not an error worth failing a run over.
        let _ = window.emit(
            OUTPUT_EVENT,
            OutputChunk {
                object_uuid: object_uuid.clone(),
                stream: kind.as_str().to_string(),
                text: text.to_string(),
            },
        );
    })
}

/// The languages this build knows how to run.
///
/// The frontend kept a second, narrower copy of this mapping, so a language it
/// accepted could still be unknown to Rust. It reads this instead.
#[tauri::command]
pub fn list_languages() -> Vec<LanguageInfo> {
    languages::language_catalog()
}

/// Languages whose runtime is already installed on this machine.
///
/// Runtime configuration started empty and had to be typed in by hand — path
/// included — which is why code execution looked broken on a fresh install.
#[tauri::command]
pub fn detect_runtimes() -> Vec<languages::DetectedRuntime> {
    languages::detect_installed()
}

#[tauri::command]
pub async fn is_workspace_trusted(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<bool, String> {
    let ws_guard = state.window_workspaces.lock().await;
    Ok(ws_guard
        .get(window.label())
        .map(|path| trust::is_trusted(path))
        .unwrap_or(false))
}

#[tauri::command]
pub async fn trust_workspace(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    let workspace = current_workspace(&window, &state).await?;
    trust::trust(&workspace)
}

#[tauri::command]
pub async fn revoke_workspace_trust(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    let workspace = current_workspace(&window, &state).await?;
    trust::revoke(&workspace)
}

#[tauri::command]
pub fn list_trusted_workspaces() -> Vec<String> {
    trust::list()
}

async fn current_workspace(
    window: &tauri::Window,
    state: &tauri::State<'_, crate::AppState>,
) -> Result<String, String> {
    let ws_guard = state.window_workspaces.lock().await;
    ws_guard.get(window.label()).cloned().ok_or_else(|| "No workspace open".to_string())
}

#[tauri::command]
pub async fn execute_block(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    request: ExecutionRequest,
) -> Result<ExecutionResult, String> {
    let started = std::time::Instant::now();
    let workspace_path = current_workspace(&window, &state).await?;

    // Nothing runs from a workspace the user has not vouched for. A block can
    // arrive from a collaborator, so this gate comes before any process work.
    if !trust::is_trusted(&workspace_path) {
        return Err(trust::UNTRUSTED_ERROR.to_string());
    }

    let db_guard = state.dbs.lock().await;
    let pool = db_guard.get(&workspace_path).ok_or("No database pool")?;

    let object_row = sqlx::query(
        "SELECT name, object_type FROM objects WHERE uuid = ?",
    )
    .bind(&request.object_uuid)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?
    .ok_or("Object not found")?;

    let object_name: String = object_row.get("name");
    let object_type_str: String = object_row.get("object_type");

    let (before_line, after_line) = serde_json::from_str::<serde_json::Value>(&object_type_str)
        .ok()
        .map(|v| {
            (
                v.get("before_line").and_then(|x| x.as_i64()).map(|x| x as i32),
                v.get("after_line").and_then(|x| x.as_i64()).map(|x| x as i32),
            )
        })
        .unwrap_or((None, None));

    let mut code = request.code.clone();
    let mut language = sanitise_language(&request.language);

    tracing::debug!(
        object = %request.object_uuid,
        language = %language,
        bytes = code.len(),
        "executing block"
    );

    // Chain: prepend the source of every block this one continues from.
    if let Some(anchor) = request.continue_of.as_deref().filter(|a| !a.trim().is_empty()) {
        if let Some((uuid, object_type)) = chain::resolve_object_by_id(pool, anchor).await? {
            if language.is_empty() {
                language = inherited_language(&object_type);
            }

            let ancestors = chain::ancestry(pool, uuid, object_type).await?;
            let mut prefix = String::new();
            for ancestor in &ancestors {
                let source = chain::source_of(pool, &workspace_path, ancestor).await?;
                if !source.trim().is_empty() {
                    prefix.push_str(&source);
                    prefix.push_str("\n\n");
                }
            }

            if !prefix.is_empty() {
                // The separator has to be a comment in *this* language; it was
                // hardcoded to `#`, which broke every language that does not
                // use it.
                let comment = languages::lookup(&language)
                    .map(|spec| spec.comment)
                    .unwrap_or(languages::Comment { prefix: "#", suffix: "" });

                code = chain::splice(&code, &prefix, &object_name, comment, before_line, after_line);
            }
        }
    }

    let spec = languages::lookup(&language).ok_or_else(|| {
        if language.is_empty() {
            "This block does not declare a language. Add one to the code fence.".to_string()
        } else {
            format!("No runner is configured for \"{language}\".")
        }
    })?;

    let working_dir = crate::execution::sandbox::resolve_working_dir(
        request.working_dir.as_deref(),
        std::path::Path::new(&workspace_path),
    )?;

    let timeout = Duration::from_secs(request.timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS).clamp(1, 3600));

    // A block naming a session wants state carried between runs, which only a
    // kernel can do. Without one — or without a kernel installed for the
    // language — it falls back to the script engine, so a machine with no
    // Jupyter behaves exactly as it did before.
    let session_name = request.session_id.as_deref().map(str::trim).filter(|s| !s.is_empty());

    let sink = output_sink(&window, &request.object_uuid);

    let result = if let Some(session_name) = session_name {
        match run_on_kernel(
            &state,
            &workspace_path,
            session_name,
            spec,
            &code,
            timeout,
            sink.clone(),
        )
        .await?
        {
            Some(outcome) => ExecutionResult {
                success: outcome.success,
                stdout: outcome.stdout,
                stderr: outcome.stderr,
                exit_code: if outcome.success { 0 } else { 1 },
                duration_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                outputs: outcome.outputs,
            },
            None => {
                run_on_script_engine(spec, &request, &code, &working_dir, timeout, started, Some(sink))
                    .await?
            }
        }
    } else {
        run_on_script_engine(spec, &request, &code, &working_dir, timeout, started, Some(sink)).await?
    };

    persist_outputs(pool, &request.object_uuid, &result).await?;

    Ok(result)
}

/// Runs a block on the kernel that owns its session, starting one if needed.
///
/// Returns `None` when no kernel is installed for the language, which is the
/// signal to fall back to the script engine.
async fn run_on_kernel(
    state: &tauri::State<'_, crate::AppState>,
    workspace_path: &str,
    session_name: &str,
    spec: &'static languages::LanguageSpec,
    code: &str,
    timeout: Duration,
    sink: StreamSink,
) -> Result<Option<kernel::KernelOutcome>, String> {
    let key = kernel::session_key(workspace_path, session_name);

    let mut kernels = state.kernels.lock().await;

    if kernels.get_mut(&key).is_none() {
        let Some(kernelspec) = kernel::kernelspec_for(spec).await else {
            return Ok(None);
        };
        kernels.insert(key.clone(), kernel::KernelSession::launch(kernelspec).await?);
    }

    let session = kernels.get_mut(&key).ok_or("Kernel session vanished")?;
    session.execute(code, timeout, Some(sink)).await.map(Some)
}

async fn run_on_script_engine(
    spec: &'static languages::LanguageSpec,
    request: &ExecutionRequest,
    code: &str,
    working_dir: &std::path::Path,
    timeout: Duration,
    started: std::time::Instant,
    sink: Option<StreamSink>,
) -> Result<ExecutionResult, String> {
    let outcome = script::run_script(
        spec,
        &PathBuf::from(&request.runtime_path),
        &request.object_uuid,
        code,
        working_dir,
        timeout,
        sink,
    )
    .await?;

    Ok(ExecutionResult {
        success: outcome.success,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        exit_code: outcome.exit_code,
        duration_ms: started.elapsed().as_millis() as u64,
        truncated: outcome.truncated,
        outputs: Vec::new(),
    })
}

/// Jupyter kernels installed on this machine.
#[tauri::command]
pub async fn list_kernels() -> Vec<kernel::KernelInfo> {
    kernel::discover().await
}

/// Ends one session's kernel, discarding its state.
#[tauri::command]
pub async fn shutdown_kernel(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    session: String,
) -> Result<(), String> {
    let workspace = current_workspace(&window, &state).await?;
    let key = kernel::session_key(&workspace, &session);

    let taken = state.kernels.lock().await.take(&key);
    if let Some(session) = taken {
        session.shutdown().await;
    }
    Ok(())
}

/// The sessions with a live kernel in this workspace.
#[tauri::command]
pub async fn list_kernel_sessions(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<String>, String> {
    let workspace = current_workspace(&window, &state).await?;
    let prefix = format!("{workspace}\u{0}");

    Ok(state
        .kernels
        .lock()
        .await
        .keys_for_workspace(&workspace)
        .into_iter()
        .map(|key| key.trim_start_matches(&prefix).to_string())
        .collect())
}

/// Strips fence attributes that the language word picked up.
fn sanitise_language(raw: &str) -> String {
    let cleaned = raw.trim().to_lowercase();
    if cleaned.contains('=')
        || cleaned.starts_with("continue")
        || cleaned.starts_with("anchor")
        || cleaned.starts_with("title")
        || cleaned == "text"
    {
        return String::new();
    }
    cleaned
}

fn inherited_language(object_type: &str) -> String {
    serde_json::from_str::<serde_json::Value>(object_type)
        .ok()
        .and_then(|v| v.get("language").and_then(|l| l.as_str()).map(sanitise_language))
        .unwrap_or_default()
}

/// Records the latest output for a block.
///
/// This used to insert a row keyed by a fresh v4 UUID, so `INSERT OR REPLACE`
/// never replaced anything and the table grew by one or two rows on every run,
/// forever. A block has one current output; older ones go.
async fn persist_outputs(
    pool: &sqlx::SqlitePool,
    object_uuid: &str,
    result: &ExecutionResult,
) -> Result<(), String> {
    let now = chrono::Utc::now().to_rfc3339();

    sqlx::query("DELETE FROM outputs WHERE parent_object_uuid = ?")
        .bind(object_uuid)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    let mut rows: Vec<(&str, String)> = vec![("stdout", result.stdout.clone())];
    if !result.stderr.is_empty() {
        // stderr was folded into the hash and then thrown away.
        rows.push(("stderr", result.stderr.clone()));
    }
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&result.stdout) {
        if let Ok(pretty) = serde_json::to_string(&json) {
            rows.push(("json", pretty));
        }
    }

    for (kind, content) in rows {
        let hash = {
            let mut hasher = Sha256::new();
            hasher.update(content.as_bytes());
            format!("{:x}", hasher.finalize())
        };

        sqlx::query(
            "INSERT OR REPLACE INTO outputs (uuid, parent_object_uuid, output_type, content_hash, content, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(uuid::Uuid::new_v4().simple().to_string())
        .bind(object_uuid)
        .bind(kind)
        .bind(&hash)
        .bind(&content)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn get_outputs(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
) -> Result<Vec<OutputQueryResult>, String> {
    let ws_guard = state.window_workspaces.lock().await;
    let Some(workspace_path) = ws_guard.get(window.label()) else {
        return Ok(Vec::new());
    };

    let db_guard = state.dbs.lock().await;
    let Some(pool) = db_guard.get(workspace_path) else {
        return Ok(Vec::new());
    };

    let rows = sqlx::query(
        "SELECT uuid, parent_object_uuid, output_type, content_hash, file_path, content, updated_at \
         FROM outputs WHERE parent_object_uuid = ? ORDER BY output_type",
    )
    .bind(&object_uuid)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|row| OutputQueryResult {
            uuid: row.get("uuid"),
            parent_object_uuid: row.get("parent_object_uuid"),
            output_type: row.get("output_type"),
            content_hash: row.get("content_hash"),
            file_path: row.get("file_path"),
            content: row.get("content"),
            updated_at: row.get("updated_at"),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    #[test]
    fn fence_attributes_are_not_mistaken_for_a_language() {
        assert_eq!(sanitise_language("python"), "python");
        assert_eq!(sanitise_language("  PYTHON "), "python");
        assert_eq!(sanitise_language("chain=setup"), "");
        assert_eq!(sanitise_language("continue_of"), "");
        assert_eq!(sanitise_language("title"), "");
        assert_eq!(sanitise_language("text"), "");
        assert_eq!(sanitise_language(""), "");
    }

    #[test]
    fn a_chained_block_inherits_its_ancestors_language() {
        let parent = r#"{"type":"CodeBlock","language":"javascript"}"#;
        assert_eq!(inherited_language(parent), "javascript");

        let attrless = r#"{"type":"CodeBlock","language":"chain=x"}"#;
        assert_eq!(inherited_language(attrless), "");

        assert_eq!(inherited_language("not json"), "");
    }

    /// `outputs.parent_object_uuid` is a foreign key, so a block has to exist
    /// before its output can.
    async fn pool_with_blocks(uuids: &[&str]) -> sqlx::SqlitePool {
        let pool = SqlitePoolOptions::new().connect("sqlite::memory:").await.unwrap();
        crate::schema::migrate_database(&pool).await.unwrap();

        for uuid in uuids {
            sqlx::query(
                "INSERT INTO objects (uuid, object_type, name, document_path, start_line, end_line, start_col, end_col, content_hash, metadata, created_at, updated_at) \
                 VALUES (?, '{\"type\":\"CodeBlock\",\"language\":\"python\"}', ?, 'a.md', 1, 3, 0, 0, 'h', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .bind(uuid)
            .bind(uuid)
            .execute(&pool)
            .await
            .unwrap();
        }

        pool
    }

    fn result(stdout: &str, stderr: &str) -> ExecutionResult {
        ExecutionResult {
            success: stderr.is_empty(),
            stdout: stdout.to_string(),
            stderr: stderr.to_string(),
            exit_code: 0,
            duration_ms: 1,
            truncated: false,
            outputs: Vec::new(),
        }
    }

    async fn output_count(pool: &sqlx::SqlitePool) -> i64 {
        sqlx::query("SELECT COUNT(*) AS n FROM outputs")
            .fetch_one(pool)
            .await
            .unwrap()
            .get("n")
    }

    #[tokio::test]
    async fn re_running_a_block_replaces_its_output_rather_than_accumulating() {
        // The regression: the primary key was a fresh UUID per run, so
        // `INSERT OR REPLACE` never replaced and the table grew forever.
        let pool = pool_with_blocks(&["block-1"]).await;

        for i in 0..5 {
            persist_outputs(&pool, "block-1", &result(&format!("run {i}"), "")).await.unwrap();
        }

        assert_eq!(output_count(&pool).await, 1);

        let stored: String = sqlx::query("SELECT content FROM outputs WHERE parent_object_uuid = ?")
            .bind("block-1")
            .fetch_one(&pool)
            .await
            .unwrap()
            .get("content");
        assert_eq!(stored, "run 4");
    }

    #[tokio::test]
    async fn stderr_is_kept_rather_than_hashed_and_discarded() {
        let pool = pool_with_blocks(&["block-1"]).await;
        persist_outputs(&pool, "block-1", &result("out", "boom")).await.unwrap();

        let kinds: Vec<String> = sqlx::query(
            "SELECT output_type FROM outputs WHERE parent_object_uuid = ? ORDER BY output_type",
        )
        .bind("block-1")
        .fetch_all(&pool)
        .await
        .unwrap()
        .iter()
        .map(|r| r.get("output_type"))
        .collect();

        assert_eq!(kinds, vec!["stderr", "stdout"]);
    }

    #[tokio::test]
    async fn json_output_is_recorded_alongside_the_raw_text() {
        let pool = pool_with_blocks(&["block-1"]).await;
        persist_outputs(&pool, "block-1", &result(r#"{"a":1}"#, "")).await.unwrap();

        assert_eq!(output_count(&pool).await, 2);
    }

    #[tokio::test]
    async fn output_from_one_block_does_not_disturb_another() {
        let pool = pool_with_blocks(&["block-1", "block-2"]).await;
        persist_outputs(&pool, "block-1", &result("one", "")).await.unwrap();
        persist_outputs(&pool, "block-2", &result("two", "")).await.unwrap();
        persist_outputs(&pool, "block-1", &result("one again", "")).await.unwrap();

        assert_eq!(output_count(&pool).await, 2);
    }

    #[test]
    fn the_language_catalog_is_offered_to_the_frontend() {
        let catalog = list_languages();
        assert!(catalog.iter().any(|l| l.id == "python"));
        assert!(catalog.iter().any(|l| l.id == "go" && l.kind == "runner"));
        assert!(catalog.len() > 25, "expected a broad language table");
    }
}
