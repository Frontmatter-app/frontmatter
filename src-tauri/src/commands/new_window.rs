use tauri::{Manager, WebviewUrl};

#[tauri::command]
pub async fn open_file_in_new_window_command(
    app: tauri::AppHandle,
    workspace_path: String,
    file_path: String,
) -> Result<(), String> {
    let workspace_path_buf = std::path::PathBuf::from(&workspace_path);
    let file_path_buf = std::path::PathBuf::from(&file_path);
    let name = file_path_buf
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled.md".to_string());
    let content = std::fs::read_to_string(&file_path_buf).unwrap_or_default();
    let label = format!("win_{}", uuid::Uuid::new_v4().simple());

    let _pool = crate::window_ops::init_workspace_db(&workspace_path_buf, &label, &app).await?;
    crate::fs_scope::allow_workspace(&app, &workspace_path_buf)?;
    app.state::<crate::AppState>()
        .pending_imports
        .lock()
        .await
        .insert(
            label.clone(),
            crate::PendingImport {
                path: file_path,
                name,
                content,
            },
        );
    crate::watcher::start_workspace_watcher(app.clone(), workspace_path_buf);

    let _win = crate::window_ops::build_window(&app, &label, WebviewUrl::App("index.html".into()))?;
    Ok(())
}
