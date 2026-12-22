use super::workspace::DocumentMeta;
use sqlx::Row;

async fn get_pool(
    window: &tauri::Window,
    state: &tauri::State<'_, crate::AppState>,
) -> Result<(sqlx::SqlitePool, String), String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let ws_path = ws_guard.get(label).ok_or("No workspace open")?.clone();
    drop(ws_guard);
    let db_guard = state.dbs.lock().await;
    let pool = db_guard.get(&ws_path).cloned().ok_or("No database pool")?;
    Ok((pool, ws_path))
}

fn decode_text_file(bytes: &[u8]) -> Result<String, String> {
    if bytes.contains(&0) {
        return Err(
            "This file appears to be binary and cannot be opened in the editor.".to_string(),
        );
    }
    String::from_utf8(bytes.to_vec()).map_err(|_| {
        "This file uses an unsupported text encoding and cannot be opened in the editor."
            .to_string()
    })
}

fn read_text_file(file_path: &str) -> Result<String, String> {
    let bytes = std::fs::read(file_path).map_err(|e| format!("Failed to read file: {}", e))?;
    decode_text_file(&bytes)
}

#[tauri::command]
pub async fn open_or_import_file(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    file_path: String,
) -> Result<DocumentMeta, String> {
    let (pool, _) = get_pool(&window, &state).await?;

    let row = sqlx::query("SELECT id, title, content, stage, file_path, focus_mode, created_at, updated_at, word_count, excerpt, file_created_at FROM documents WHERE file_path = ?")
        .bind(&file_path).fetch_optional(&pool).await.map_err(|e| e.to_string())?;

    if let Some(r) = row {
        let id: String = r.get("id");
        let title: String = r.get("title");
        let db_content: String = r.get("content");
        let stage: String = r.get("stage");
        let focus_mode: i32 = r.get("focus_mode");
        let created_at: String = r.get("created_at");

        let disk_content = std::fs::read_to_string(&file_path).unwrap_or(db_content.clone());
        let updated_content = if db_content.starts_with('{') {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&db_content) {
                let mut new_val = parsed;
                new_val["markdown"] = serde_json::Value::String(disk_content);
                new_val.to_string()
            } else {
                serde_json::json!({"markdown": disk_content, "draft": ""}).to_string()
            }
        } else {
            disk_content
        };

        let now = chrono::Utc::now().to_rfc3339();
        let _ = sqlx::query("UPDATE documents SET content = ?, updated_at = ? WHERE id = ?")
            .bind(&updated_content)
            .bind(&now)
            .bind(&id)
            .execute(&pool)
            .await;

        return Ok(DocumentMeta {
            id,
            title,
            content: updated_content,
            stage,
            file_path: Some(file_path),
            focus_mode: focus_mode != 0,
            created_at,
            updated_at: now,
            word_count: 0,
            excerpt: None,
            file_created_at: None,
        });
    }

    let metadata_path = std::path::Path::new(&file_path);
    let title = metadata_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled".to_string());
    let title = if title.to_lowercase().ends_with(".md") {
        title[..title.len() - 3].to_string()
    } else {
        title
    };

    let markdown_content = read_text_file(&file_path)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let stage = "write".to_string();
    let now = chrono::Utc::now().to_rfc3339();
    let content = serde_json::json!({"markdown": markdown_content, "draft": ""}).to_string();

    sqlx::query("INSERT INTO documents (id, title, content, stage, file_path, focus_mode, word_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)")
        .bind(&id).bind(&title).bind(&content).bind(&stage).bind(Some(&file_path))
        .bind(&now).bind(&now).execute(&pool).await.map_err(|e| e.to_string())?;

    Ok(DocumentMeta {
        id,
        title,
        content,
        stage,
        file_path: Some(file_path),
        focus_mode: false,
        created_at: now.clone(),
        updated_at: now,
        word_count: 0,
        excerpt: None,
        file_created_at: None,
    })
}

#[tauri::command]
pub async fn create_file_on_disk(parent_dir: String, name: String) -> Result<String, String> {
    let full_path = std::path::Path::new(&parent_dir).join(&name);
    if full_path.exists() {
        return Err("File already exists".to_string());
    }
    std::fs::write(&full_path, "").map_err(|e| e.to_string())?;
    Ok(full_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn create_directory_on_disk(parent_dir: String, name: String) -> Result<String, String> {
    let full_path = std::path::Path::new(&parent_dir).join(&name);
    if full_path.exists() {
        return Err("Directory already exists".to_string());
    }
    std::fs::create_dir_all(&full_path).map_err(|e| e.to_string())?;
    Ok(full_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn delete_file_or_dir_on_disk(path: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if !target.exists() {
        return Err("Target does not exist".to_string());
    }
    if target.is_dir() {
        std::fs::remove_dir_all(target).map_err(|e| e.to_string())?;
    } else {
        std::fs::remove_file(target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn move_or_rename_on_disk(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let old = std::path::Path::new(&old_path);
    let new = std::path::Path::new(&new_path);
    if !old.exists() {
        return Err("Source path does not exist".to_string());
    }
    if new.exists() {
        return Err("Destination path already exists".to_string());
    }

    std::fs::rename(old, new).map_err(|e| e.to_string())?;

    let (pool, _) = if let Ok(val) = get_pool(&window, &state).await {
        val
    } else {
        return Ok(());
    };

    if old.is_dir() {
        let prefix_old = format!("{}/", old_path);
        let prefix_new = format!("{}/", new_path);
        let rows = sqlx::query("SELECT id, file_path, title FROM documents")
            .fetch_all(&pool)
            .await
            .map_err(|e| e.to_string())?;

        for row in rows {
            let id: String = row.get("id");
            if let Some(fp) = row.get::<Option<String>, _>("file_path") {
                if fp == old_path {
                    let raw_name = new
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let nt = if raw_name.to_lowercase().ends_with(".md") {
                        raw_name[..raw_name.len() - 3].to_string()
                    } else {
                        raw_name
                    };
                    let _ =
                        sqlx::query("UPDATE documents SET file_path = ?, title = ? WHERE id = ?")
                            .bind(&new_path)
                            .bind(&nt)
                            .bind(&id)
                            .execute(&pool)
                            .await;
                } else if fp.starts_with(&prefix_old) {
                    let _ = sqlx::query("UPDATE documents SET file_path = ? WHERE id = ?")
                        .bind(fp.replace(&prefix_old, &prefix_new))
                        .bind(&id)
                        .execute(&pool)
                        .await;
                }
            }
        }
    } else {
        let raw_name = new
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let nt = if raw_name.to_lowercase().ends_with(".md") {
            raw_name[..raw_name.len() - 3].to_string()
        } else {
            raw_name
        };
        let _ = sqlx::query("UPDATE documents SET file_path = ?, title = ? WHERE file_path = ?")
            .bind(&new_path)
            .bind(&nt)
            .bind(&old_path)
            .execute(&pool)
            .await;
    }

    Ok(())
}

fn validate_asset_file_name(file_name: &str) -> Result<(), String> {
    if file_name.is_empty()
        || file_name == "."
        || file_name == ".."
        || file_name.contains('/')
        || file_name.contains('\\')
    {
        return Err("Invalid asset file name.".to_string());
    }
    let mut components = std::path::Path::new(file_name).components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(()),
        _ => Err("Invalid asset file name.".to_string()),
    }
}

fn write_asset_in_workspace(
    workspace_root: &std::path::Path,
    doc_dir: &std::path::Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<std::path::PathBuf, String> {
    validate_asset_file_name(file_name)?;

    let canonical_ws = std::fs::canonicalize(workspace_root)
        .map_err(|e| format!("Failed to resolve workspace directory: {e}"))?;
    let canonical_doc = std::fs::canonicalize(doc_dir)
        .map_err(|e| format!("Failed to resolve document directory: {e}"))?;

    if !canonical_doc.starts_with(&canonical_ws) {
        return Err("Asset destination is outside the open workspace.".to_string());
    }

    let assets_dir = canonical_doc.join(".assets").join("imgs");
    std::fs::create_dir_all(&assets_dir)
        .map_err(|e| format!("Failed to create assets directory: {e}"))?;

    let canonical_assets = std::fs::canonicalize(&assets_dir)
        .map_err(|e| format!("Failed to resolve assets directory: {e}"))?;
    if !canonical_assets.starts_with(&canonical_ws) {
        return Err("Assets directory resolves outside the open workspace.".to_string());
    }

    let target = canonical_assets.join(file_name);
    if !target.exists() {
        crate::atomic_fs::atomic_write(&target, bytes)
            .map_err(|e| format!("Failed to write asset file: {e}"))?;
    }

    Ok(target)
}

#[tauri::command]
pub async fn write_asset(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    doc_dir: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let ws_path = {
        let ws_guard = state.window_workspaces.lock().await;
        ws_guard
            .get(window.label())
            .cloned()
            .ok_or_else(|| "No workspace open".to_string())?
    };

    write_asset_in_workspace(
        std::path::Path::new(&ws_path),
        std::path::Path::new(&doc_dir),
        &file_name,
        &bytes,
    )
    .map(|path| path.to_string_lossy().to_string())
}

fn resolve_sandbox_dir(
    workspace_root: &std::path::Path,
    doc_dir: &str,
    folder: &str,
) -> Result<std::path::PathBuf, String> {
    let base = if doc_dir.trim().is_empty() {
        workspace_root.to_path_buf()
    } else {
        let candidate = std::path::Path::new(doc_dir);
        if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            workspace_root.join(candidate)
        }
    };

    let rel = std::path::Path::new(folder);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::Prefix(_)
                    | std::path::Component::RootDir
            )
        })
    {
        return Err("Invalid sandbox folder path".to_string());
    }

    let ws_canon = std::fs::canonicalize(workspace_root).map_err(|e| e.to_string())?;
    let base_canon = std::fs::canonicalize(&base).map_err(|e| e.to_string())?;
    if !base_canon.starts_with(&ws_canon) {
        return Err("Sandbox base directory is outside the open workspace".to_string());
    }

    Ok(base_canon.join(rel))
}

fn validate_sandbox_filename(file_name: &str) -> Result<&str, String> {
    let rel = std::path::Path::new(file_name);
    if file_name.trim().is_empty()
        || rel.is_absolute()
        || rel.components().count() != 1
        || !matches!(
            rel.components().next(),
            Some(std::path::Component::Normal(_))
        )
    {
        return Err("Invalid sandbox file name".to_string());
    }
    Ok(file_name)
}

async fn workspace_root_for_window(
    window: &tauri::Window,
    state: &tauri::State<'_, crate::AppState>,
) -> Result<String, String> {
    let ws_guard = state.window_workspaces.lock().await;
    ws_guard
        .get(window.label())
        .cloned()
        .ok_or_else(|| "No workspace open".to_string())
}

#[tauri::command]
pub async fn sandbox_folder_exists(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    doc_dir: String,
    folder: String,
) -> Result<bool, String> {
    let ws_path = workspace_root_for_window(&window, &state).await?;
    let target = resolve_sandbox_dir(std::path::Path::new(&ws_path), &doc_dir, &folder)?;
    Ok(target.is_dir())
}

#[tauri::command]
pub async fn sandbox_read_folder(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    doc_dir: String,
    folder: String,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    let ws_path = workspace_root_for_window(&window, &state).await?;
    let target = resolve_sandbox_dir(std::path::Path::new(&ws_path), &doc_dir, &folder)?;
    let mut files = std::collections::BTreeMap::new();
    let entries = std::fs::read_dir(&target).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if let Ok(content) = std::fs::read_to_string(&path) {
            files.insert(name.to_string(), content);
        }
    }
    Ok(files)
}

#[tauri::command]
pub async fn sandbox_write_file(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    doc_dir: String,
    folder: String,
    file_name: String,
    content: String,
) -> Result<(), String> {
    let ws_path = workspace_root_for_window(&window, &state).await?;
    let target = resolve_sandbox_dir(std::path::Path::new(&ws_path), &doc_dir, &folder)?;
    let safe_name = validate_sandbox_filename(&file_name)?;
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    std::fs::write(target.join(safe_name), content).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
pub struct AssetDirEntry {
    pub name: String,
    pub is_file: bool,
    pub is_dir: bool,
    pub size: u64,
    pub mtime_ms: i64,
}

fn canonicalize_with_missing_tail(path: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let mut existing = path;
    let mut tail: Vec<&std::ffi::OsStr> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            return Err("Path does not have an existing ancestor".to_string());
        };
        tail.push(name);
        let Some(parent) = existing.parent() else {
            return Err("Path does not have an existing ancestor".to_string());
        };
        existing = parent;
    }
    let mut canon = std::fs::canonicalize(existing).map_err(|e| e.to_string())?;
    for part in tail.into_iter().rev() {
        canon.push(part);
    }
    Ok(canon)
}

async fn ensure_asset_path_allowed(
    app: &tauri::AppHandle,
    window: &tauri::Window,
    state: &tauri::State<'_, crate::AppState>,
    raw_path: &str,
) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let candidate = std::path::Path::new(raw_path);
    let target = canonicalize_with_missing_tail(candidate)?;

    if let Ok(ws_path) = workspace_root_for_window(window, state).await {
        if let Ok(ws_canon) = std::fs::canonicalize(ws_path) {
            if target.starts_with(&ws_canon) {
                return Ok(target);
            }
        }
    }

    if let Ok(cache_dir) = app.path().app_cache_dir() {
        if let Ok(cache_canon) = canonicalize_with_missing_tail(&cache_dir) {
            if target.starts_with(&cache_canon) {
                return Ok(target);
            }
        }
    }

    Err("Asset path is outside the open workspace and app cache".to_string())
}

#[tauri::command]
pub async fn asset_exists(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: String,
) -> Result<bool, String> {
    let target = ensure_asset_path_allowed(&app, &window, &state, &path).await?;
    Ok(target.exists())
}

#[tauri::command]
pub async fn asset_read_bytes(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: String,
) -> Result<Vec<u8>, String> {
    let target = ensure_asset_path_allowed(&app, &window, &state, &path).await?;
    std::fs::read(&target).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asset_write_bytes(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let target = ensure_asset_path_allowed(&app, &window, &state, &path).await?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&target, bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asset_remove_file(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: String,
) -> Result<(), String> {
    let target = ensure_asset_path_allowed(&app, &window, &state, &path).await?;
    if target.is_file() {
        std::fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn asset_rename(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    from: String,
    to: String,
) -> Result<(), String> {
    let src = ensure_asset_path_allowed(&app, &window, &state, &from).await?;
    let dst = ensure_asset_path_allowed(&app, &window, &state, &to).await?;
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&src, &dst).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asset_read_dir(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    path: String,
) -> Result<Vec<AssetDirEntry>, String> {
    let target = ensure_asset_path_allowed(&app, &window, &state, &path).await?;
    let entries = std::fs::read_dir(&target).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let entry_path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(AssetDirEntry {
            name: name.to_string(),
            is_file: meta.is_file(),
            is_dir: meta.is_dir(),
            size: meta.len(),
            mtime_ms,
        });
    }
    Ok(out)
}

fn find_node_binary() -> Option<std::path::PathBuf> {
    if let Ok(output) = std::process::Command::new("node").arg("-v").output() {
        if output.status.success() {
            return Some(std::path::PathBuf::from("node"));
        }
    }
    #[cfg(unix)]
    {
        if let Ok(home) = std::env::var("HOME") {
            let nvm_dir = std::path::Path::new(&home).join(".nvm/versions/node");
            if let Ok(entries) = std::fs::read_dir(nvm_dir) {
                let mut candidates: Vec<std::path::PathBuf> = entries
                    .flatten()
                    .map(|e| e.path().join("bin/node"))
                    .filter(|p| p.is_file())
                    .collect();
                candidates.sort();
                if let Some(latest) = candidates.pop() {
                    return Some(latest);
                }
            }
        }
        for fallback in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] {
            let p = std::path::Path::new(fallback);
            if p.is_file() {
                return Some(p.to_path_buf());
            }
        }
    }
    None
}

fn find_recorder_script(workspace_root: &std::path::Path) -> Option<std::path::PathBuf> {
    let local_ws = workspace_root.join("scripts/record-demos.ts");
    if local_ws.is_file() {
        return Some(local_ws);
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        for candidate in [
            "Documents/codeframe/scripts/record-demos.ts",
            "Documents/frontmattercode/scripts/record-demos.ts",
        ] {
            let p = std::path::Path::new(&home).join(candidate);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

#[tauri::command]
pub async fn record_sandbox_locally(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    doc_dir: String,
    folder: String,
    browser: Option<String>,
    executable: Option<String>,
    flags: Option<Vec<String>>,
) -> Result<String, String> {
    let ws_path = workspace_root_for_window(&window, &state).await?;
    let ws_root = std::path::Path::new(&ws_path);
    let demo_dir = resolve_sandbox_dir(ws_root, &doc_dir, &folder)?;
    if !demo_dir.is_dir() {
        return Err(format!("Demo folder does not exist: {}", folder));
    }

    let node = find_node_binary().ok_or_else(|| {
        "Node.js was not found. Install Node.js 22+ to record demos locally.".to_string()
    })?;
    let script = find_recorder_script(ws_root).ok_or_else(|| {
        "Recorder script (scripts/record-demos.ts) was not found. Clone Frontmatter-app/frontmattercode or use Record on GitHub Actions.".to_string()
    })?;
    let script_root = script
        .parent()
        .and_then(|p| p.parent())
        .ok_or_else(|| "Invalid recorder script path".to_string())?
        .to_path_buf();

    let examples_parent = demo_dir.parent().unwrap_or(ws_root);
    let examples_dir_name = examples_parent
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("examples");
    let target_dir = examples_parent.parent().unwrap_or(ws_root).to_path_buf();
    let demo_id = demo_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&folder)
        .to_string();

    // Ensure record-demos.ts knows where demos live when the folder isn't named `examples/`.
    let cfg_path = target_dir.join("codeframe.config.json");
    if examples_dir_name != "examples" && !cfg_path.exists() {
        let cfg = serde_json::json!({
            "examplesDir": examples_dir_name,
            "recordingsDir": examples_dir_name,
        });
        std::fs::write(&cfg_path, format!("{}\n", cfg)).map_err(|e| e.to_string())?;
    }

    let mut args = vec![
        "--experimental-strip-types".to_string(),
        script.to_string_lossy().to_string(),
        format!("--dir={}", target_dir.to_string_lossy()),
        "--mode=videos".to_string(),
        "--all".to_string(),
    ];

    if let Some(b) = browser.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        match b {
            "chromium" | "firefox" | "webkit" => args.push(format!("--browser={}", b)),
            "firefox-nightly" => args.push("--browser=firefox".to_string()),
            other => args.push(format!("--channel={}", other)),
        }
    }
    if let Some(exe) = executable
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push(format!("--executable={}", exe));
    }
    if let Some(flag_list) = flags {
        for flag in flag_list {
            let trimmed = flag.trim();
            if !trimmed.is_empty() {
                args.push(format!("--flag={}", trimmed));
            }
        }
    }
    args.push(demo_id.clone());

    let output = tokio::task::spawn_blocking(move || {
        std::process::Command::new(node)
            .current_dir(script_root)
            .args(&args)
            .output()
    })
    .await
    .map_err(|e| format!("Failed to join recorder task: {}", e))?
    .map_err(|e| format!("Failed to launch recorder: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let details = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("Recorder exited with status {}", output.status)
        };
        return Err(details);
    }

    if stdout.contains("No examples matched") {
        return Err(stdout);
    }

    Ok(format!("Recorded {} successfully.", demo_id))
}

#[tauri::command]
pub fn reveal_in_folder(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Err("Path does not exist".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .args(&["/select,", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let parent = p.parent().unwrap_or(p);
        std::process::Command::new("xdg-open")
            .arg(parent.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{decode_text_file, write_asset_in_workspace};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "frontmatter-file-ops-{}-{}",
            name,
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn decodes_valid_utf8_text() {
        let text = decode_text_file(b"# Hello\nworld").unwrap();
        assert_eq!(text, "# Hello\nworld");
    }

    #[test]
    fn rejects_binary_with_null_bytes() {
        let err = decode_text_file(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR").unwrap_err();
        assert!(err.contains("binary"));
    }

    #[test]
    fn rejects_invalid_utf8_sequences() {
        let err = decode_text_file(&[0xff, 0xfe, 0xfd]).unwrap_err();
        assert!(err.contains("encoding"));
    }

    #[test]
    fn writes_asset_into_hidden_assets_dir_inside_workspace() {
        let ws = temp_dir("asset-ok");
        let doc_dir = ws.join("guide");
        std::fs::create_dir_all(&doc_dir).unwrap();

        let written = write_asset_in_workspace(&ws, &doc_dir, "diagram-abc123.webp", b"img")
            .expect("should write asset");
        assert!(written.ends_with(".assets/imgs/diagram-abc123.webp"));
        assert_eq!(std::fs::read(&written).unwrap(), b"img");

        // Content-addressed assets are immutable; second call keeps original bytes.
        let second = write_asset_in_workspace(&ws, &doc_dir, "diagram-abc123.webp", b"other")
            .expect("should succeed idempotently");
        assert_eq!(second, written);
        assert_eq!(std::fs::read(&written).unwrap(), b"img");

        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn rejects_asset_outside_workspace() {
        let ws = temp_dir("asset-ws");
        let outside = temp_dir("asset-outside");

        let err = write_asset_in_workspace(&ws, &outside, "img.webp", b"img").unwrap_err();
        assert!(err.contains("outside"));

        let _ = std::fs::remove_dir_all(&ws);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn rejects_path_traversal_in_asset_file_name() {
        let ws = temp_dir("asset-traversal");

        for bad in [
            "",
            ".",
            "..",
            "../escape.webp",
            "sub/img.webp",
            "sub\\img.webp",
        ] {
            let err = write_asset_in_workspace(&ws, &ws, bad, b"img").unwrap_err();
            assert!(
                err.contains("Invalid"),
                "expected error for {bad:?}, got {err}"
            );
        }

        let _ = std::fs::remove_dir_all(&ws);
    }
}
