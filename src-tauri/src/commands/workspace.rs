use serde::Serialize;
use sqlx::Row;
use std::str::FromStr;
use tauri::Emitter;
use tauri::Manager;

#[derive(Serialize)]
pub struct DocumentMeta {
    pub id: String,
    pub title: String,
    pub content: String,
    pub stage: String,
    pub file_path: Option<String>,
    pub focus_mode: bool,
    pub created_at: String,
    pub updated_at: String,
    pub word_count: i32,
    pub excerpt: Option<String>,
    pub file_created_at: Option<String>,
}

#[derive(Serialize)]
pub struct WorkspaceMeta {
    pub path: String,
    pub is_valid: bool,
}

/// Where a window opens when nobody has said otherwise.
///
/// This used to take a JSON "workspace context" from the frontend and choose
/// between `Frontmatter/Personal` and `Frontmatter/Teams/<teamId>`. Teams are
/// not a thing the app has any more — a team is a repository, and a workspace
/// is a folder containing one — so every caller was passing `{"type":
/// "personal"}` and the branch could only produce one answer.
///
/// The parameter is gone rather than ignored. Left in place it would have been
/// a lie in three command signatures, and the next person to see it would have
/// reasonably assumed the app still had a notion of a team workspace.
pub fn default_local_folder() -> Result<std::path::PathBuf, String> {
    let home = dirs::home_dir().ok_or("Could not determine home directory")?;
    Ok(home.join("Frontmatter").join("Personal"))
}

fn app_config_dir() -> Result<std::path::PathBuf, String> {
    let dir = dirs::config_dir()
        .ok_or("Could not determine the application config directory")?
        .join("com.frontmatter.app");
    Ok(dir)
}

fn last_workspace_config_path() -> Result<std::path::PathBuf, String> {
    Ok(app_config_dir()?.join("config.json"))
}

fn migrate_legacy_last_workspace() {
    let Ok(dest) = last_workspace_config_path() else {
        return;
    };
    if dest.exists() {
        return;
    }
    let Ok(legacy_root) = default_local_folder() else {
        return;
    };
    let legacy = legacy_root.join(".app").join("config.json");
    if !legacy.exists() {
        return;
    }
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::copy(&legacy, &dest);
}

#[tauri::command]
pub async fn open_workspace(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: Option<String>,
) -> Result<Option<WorkspaceMeta>, String> {
    let resolved_path = if let Some(p) = path {
        std::path::PathBuf::from(p)
    } else {
        let folder = rfd::AsyncFileDialog::new()
            .set_title("Open Local Folder")
            .pick_folder()
            .await;
        match folder {
            Some(f) => f.path().to_path_buf(),
            None => return Ok(None),
        }
    };

    let app_dir = resolved_path.join(".app");
    if !app_dir.exists() {
        std::fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    }
    ensure_app_gitignore(&resolved_path);

    let db_path = app_dir.join("project.db");
    if !db_path.exists() {
        std::fs::File::create(&db_path).map_err(|e| e.to_string())?;
    }

    let db_url = format!("sqlite:{}", db_path.to_string_lossy());
    let conn_options =
        sqlx::sqlite::SqliteConnectOptions::from_str(&db_url).map_err(|e| e.to_string())?;
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(conn_options)
        .await
        .map_err(|e| e.to_string())?;

    crate::schema::migrate_database(&pool)
        .await
        .map_err(|e| e.to_string())?;

    let label = window.label().to_string();
    let path_str = resolved_path.to_string_lossy().to_string();
    let workspace_path_clone = resolved_path.clone();

    state.dbs.lock().await.insert(path_str.clone(), pool);
    let previous = state
        .window_workspaces
        .lock()
        .await
        .insert(label.clone(), path_str.clone());

    // Switching a window to another workspace used to leave the old one's
    // watcher and pool running for the rest of the session.
    if let Some(previous) = previous {
        if previous != path_str {
            crate::window_ops::release_workspace_if_unused(&app, &previous).await;
        }
    }

    let path_str_clone = path_str.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        let state = app_handle.state::<crate::AppState>();
        let db_guard = state.dbs.lock().await;
        if let Some(pool) = db_guard.get(&path_str_clone) {
            let pool = pool.clone();
            drop(db_guard);
            let indexer =
                crate::commands::indexer::WorkspaceIndexer::new(pool, workspace_path_clone);
            let _ = indexer.index_workspace().await;
            // Notify the frontend that reconciliation is done so it can refresh the document list
            let _ = app_handle.emit("workspace-reconciled", ());
        }
    });

    crate::watcher::start_workspace_watcher(app.clone(), resolved_path.clone());
    crate::fs_scope::allow_workspace(&app, &resolved_path)?;

    Ok(Some(WorkspaceMeta {
        path: path_str,
        is_valid: true,
    }))
}

#[tauri::command]
pub async fn get_documents(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DocumentMeta>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let path = match ws_guard.get(label) {
        Some(p) => p.clone(),
        None => return Ok(vec![]),
    };
    drop(ws_guard);
    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(&path) {
        Some(p) => p,
        None => return Ok(vec![]),
    };

    let rows = sqlx::query(
        "SELECT id, title, content, stage, file_path, focus_mode, created_at, updated_at, word_count, excerpt, file_created_at FROM documents ORDER BY updated_at DESC"
    ).fetch_all(pool).await.map_err(|e| e.to_string())?;

    Ok(rows
        .iter()
        .map(|row| DocumentMeta {
            id: row.get("id"),
            title: row.get("title"),
            content: row.get("content"),
            stage: row.get("stage"),
            file_path: row.get("file_path"),
            focus_mode: row.get::<i32, _>("focus_mode") != 0,
            created_at: row.get("created_at"),
            updated_at: row.get("updated_at"),
            word_count: row.get::<Option<i32>, _>("word_count").unwrap_or(0),
            excerpt: row.get("excerpt"),
            file_created_at: row.get("file_created_at"),
        })
        .collect())
}

#[tauri::command]
pub async fn get_last_workspace() -> Result<Option<String>, String> {
    migrate_legacy_last_workspace();
    let config_path = last_workspace_config_path()?;
    if !config_path.exists() {
        return Ok(None);
    }

    let content = tokio::fs::read_to_string(&config_path)
        .await
        .map_err(|e| e.to_string())?;
    let config: serde_json::Value =
        serde_json::from_str(&content).map_err(|_| "Invalid config".to_string())?;
    let last = config
        .get("last_workspace")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    if let Some(ref path) = last {
        // The old default workspace. Reopening it made every launch look like a
        // "Personal" folder the user never chose. Clear it once; opening that
        // folder later is a real choice and should stick.
        let already_cleared = config
            .get("legacy_personal_cleared")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if !already_cleared
            && default_local_folder().ok().as_deref() == Some(std::path::Path::new(path))
        {
            let mut next = config.clone();
            next["legacy_personal_cleared"] = serde_json::Value::Bool(true);
            if let Some(obj) = next.as_object_mut() {
                obj.remove("last_workspace");
            }
            let _ = tokio::fs::write(
                &config_path,
                serde_json::to_string_pretty(&next).unwrap_or_else(|_| "{}".into()),
            )
            .await;
            return Ok(None);
        }
        if std::path::Path::new(path).exists() {
            return Ok(last);
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn save_last_workspace(path: String) -> Result<(), String> {
    migrate_legacy_last_workspace();
    let config_path = last_workspace_config_path()?;
    if let Some(parent) = config_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut config: serde_json::Value = if config_path.exists() {
        let content = tokio::fs::read_to_string(&config_path)
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&content).unwrap_or(serde_json::json!({}))
    } else {
        serde_json::json!({})
    };

    config["last_workspace"] = serde_json::Value::String(path);
    tokio::fs::write(
        &config_path,
        serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?,
    )
    .await
    .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn get_window_workspace(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Option<String>, String> {
    let ws_guard = state.window_workspaces.lock().await;
    Ok(ws_guard.get(window.label()).cloned())
}

#[tauri::command]
pub async fn get_pending_import(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Option<crate::PendingImport>, String> {
    let mut imports_guard = state.pending_imports.lock().await;
    Ok(imports_guard.remove(window.label()))
}

const SANDBOX_RECORD_WORKFLOW_YAML: &str = r#"name: Record Sandboxes

on:
  workflow_dispatch:
    inputs:
      demo:
        description: Optional demo folder name to record
        required: false
        type: string
        default: ''

permissions:
  contents: write

jobs:
  record:
    uses: Frontmatter-app/frontmattercode/.github/workflows/record-sandbox.yml@main
    with:
      demo: ${{ inputs.demo }}
"#;

/// Ensures `.app/` is listed in `.gitignore` when the workspace lives inside a
/// git repository, so the local SQLite database is never committed by accident.
pub fn ensure_app_gitignore(workspace_path: &std::path::Path) {
    let mut dir = Some(workspace_path);
    let mut repo_root = None;
    while let Some(current) = dir {
        if current.join(".git").exists() {
            repo_root = Some(current);
            break;
        }
        dir = current.parent();
    }
    let Some(root) = repo_root else {
        return;
    };

    let ignore_path = root.join(".gitignore");
    let existing = std::fs::read_to_string(&ignore_path).unwrap_or_default();
    if existing.lines().any(|line| line.trim() == ".app/") {
        return;
    }

    let mut next = existing;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    next.push_str(".app/\n");
    let _ = std::fs::write(&ignore_path, next);
}

/// Writes `.github/workflows/record-sandbox.yml` inside a workspace directory.
#[tauri::command]
pub async fn setup_sandbox_record_workflow(workspace_path: String) -> Result<String, String> {
    let root = std::path::Path::new(&workspace_path);
    if !root.is_dir() {
        return Err("Workspace path is not a directory".to_string());
    }

    let workflow_dir = root.join(".github").join("workflows");
    std::fs::create_dir_all(&workflow_dir).map_err(|e| e.to_string())?;
    let workflow_file = workflow_dir.join("record-sandbox.yml");
    std::fs::write(&workflow_file, SANDBOX_RECORD_WORKFLOW_YAML).map_err(|e| e.to_string())?;
    Ok(workflow_file.to_string_lossy().to_string())
}
