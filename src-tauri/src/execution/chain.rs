//! `chain=` / `continue_of` — running a block with its ancestors' source
//! prepended.
//!
//! This predates sessions and approximates them by re-executing everything the
//! block continues from. It stays for the script engine, which has nowhere to
//! keep state; `session=` is the better answer wherever a kernel is available.

use sqlx::Row;
use std::collections::HashSet;
use std::path::PathBuf;

use super::languages::Comment;

/// Splices an ancestor prefix into a block's own source.
///
/// The separator used to be written as `# --- continuation of X ---`
/// regardless of language, which is a syntax error in JavaScript, C, Rust, Go
/// and everything else that does not comment with `#`. It now comes from the
/// language's own comment syntax.
pub fn splice(
    code: &str,
    prefix: &str,
    ancestor_name: &str,
    comment: Comment,
    before_line: Option<i32>,
    after_line: Option<i32>,
) -> String {
    let lines: Vec<&str> = code.lines().collect();
    let total = lines.len();

    let pos = if let Some(n) = before_line {
        ((n - 1).max(0) as usize).min(total)
    } else if let Some(n) = after_line {
        (n.max(0) as usize).min(total)
    } else {
        0
    };

    let head = if pos > 0 { format!("{}\n", lines[..pos].join("\n")) } else { String::new() };
    let tail = if pos < total { lines[pos..].join("\n") } else { String::new() };
    let separator = comment.wrap(&format!("--- continuation of {ancestor_name} ---"));

    format!("{head}{prefix}{separator}\n{tail}")
}

/// Resolves a `chain=` value, which may be a UUID or a block's `id=` attribute.
pub async fn resolve_object_by_id(
    pool: &sqlx::SqlitePool,
    id_val: &str,
) -> Result<Option<(String, String)>, String> {
    if id_val.trim().is_empty() {
        return Ok(None);
    }

    let by_uuid = sqlx::query("SELECT uuid, object_type FROM objects WHERE uuid = ? LIMIT 1")
        .bind(id_val)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;

    if let Some(row) = by_uuid {
        return Ok(Some((row.get("uuid"), row.get("object_type"))));
    }

    let pattern = format!(
        "%\"id\":\"{}\"%",
        id_val.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
    );
    let by_id = sqlx::query(
        "SELECT uuid, object_type FROM objects \
         WHERE object_type LIKE ? ESCAPE '\\' \
         ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(&pattern)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(by_id.map(|row| (row.get("uuid"), row.get("object_type"))))
}

/// Walks a block's ancestors oldest-first, guarding against cycles.
pub async fn ancestry(
    pool: &sqlx::SqlitePool,
    start_uuid: String,
    start_type: String,
) -> Result<Vec<String>, String> {
    let mut chain = Vec::new();
    let mut visited = HashSet::new();
    let mut current = (start_uuid, start_type);

    loop {
        if !visited.insert(current.0.clone()) {
            break;
        }
        chain.push(current.0.clone());

        let parent = serde_json::from_str::<serde_json::Value>(&current.1)
            .ok()
            .and_then(|v| v.get("continue_of").and_then(|c| c.as_str()).map(str::to_string))
            .filter(|s| !s.trim().is_empty());

        let Some(parent) = parent else { break };
        match resolve_object_by_id(pool, &parent).await? {
            Some(next) => current = next,
            // A dangling anchor ends the chain rather than failing the run.
            None => break,
        }
    }

    chain.reverse();
    Ok(chain)
}

/// Reads a block's source back out of its document, fences stripped.
pub async fn source_of(
    pool: &sqlx::SqlitePool,
    workspace_path: &str,
    object_uuid: &str,
) -> Result<String, String> {
    let row = sqlx::query(
        "SELECT document_path, start_line, end_line, object_type FROM objects WHERE uuid = ? LIMIT 1",
    )
    .bind(object_uuid)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?
    .ok_or("Source block not found in database")?;

    let doc_path: String = row.get("document_path");
    let start_line: i32 = row.get("start_line");
    let end_line: i32 = row.get("end_line");
    let object_type_str: String = row.get("object_type");

    let abs_path = PathBuf::from(workspace_path).join(&doc_path);
    let content = std::fs::read_to_string(&abs_path)
        .map_err(|e| format!("Failed to read source file {doc_path}: {e}"))?;

    Ok(extract_block(&content, start_line, end_line, object_type_str.contains("CodeBlock")))
}

/// Slices a block out of its document, dropping the fence lines for code.
pub fn extract_block(content: &str, start_line: i32, end_line: i32, is_code: bool) -> String {
    let lines: Vec<&str> = content.lines().collect();
    let start = ((start_line.max(1) - 1) as usize).min(lines.len());
    let end = (end_line.max(0) as usize).min(lines.len());

    if start >= end {
        return String::new();
    }

    if is_code {
        // The first and last lines are the ``` fences.
        if end - start > 2 { lines[start + 1..end - 1].join("\n") } else { String::new() }
    } else {
        lines[start..end].join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::languages::lookup;
    use sqlx::sqlite::SqlitePoolOptions;

    fn comment_for(language: &str) -> Comment {
        lookup(language).unwrap().comment
    }

    #[test]
    fn the_separator_uses_the_languages_own_comment_syntax() {
        // The regression: `#` was hardcoded, so chaining produced a syntax
        // error in every language that does not use it.
        let js = splice("run();", "setup();\n\n", "Setup", comment_for("javascript"), None, None);
        assert!(js.contains("// --- continuation of Setup ---"), "got:\n{js}");
        assert!(!js.contains("# ---"));

        let rust = splice("run();", "setup();\n\n", "Setup", comment_for("rust"), None, None);
        assert!(rust.contains("// --- continuation of Setup ---"));

        let lua = splice("run()", "setup()\n\n", "Setup", comment_for("lua"), None, None);
        assert!(lua.contains("-- --- continuation of Setup ---"));

        let python = splice("run()", "setup()\n\n", "Setup", comment_for("python"), None, None);
        assert!(python.contains("# --- continuation of Setup ---"));
    }

    #[test]
    fn a_block_comment_language_closes_its_separator() {
        let ocaml = splice("run ()", "setup ()\n\n", "Setup", comment_for("ocaml"), None, None);
        assert!(ocaml.contains("(* --- continuation of Setup --- *)"), "got:\n{ocaml}");
    }

    #[test]
    fn the_prefix_lands_above_the_block_by_default() {
        let spliced = splice("own_code()", "ancestor()\n\n", "A", comment_for("python"), None, None);
        let ancestor_at = spliced.find("ancestor()").unwrap();
        let own_at = spliced.find("own_code()").unwrap();
        assert!(ancestor_at < own_at, "ancestor source must come first:\n{spliced}");
    }

    #[test]
    fn before_line_places_the_prefix_above_that_line() {
        let code = "line1\nline2\nline3";
        let spliced = splice(code, "PREFIX\n", "A", comment_for("python"), Some(2), None);

        let prefix_at = spliced.find("PREFIX").unwrap();
        assert!(spliced.find("line1").unwrap() < prefix_at);
        assert!(prefix_at < spliced.find("line2").unwrap());
    }

    #[test]
    fn after_line_places_the_prefix_below_that_line() {
        let code = "line1\nline2\nline3";
        let spliced = splice(code, "PREFIX\n", "A", comment_for("python"), None, Some(1));

        let prefix_at = spliced.find("PREFIX").unwrap();
        assert!(spliced.find("line1").unwrap() < prefix_at);
        assert!(prefix_at < spliced.find("line2").unwrap());
    }

    #[test]
    fn a_line_position_past_the_end_does_not_panic() {
        let spliced = splice("only", "PREFIX\n", "A", comment_for("python"), Some(99), None);
        assert!(spliced.contains("PREFIX"));
        assert!(spliced.contains("only"));
    }

    #[test]
    fn extracting_a_code_block_drops_its_fences() {
        let doc = "intro\n```python\nprint(1)\nprint(2)\n```\noutro";
        // Lines 2..5 are the fenced block, 1-indexed inclusive.
        assert_eq!(extract_block(doc, 2, 5, true), "print(1)\nprint(2)");
    }

    #[test]
    fn extracting_prose_keeps_every_line() {
        let doc = "one\ntwo\nthree";
        assert_eq!(extract_block(doc, 1, 2, false), "one\ntwo");
    }

    #[test]
    fn an_empty_or_inverted_range_yields_nothing_rather_than_panicking() {
        assert_eq!(extract_block("a\nb", 5, 9, true), "");
        assert_eq!(extract_block("a\nb", 2, 1, false), "");
        assert_eq!(extract_block("", 1, 1, true), "");
    }

    #[test]
    fn a_fence_with_no_body_extracts_to_nothing() {
        let doc = "```python\n```";
        assert_eq!(extract_block(doc, 1, 2, true), "");
    }

    async fn pool() -> sqlx::SqlitePool {
        let pool = SqlitePoolOptions::new().connect("sqlite::memory:").await.unwrap();
        crate::schema::migrate_database(&pool).await.unwrap();
        pool
    }

    async fn insert(pool: &sqlx::SqlitePool, uuid: &str, object_type: &str) {
        sqlx::query(
            "INSERT INTO objects (uuid, object_type, name, document_path, start_line, end_line, start_col, end_col, content_hash, metadata, created_at, updated_at) \
             VALUES (?, ?, ?, 'a.md', 1, 3, 0, 0, 'h', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(uuid)
        .bind(object_type)
        .bind(uuid)
        .execute(pool)
        .await
        .unwrap();
    }

    fn block(id: &str, continue_of: Option<&str>) -> String {
        match continue_of {
            Some(parent) => format!(
                "{{\"type\":\"CodeBlock\",\"language\":\"python\",\"id\":\"{id}\",\"continue_of\":\"{parent}\"}}"
            ),
            None => format!("{{\"type\":\"CodeBlock\",\"language\":\"python\",\"id\":\"{id}\"}}"),
        }
    }

    #[tokio::test]
    async fn an_anchor_resolves_by_uuid_or_by_id_attribute() {
        let pool = pool().await;
        insert(&pool, "uuid-1", &block("setup", None)).await;

        assert!(resolve_object_by_id(&pool, "uuid-1").await.unwrap().is_some());
        let by_id = resolve_object_by_id(&pool, "setup").await.unwrap().unwrap();
        assert_eq!(by_id.0, "uuid-1");
        assert!(resolve_object_by_id(&pool, "absent").await.unwrap().is_none());
        assert!(resolve_object_by_id(&pool, "").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn an_id_lookup_does_not_treat_underscore_as_a_wildcard() {
        let pool = pool().await;
        insert(&pool, "uuid-x", &block("loadxcsv", None)).await;

        assert!(resolve_object_by_id(&pool, "load_csv").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn ancestry_is_returned_oldest_first() {
        let pool = pool().await;
        insert(&pool, "a", &block("a", None)).await;
        insert(&pool, "b", &block("b", Some("a"))).await;
        insert(&pool, "c", &block("c", Some("b"))).await;

        let chain = ancestry(&pool, "c".into(), block("c", Some("b"))).await.unwrap();

        assert_eq!(chain, vec!["a", "b", "c"]);
    }

    #[tokio::test]
    async fn a_cycle_terminates_instead_of_looping_forever() {
        let pool = pool().await;
        insert(&pool, "a", &block("a", Some("b"))).await;
        insert(&pool, "b", &block("b", Some("a"))).await;

        let chain = ancestry(&pool, "a".into(), block("a", Some("b"))).await.unwrap();

        assert_eq!(chain.len(), 2, "a cycle should visit each block once");
    }

    #[tokio::test]
    async fn a_dangling_anchor_ends_the_chain_without_failing() {
        let pool = pool().await;
        insert(&pool, "b", &block("b", Some("deleted"))).await;

        let chain = ancestry(&pool, "b".into(), block("b", Some("deleted"))).await.unwrap();

        assert_eq!(chain, vec!["b"]);
    }
}
