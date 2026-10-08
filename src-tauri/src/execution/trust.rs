//! Which workspaces are allowed to run code.
//!
//! Running a block executes arbitrary code as the user, and in a shared room
//! anyone with write access can put a block into the document. There was no
//! confirmation anywhere in that path.
//!
//! The record lives in the application's own data directory, deliberately not
//! in the workspace or its database: a workspace that could mark itself trusted
//! would not be a trust boundary at all.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "trusted-workspaces.json";

#[derive(Debug, Default, Serialize, Deserialize)]
struct TrustFile {
    trusted: BTreeSet<String>,
}

fn app_data_root() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        dirs::home_dir().map(|home| home.join("Library").join("Application Support"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        dirs::config_dir()
    }
}

/// Overridable so tests never touch the real store.
fn store_path() -> Result<PathBuf, String> {
    if let Some(override_dir) = std::env::var_os("FRONTMATTER_TRUST_DIR") {
        return Ok(PathBuf::from(override_dir).join(FILE_NAME));
    }

    let root = app_data_root().ok_or("No application data directory")?;
    Ok(root.join("app.frontmatter").join(FILE_NAME))
}

/// The comparable form of a workspace path.
///
/// Canonicalised where possible so `/tmp/ws`, `/tmp/ws/` and a path reached
/// through a symlink are one entry rather than three.
fn key_for(workspace: &str) -> String {
    let path = Path::new(workspace);
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

fn load() -> TrustFile {
    let Ok(path) = store_path() else { return TrustFile::default() };
    let Ok(raw) = std::fs::read_to_string(&path) else { return TrustFile::default() };
    // A corrupted store must fail closed — nothing trusted — never open.
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save(file: &TrustFile) -> Result<(), String> {
    let path = store_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create {parent:?}: {e}"))?;
    }
    let body = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("Failed to record workspace trust: {e}"))
}

pub fn is_trusted(workspace: &str) -> bool {
    if workspace.trim().is_empty() {
        return false;
    }
    load().trusted.contains(&key_for(workspace))
}

pub fn trust(workspace: &str) -> Result<(), String> {
    if workspace.trim().is_empty() {
        return Err("No workspace open".to_string());
    }
    let mut file = load();
    file.trusted.insert(key_for(workspace));
    save(&file)
}

pub fn revoke(workspace: &str) -> Result<(), String> {
    let mut file = load();
    file.trusted.remove(&key_for(workspace));
    save(&file)
}

pub fn list() -> Vec<String> {
    load().trusted.into_iter().collect()
}

/// The refusal `execute_block` returns for an untrusted workspace.
///
/// A stable prefix so the frontend can recognise it and offer the prompt,
/// rather than string-matching prose.
pub const UNTRUSTED_ERROR: &str = "WORKSPACE_NOT_TRUSTED";

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    // The store path comes from a process-wide env var, so these cannot overlap.
    static GUARD: Mutex<()> = Mutex::new(());

    struct Scratch {
        dir: PathBuf,
        _lock: std::sync::MutexGuard<'static, ()>,
    }

    impl Scratch {
        fn new(name: &str) -> Self {
            let lock = GUARD.lock().unwrap_or_else(|e| e.into_inner());
            let dir = std::env::temp_dir().join(format!("fm-trust-{name}"));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            std::env::set_var("FRONTMATTER_TRUST_DIR", &dir);
            Scratch { dir, _lock: lock }
        }

        /// A real directory to stand in for a workspace.
        fn workspace(&self, name: &str) -> String {
            let path = self.dir.join(name);
            std::fs::create_dir_all(&path).unwrap();
            path.to_string_lossy().into_owned()
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            std::env::remove_var("FRONTMATTER_TRUST_DIR");
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn a_workspace_starts_untrusted() {
        let scratch = Scratch::new("default-deny");
        let ws = scratch.workspace("project");

        assert!(!is_trusted(&ws), "trust must be opt-in");
    }

    #[test]
    fn trusting_a_workspace_persists_across_reads() {
        let scratch = Scratch::new("persist");
        let ws = scratch.workspace("project");

        trust(&ws).unwrap();

        assert!(is_trusted(&ws));
        assert_eq!(list(), vec![key_for(&ws)]);
    }

    #[test]
    fn trust_is_per_workspace_and_does_not_leak_to_siblings() {
        let scratch = Scratch::new("isolation");
        let trusted = scratch.workspace("trusted");
        let other = scratch.workspace("other");

        trust(&trusted).unwrap();

        assert!(is_trusted(&trusted));
        assert!(!is_trusted(&other), "trusting one workspace trusted another");
    }

    #[test]
    fn trust_can_be_revoked() {
        let scratch = Scratch::new("revoke");
        let ws = scratch.workspace("project");

        trust(&ws).unwrap();
        revoke(&ws).unwrap();

        assert!(!is_trusted(&ws));
        assert!(list().is_empty());
    }

    #[test]
    fn a_trailing_separator_names_the_same_workspace() {
        let scratch = Scratch::new("normalise");
        let ws = scratch.workspace("project");

        trust(&ws).unwrap();

        assert!(is_trusted(&format!("{ws}/")));
    }

    #[test]
    fn trusting_the_same_workspace_twice_records_it_once() {
        let scratch = Scratch::new("idempotent");
        let ws = scratch.workspace("project");

        trust(&ws).unwrap();
        trust(&ws).unwrap();

        assert_eq!(list().len(), 1);
    }

    #[test]
    fn an_empty_workspace_is_never_trusted() {
        let _scratch = Scratch::new("empty");

        assert!(!is_trusted(""));
        assert!(!is_trusted("   "));
        assert!(trust("").is_err());
    }

    #[test]
    fn a_corrupted_store_fails_closed() {
        let scratch = Scratch::new("corrupt");
        let ws = scratch.workspace("project");
        trust(&ws).unwrap();

        std::fs::write(scratch.dir.join(FILE_NAME), "{ not json").unwrap();

        assert!(!is_trusted(&ws), "unreadable trust data must not grant trust");
    }

    #[test]
    fn the_store_lives_outside_the_workspace_it_describes() {
        let scratch = Scratch::new("location");
        let ws = scratch.workspace("project");
        trust(&ws).unwrap();

        let store = store_path().unwrap();
        assert!(
            !store.starts_with(&ws),
            "a workspace must not be able to declare itself trusted"
        );
        assert!(store.exists());
    }
}
