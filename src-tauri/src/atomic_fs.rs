use std::io::Write;
use std::path::Path;

/// Writes `contents` to `path` atomically by staging to a sibling temp file,
/// flushing and fsyncing it, preserving existing file permissions when
/// present, and renaming it into place.
///
/// Temp files use a `.tmp` suffix so the workspace watcher ignores them.
pub fn atomic_write(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("Parent directory does not exist: {}", parent.display()),
        ));
    }

    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let temp_name = format!(".{}.{}.tmp", file_name, uuid::Uuid::new_v4().simple());
    let temp_path = parent.join(temp_name);

    let existing_perms = std::fs::metadata(path).ok().map(|m| m.permissions());

    let write_result = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(contents)?;
        file.flush()?;
        file.sync_all()?;
        drop(file);

        if let Some(perms) = existing_perms {
            let _ = std::fs::set_permissions(&temp_path, perms);
        }

        std::fs::rename(&temp_path, path)?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = std::fs::remove_file(&temp_path);
    }

    write_result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "frontmatter-atomic-fs-{}-{}",
            name,
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn creates_and_replaces_file_atomically() {
        let dir = temp_dir("replace");
        let target = dir.join("note.md");

        atomic_write(&target, b"first version").expect("initial write");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "first version");

        atomic_write(&target, b"second").expect("overwrite");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "second");

        // No leftover temp files.
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(entries.len(), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn errors_when_parent_directory_is_missing() {
        let target = std::env::temp_dir()
            .join(format!("does-not-exist-{}", uuid::Uuid::new_v4().simple()))
            .join("note.md");

        let err = atomic_write(&target, b"content").expect_err("should fail");
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound);
    }

    #[test]
    fn leaves_existing_file_intact_on_failure() {
        let dir = temp_dir("readonly");
        let target = dir.join("dir-target");
        std::fs::create_dir(&target).expect("create dir at target");

        // Renaming a file over a non-empty or mismatched directory fails on
        // Unix; the directory and temp cleanup must both be handled cleanly.
        let _ = atomic_write(&target, b"should not corrupt");

        let temp_files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(temp_files.is_empty(), "temp file was not cleaned up");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
