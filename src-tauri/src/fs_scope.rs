//! Limit webview filesystem access to the open workspace.
//!
//! The migrated capability used to allow `$HOME/**`, including dotfiles. A
//! compromised preview could then read `~/.ssh` and `~/.aws`. The static scope
//! is now empty of home-directory globs; opening a workspace grants that
//! directory at runtime.

use std::path::Path;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

pub fn allow_workspace(app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    app.fs_scope()
        .allow_directory(path, true)
        .map_err(|error| format!("Could not allow workspace filesystem access: {error}"))?;
    app.asset_protocol_scope()
        .allow_directory(path, true)
        .map_err(|error| format!("Could not allow workspace asset access: {error}"))?;
    Ok(())
}
