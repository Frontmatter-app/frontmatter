use crate::commands::indexer::WorkspaceReference;
use serde::{Deserialize, Serialize};
use sqlx::Row;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ObjectSearchResult {
    pub uuid: String,
    pub name: String,
    pub object_type: String,
    pub document_path: String,
    pub start_line: i32,
    /// The author's `ref=` attribute, which is what a marker records.
    ///
    /// A UUID is derived from the block's file and line, so inserting a line
    /// above it changes the UUID and orphans every reference to it. Only blocks
    /// carrying `ref=` are searchable, so this is always present here.
    pub ref_id: String,
    /// For a code block, the fence's language, so a row can say `python`
    /// rather than `CodeBlock`.
    pub language: Option<String>,
}

/// Escapes a value interpolated into a `LIKE` pattern.
///
/// Reference ids are author-supplied and `_` is ordinary in them, but `LIKE`
/// reads it as a single-character wildcard — without escaping, `load_csv` also
/// matches `loadxcsv`.
fn escape_like(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn parent_dir(doc_path: &str) -> String {
    match doc_path.rfind('/') {
        Some(idx) => doc_path[..idx].to_string(),
        None => String::new(),
    }
}

/// The forms one document's path may take in `document_path`.
///
/// The column is not written consistently: `index_file` stores the absolute
/// path on disk, `index_document_content` stores a virtual key, and the editor
/// knows the workspace-relative path. Scoping a search to "this file" compared
/// one form against another and matched nothing, so the picker reported that
/// the workspace held no referenceable blocks when it held plenty.
///
/// Accepting every form a path could have been stored in fixes the query
/// without rewriting the table — and so without changing the UUIDs derived
/// from those paths.
pub fn path_candidates(doc_path: &str, workspace: &str) -> Vec<String> {
    let doc = doc_path.trim().trim_end_matches('/');
    if doc.is_empty() {
        return Vec::new();
    }

    let workspace = workspace.trim_end_matches('/');
    let mut forms = vec![doc.to_string()];

    match doc.strip_prefix(workspace) {
        // Absolute, inside the workspace: also try it relative.
        Some(relative) if !workspace.is_empty() => {
            let relative = relative.trim_start_matches('/');
            if !relative.is_empty() {
                forms.push(relative.to_string());
            }
        }
        // Relative: also try it absolute.
        _ if !workspace.is_empty() && !doc.starts_with('/') => {
            forms.push(format!("{workspace}/{doc}"));
        }
        _ => {}
    }

    forms.sort();
    forms.dedup();
    forms
}

/// Builds the scope clause and the values it binds.
fn scope_clause(scope: &str, doc_path: &str, workspace: &str) -> (String, Vec<String>) {
    let forms = path_candidates(doc_path, workspace);

    // Without a path there is nothing to scope by; searching the workspace is a
    // better answer than returning nothing.
    if forms.is_empty() {
        return (String::new(), Vec::new());
    }

    match scope {
        "file" => {
            let placeholders = vec!["?"; forms.len()].join(", ");
            (format!(" AND document_path IN ({placeholders})"), forms)
        }
        "folder" => {
            let mut clauses = Vec::new();
            let mut binds = Vec::new();
            for form in &forms {
                clauses.push("document_path = ?".to_string());
                binds.push(form.clone());

                let parent = parent_dir(form);
                if !parent.is_empty() {
                    clauses.push("document_path LIKE ? ESCAPE '\\'".to_string());
                    binds.push(format!("{}/%", escape_like(&parent)));
                }
            }
            (format!(" AND ({})", clauses.join(" OR ")), binds)
        }
        _ => (String::new(), Vec::new()),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReferenceResult {
    pub id: String,
    pub document_path: String,
    pub line: i32,
    pub col: i32,
    pub marker_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameResult {
    pub updated_count: i32,
}

/// Maps a stored `ObjectType` blob to the short name the picker displays.
fn simplify_object_type(object_type_str: &str) -> Option<&'static str> {
    const KNOWN: [(&str, &str); 6] = [
        ("{\"type\":\"CodeBlock\"", "CodeBlock"),
        ("{\"type\":\"Image\"", "Image"),
        ("{\"type\":\"Table\"", "Table"),
        ("{\"type\":\"MathBlock\"", "MathBlock"),
        ("{\"type\":\"Diagram\"", "Diagram"),
        ("{\"type\":\"Output\"", "Output"),
    ];

    KNOWN
        .iter()
        .find(|(prefix, _)| object_type_str.starts_with(prefix))
        .map(|(_, name)| *name)
}

fn extract_language(object_type_str: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(object_type_str)
        .ok()?
        .get("language")?
        .as_str()
        .filter(|value| !value.is_empty() && *value != "text")
        .map(|value| value.to_string())
}

#[tauri::command]
pub async fn search_objects(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    query: String,
    scope: Option<String>,
    doc_path: Option<String>,
) -> Result<Vec<ObjectSearchResult>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    search_objects_in(
        pool,
        &query,
        scope.as_deref().unwrap_or("workspace"),
        doc_path.as_deref().unwrap_or(""),
        workspace_path,
    )
    .await
}

/// The query behind `search_objects`, separated from the Tauri plumbing so the
/// filtering rules can be exercised directly against a pool.
pub async fn search_objects_in(
    pool: &sqlx::SqlitePool,
    query: &str,
    scope: &str,
    doc_path: &str,
    workspace: &str,
) -> Result<Vec<ObjectSearchResult>, String> {
    let like = if query.is_empty() {
        "%".to_string()
    } else {
        format!("%{}%", escape_like(query))
    };

    // Every filter and the ordering belong ahead of the row limit. The scope
    // and the `ref_id` requirement were each once applied after fetching 50
    // rows, so a search could come back empty while its matches sat past the
    // cut.
    let (clause, binds) = scope_clause(scope, doc_path, workspace);
    let trimmed = query.trim();

    // `ref_id` is what the picker displays, so it has to be what the picker
    // searches. Matching only `name` meant typing a ref you could plainly see
    // returned nothing, because an unnamed block is named after a content hash.
    let sql = format!(
        "SELECT uuid, name, object_type, document_path, start_line, ref_id \
         FROM objects \
         WHERE (ref_id LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR document_path LIKE ? ESCAPE '\\') \
           AND ref_id IS NOT NULL AND ref_id != '' \
           AND object_type NOT LIKE '{{\"type\":\"Heading\"%'{} \
         ORDER BY \
           CASE WHEN ref_id = ? THEN 0 \
                WHEN ref_id LIKE ? ESCAPE '\\' THEN 1 \
                ELSE 2 END, \
           updated_at DESC \
         LIMIT 50",
        clause
    );

    let mut q = sqlx::query(&sql).bind(&like).bind(&like).bind(&like);
    for value in binds {
        q = q.bind(value);
    }
    // Exact ref first, then refs starting with the query, then the rest.
    q = q
        .bind(trimmed.to_string())
        .bind(format!("{}%", escape_like(trimmed)));

    let rows = q.fetch_all(pool).await.map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for row in rows {
        let object_type_str: String = row.get("object_type");

        let Some(simplified) = simplify_object_type(&object_type_str) else {
            continue;
        };
        let ref_id: String = row.get("ref_id");

        results.push(ObjectSearchResult {
            uuid: row.get("uuid"),
            name: row.get("name"),
            object_type: simplified.to_string(),
            document_path: row.get("document_path"),
            start_line: row.get("start_line"),
            ref_id,
            language: extract_language(&object_type_str),
        });
    }

    Ok(results)
}

#[tauri::command]
pub async fn find_references(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
) -> Result<Vec<ReferenceResult>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    let rows = sqlx::query(
        "SELECT id, document_path, line, col, marker_text FROM doc_references WHERE object_uuid = ? ORDER BY document_path, line, col"
    )
    .bind(&object_uuid)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for row in rows {
        results.push(ReferenceResult {
            id: row.get("id"),
            document_path: row.get("document_path"),
            line: row.get("line"),
            col: row.get("col"),
            marker_text: row.get("marker_text"),
        });
    }

    Ok(results)
}

#[tauri::command]
pub async fn rename_object(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
    new_name: String,
) -> Result<RenameResult, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Err("No workspace open".to_string()),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Err("No database pool".to_string()),
    };

    let now = chrono::Utc::now().to_rfc3339();
    let result = sqlx::query("UPDATE objects SET name = ?, updated_at = ? WHERE uuid = ?")
        .bind(&new_name)
        .bind(&now)
        .bind(&object_uuid)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(RenameResult {
        updated_count: result.rows_affected() as i32,
    })
}

#[tauri::command]
pub async fn get_object_by_uuid(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
) -> Result<Option<serde_json::Value>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Ok(None),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Ok(None),
    };

    load_object(pool, workspace_path, &object_uuid).await
}

/// Resolves the identity written into a `<!-- ref: … -->` marker.
///
/// Markers hold an author-supplied `ref=` id. Documents written before that
/// change hold a UUID instead, and both forms are valid in the same workspace,
/// so the id is tried as a `ref=` first and as a UUID second. Doing it here
/// rather than in the client keeps it to one round trip and one rule.
#[tauri::command]
pub async fn get_object_by_marker(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    marker: String,
) -> Result<Option<serde_json::Value>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Ok(None),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Ok(None),
    };

    if let Some(uuid) = uuid_for_ref_id(pool, &marker).await? {
        return load_object(pool, workspace_path, &uuid).await;
    }

    load_object(pool, workspace_path, &marker).await
}

/// The newest object declaring `ref="<ref_id>"`, if any.
async fn uuid_for_ref_id(pool: &sqlx::SqlitePool, ref_id: &str) -> Result<Option<String>, String> {
    if ref_id.is_empty() {
        return Ok(None);
    }

    let pattern = format!("%\"ref_id\":\"{}\"%", escape_like(ref_id));
    let row = sqlx::query(
        "SELECT uuid FROM objects WHERE (ref_id = ? OR object_type LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(ref_id)
    .bind(&pattern)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(row.map(|r| r.get("uuid")))
}

async fn load_object(
    pool: &sqlx::SqlitePool,
    workspace_path: &str,
    object_uuid: &str,
) -> Result<Option<serde_json::Value>, String> {
    let row = sqlx::query(
        "SELECT uuid, object_type, name, document_path, start_line, end_line, start_col, end_col, content_hash, metadata, created_at, updated_at FROM objects WHERE uuid = ?"
    )
    .bind(object_uuid)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    if let Some(row) = row {
        let object_type_str: String = row.get("object_type");
        let object_type: crate::commands::indexer::ObjectType =
            serde_json::from_str(&object_type_str).map_err(|e| e.to_string())?;

        let document_path: String = row.get("document_path");
        let start_line: i32 = row.get("start_line");
        let end_line: i32 = row.get("end_line");

        // Read file and extract content segment
        // First try the real filesystem (local documents)
        let abs_path = std::path::PathBuf::from(workspace_path).join(&document_path);
        let file_source = std::fs::read_to_string(&abs_path).ok();

        // Fallback: if no local file, reconstruct content from the documents SQLite row.
        // Cloud/team documents store their content as JSON {markdown: "..."} in the documents table.
        let resolved_content_str: Option<String> = if file_source.is_some() {
            file_source
        } else {
            // Look up by virtual path (__cloud__/<id>.md) — we need the document id.
            // The document_path for cloud docs is "__cloud__/<id>.md", so we strip the prefix.
            let doc_id =
                if document_path.starts_with("__cloud__/") && document_path.ends_with(".md") {
                    Some(document_path["__cloud__/".len()..document_path.len() - 3].to_string())
                } else {
                    None
                };

            if let Some(ref did) = doc_id {
                let db_row = sqlx::query("SELECT content FROM documents WHERE id = ?")
                    .bind(did)
                    .fetch_optional(pool)
                    .await
                    .ok()
                    .flatten();

                if let Some(db_row) = db_row {
                    let raw: String = db_row.get("content");
                    // Content is stored as JSON {markdown: "..."}
                    if raw.starts_with('{') {
                        serde_json::from_str::<serde_json::Value>(&raw)
                            .ok()
                            .and_then(|v| {
                                v.get("markdown")
                                    .and_then(|m| m.as_str())
                                    .map(|s| s.to_string())
                            })
                    } else {
                        Some(raw)
                    }
                } else {
                    None
                }
            } else {
                None
            }
        };

        let content = if let Some(ref file_str) = resolved_content_str {
            let lines: Vec<&str> = file_str.lines().collect();
            let start = (start_line as usize - 1).min(lines.len());
            let end = (end_line as usize).min(lines.len());
            if start < end {
                let is_code_block = matches!(
                    &object_type,
                    crate::commands::indexer::ObjectType::CodeBlock { .. }
                );

                if is_code_block {
                    if end - start > 2 {
                        Some(lines[start + 1..end - 1].join("\n"))
                    } else {
                        Some("".to_string())
                    }
                } else {
                    Some(lines[start..end].join("\n"))
                }
            } else {
                None
            }
        } else {
            None
        };

        let mut val = serde_json::json!({
            "uuid": row.get::<String, _>("uuid"),
            "object_type": object_type,
            "name": row.get::<String, _>("name"),
            "document_path": document_path,
            "start_line": start_line,
            "end_line": end_line,
            "start_col": row.get::<i32, _>("start_col"),
            "end_col": row.get::<i32, _>("end_col"),
            "content_hash": row.get::<String, _>("content_hash"),
            "metadata": serde_json::from_str::<serde_json::Value>(&row.get::<String, _>("metadata")).map_err(|e| e.to_string())?,
            "created_at": row.get::<String, _>("created_at"),
            "updated_at": row.get::<String, _>("updated_at"),
        });

        if let Some(c) = content {
            if let Some(obj) = val.as_object_mut() {
                obj.insert("content".to_string(), serde_json::Value::String(c));
            }
        }

        Ok(Some(val))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn get_references_for_document(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    document_path: String,
) -> Result<Vec<WorkspaceReference>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = match ws_guard.get(label) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    let db_guard = state.dbs.lock().await;
    let pool = match db_guard.get(workspace_path) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };

    let rows = sqlx::query(
        "SELECT id, document_path, line, col, object_uuid, output_uuid, marker_text, created_at, updated_at FROM doc_references WHERE document_path = ? ORDER BY line, col"
    )
    .bind(&document_path)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for row in rows {
        results.push(WorkspaceReference {
            id: row.get("id"),
            document_path: row.get("document_path"),
            line: row.get("line"),
            col: row.get("col"),
            object_uuid: row.get("object_uuid"),
            output_uuid: row.get("output_uuid"),
            marker_text: row.get("marker_text"),
            created_at: row.get("created_at"),
            updated_at: row.get("updated_at"),
        });
    }

    Ok(results)
}

#[tauri::command]
pub async fn set_transclusion_hash(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
    hash: String,
) -> Result<(), String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = ws_guard.get(label).cloned().ok_or("No workspace open")?;
    let db_guard = state.dbs.lock().await;
    let pool = db_guard.get(&workspace_path).ok_or("No database pool")?;

    sqlx::query(
        "INSERT OR REPLACE INTO transclusion_hashes (uuid, hash, updated_at) VALUES (?, ?, ?)",
    )
    .bind(&object_uuid)
    .bind(&hash)
    .bind(chrono::Utc::now().to_rfc3339())
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn get_transclusion_hash(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    object_uuid: String,
) -> Result<Option<String>, String> {
    let label = window.label();
    let ws_guard = state.window_workspaces.lock().await;
    let workspace_path = ws_guard.get(label).cloned().ok_or("No workspace open")?;
    let db_guard = state.dbs.lock().await;
    let pool = db_guard.get(&workspace_path).ok_or("No database pool")?;

    let row = sqlx::query("SELECT hash FROM transclusion_hashes WHERE uuid = ?")
        .bind(&object_uuid)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(row.map(|r| r.get("hash")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn pool_with_objects() -> sqlx::SqlitePool {
        let pool = SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .expect("in-memory database");
        crate::schema::migrate_database(&pool)
            .await
            .expect("schema");
        pool
    }

    /// Inserts an object whose `object_type` blob is written the way the
    /// indexer writes it.
    async fn insert(pool: &sqlx::SqlitePool, uuid: &str, name: &str, doc: &str, object_type: &str) {
        // `ref_id` is a real column now, written from the blob exactly as
        // `persist_objects` does.
        let ref_id = serde_json::from_str::<serde_json::Value>(object_type)
            .ok()
            .and_then(|v| v.get("ref_id").and_then(|r| r.as_str()).map(str::to_string));

        sqlx::query(
            "INSERT INTO objects (uuid, object_type, name, document_path, start_line, end_line, start_col, end_col, content_hash, metadata, ref_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, 1, 3, 0, 0, 'hash', '{}', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(uuid)
        .bind(object_type)
        .bind(name)
        .bind(doc)
        .bind(ref_id)
        .execute(pool)
        .await
        .expect("insert object");
    }

    fn code_block(ref_id: &str) -> String {
        format!(
            "{{\"type\":\"CodeBlock\",\"language\":\"python\",\"ref_id\":\"{}\"}}",
            ref_id
        )
    }

    /// The names the indexer gives unnamed blocks: a content hash, identical in
    /// shape across every block, and never what the author typed.
    fn hashed_name(n: u32) -> String {
        format!("Code Block {n:08x}")
    }

    #[tokio::test]
    async fn typing_a_ref_finds_it_even_when_the_block_has_no_real_name() {
        // The reported bug. The picker shows `ref=`, but the query matched only
        // `name` and `document_path`, so typing what was on screen found
        // nothing at all.
        let pool = pool_with_objects().await;
        insert(
            &pool,
            "u1",
            &hashed_name(1),
            "test.md",
            &code_block("fail-exit"),
        )
        .await;
        insert(
            &pool,
            "u2",
            &hashed_name(2),
            "test.md",
            &code_block("fail-no-language"),
        )
        .await;
        insert(
            &pool,
            "u3",
            &hashed_name(3),
            "test.md",
            &code_block("load-csv"),
        )
        .await;

        let found = search_objects_in(&pool, "fail", "workspace", "", "")
            .await
            .unwrap();

        let refs: Vec<_> = found.iter().map(|r| r.ref_id.as_str()).collect();
        assert_eq!(refs.len(), 2, "expected both fail-* blocks, got {refs:?}");
        assert!(refs.contains(&"fail-exit"));
        assert!(refs.contains(&"fail-no-language"));
    }

    #[tokio::test]
    async fn an_exact_ref_outranks_a_prefix_which_outranks_a_substring() {
        let pool = pool_with_objects().await;
        insert(
            &pool,
            "u1",
            &hashed_name(1),
            "a.md",
            &code_block("reload-csv"),
        )
        .await;
        insert(
            &pool,
            "u2",
            &hashed_name(2),
            "a.md",
            &code_block("load-csv-extra"),
        )
        .await;
        insert(&pool, "u3", &hashed_name(3), "a.md", &code_block("load")).await;

        let found = search_objects_in(&pool, "load", "workspace", "", "")
            .await
            .unwrap();

        assert_eq!(
            found.iter().map(|r| r.ref_id.as_str()).collect::<Vec<_>>(),
            vec!["load", "load-csv-extra", "reload-csv"],
        );
    }

    #[tokio::test]
    async fn a_block_can_still_be_found_by_its_name_or_document() {
        let pool = pool_with_objects().await;
        insert(
            &pool,
            "u1",
            "Sales Summary",
            "reports/q3.md",
            &code_block("r1"),
        )
        .await;

        assert_eq!(
            search_objects_in(&pool, "Sales", "workspace", "", "")
                .await
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            search_objects_in(&pool, "q3", "workspace", "", "")
                .await
                .unwrap()
                .len(),
            1
        );
    }

    #[tokio::test]
    async fn a_code_block_reports_its_language_and_other_blocks_do_not() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "n", "a.md", &code_block("code")).await;
        insert(
            &pool,
            "u2",
            "n",
            "a.md",
            "{\"type\":\"Table\",\"ref_id\":\"table\"}",
        )
        .await;

        let found = search_objects_in(&pool, "", "workspace", "", "")
            .await
            .unwrap();
        let by_ref = |id: &str| found.iter().find(|r| r.ref_id == id).unwrap().clone();

        assert_eq!(by_ref("code").language, Some("python".to_string()));
        assert_eq!(by_ref("table").language, None);
    }

    #[tokio::test]
    async fn an_underscore_in_a_query_stays_literal_when_ranking() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "n", "a.md", &code_block("load_csv")).await;
        insert(&pool, "u2", "n", "a.md", &code_block("loadxcsv")).await;

        let found = search_objects_in(&pool, "load_csv", "workspace", "", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].ref_id, "load_csv");
    }

    #[test]
    fn escape_like_neutralises_wildcards() {
        // `_` is ordinary in a ref id but a wildcard to LIKE.
        assert_eq!(escape_like("load_csv"), "load\\_csv");
        assert_eq!(escape_like("50%"), "50\\%");
        assert_eq!(escape_like("a\\b"), "a\\\\b");
        assert_eq!(escape_like("plain"), "plain");
    }

    #[test]
    fn parent_dir_of_nested_and_root_paths() {
        assert_eq!(parent_dir("notes/deep/a.md"), "notes/deep");
        assert_eq!(parent_dir("a.md"), "");
    }

    #[test]
    fn simplify_object_type_maps_known_kinds_only() {
        assert_eq!(simplify_object_type(&code_block("x")), Some("CodeBlock"));
        assert_eq!(
            simplify_object_type("{\"type\":\"Table\",\"ref_id\":\"t\"}"),
            Some("Table")
        );
        assert_eq!(
            simplify_object_type("{\"type\":\"Heading\",\"level\":1}"),
            None
        );
        assert_eq!(simplify_object_type("nonsense"), None);
    }

    #[test]
    fn extract_ref_id_reads_the_attribute() {
        assert_eq!(
            extract_language(&code_block("demo")),
            Some("python".to_string())
        );
        // A table has no language, and `text` names the absence of one.
        assert_eq!(
            extract_language("{\"type\":\"Table\",\"ref_id\":\"t\"}"),
            None
        );
        assert_eq!(
            extract_language("{\"type\":\"CodeBlock\",\"language\":\"text\"}"),
            None
        );
        assert_eq!(extract_language("not json"), None);
    }

    #[tokio::test]
    async fn search_returns_only_blocks_carrying_a_ref() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "Tagged", "a.md", &code_block("tagged")).await;
        insert(
            &pool,
            "u2",
            "Untagged",
            "a.md",
            "{\"type\":\"CodeBlock\",\"language\":\"python\",\"ref_id\":null}",
        )
        .await;

        let found = search_objects_in(&pool, "", "workspace", "", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "Tagged");
        assert_eq!(found[0].ref_id, "tagged");
    }

    #[tokio::test]
    async fn search_excludes_headings() {
        let pool = pool_with_objects().await;
        insert(
            &pool,
            "h1",
            "A heading",
            "a.md",
            "{\"type\":\"Heading\",\"level\":2,\"ref_id\":\"h\"}",
        )
        .await;

        assert!(search_objects_in(&pool, "", "workspace", "", "")
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn file_scope_is_applied_in_sql() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "Here", "notes/a.md", &code_block("here")).await;
        insert(
            &pool,
            "u2",
            "Elsewhere",
            "notes/b.md",
            &code_block("elsewhere"),
        )
        .await;

        let found = search_objects_in(&pool, "", "file", "notes/a.md", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].document_path, "notes/a.md");
    }

    #[tokio::test]
    async fn folder_scope_keeps_siblings_and_excludes_prefix_lookalikes() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "Self", "notes/a.md", &code_block("self")).await;
        insert(&pool, "u2", "Sibling", "notes/b.md", &code_block("sibling")).await;
        // A different folder that merely starts with the same characters.
        insert(
            &pool,
            "u3",
            "Lookalike",
            "notes-archive/c.md",
            &code_block("look"),
        )
        .await;
        insert(&pool, "u4", "Root", "top.md", &code_block("root")).await;

        let found = search_objects_in(&pool, "", "folder", "notes/a.md", "")
            .await
            .unwrap();

        let mut paths: Vec<_> = found.iter().map(|r| r.document_path.clone()).collect();
        paths.sort();
        assert_eq!(paths, vec!["notes/a.md", "notes/b.md"]);
    }

    #[test]
    fn a_path_is_offered_in_both_absolute_and_relative_form() {
        // `index_file` writes the absolute path; the editor knows the relative
        // one. A query has to accept whichever was stored.
        let from_relative = path_candidates("notes/a.md", "/ws");
        assert!(from_relative.contains(&"notes/a.md".to_string()));
        assert!(from_relative.contains(&"/ws/notes/a.md".to_string()));

        let from_absolute = path_candidates("/ws/notes/a.md", "/ws");
        assert!(from_absolute.contains(&"notes/a.md".to_string()));
        assert!(from_absolute.contains(&"/ws/notes/a.md".to_string()));
    }

    #[test]
    fn a_path_outside_the_workspace_is_not_rewritten() {
        let forms = path_candidates("/elsewhere/a.md", "/ws");
        assert_eq!(forms, vec!["/elsewhere/a.md".to_string()]);
    }

    #[test]
    fn a_trailing_separator_does_not_produce_a_second_form() {
        assert_eq!(
            path_candidates("notes/a.md/", "/ws/"),
            path_candidates("notes/a.md", "/ws")
        );
    }

    #[test]
    fn an_empty_path_yields_no_forms() {
        assert!(path_candidates("", "/ws").is_empty());
        assert!(path_candidates("   ", "/ws").is_empty());
    }

    #[tokio::test]
    async fn this_file_scope_matches_a_document_indexed_by_absolute_path() {
        // The reported bug: every block was indexed under its absolute path,
        // the picker scoped by the relative one, and "This file" found nothing
        // — so the picker claimed the workspace had no referenceable blocks.
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "u1", "/ws/notes/a.md", &code_block("load-csv")).await;

        let found = search_objects_in(&pool, "", "file", "notes/a.md", "/ws")
            .await
            .unwrap();

        assert_eq!(
            found.len(),
            1,
            "relative scope must match an absolutely-indexed row"
        );
        assert_eq!(found[0].ref_id, "load-csv");
    }

    #[tokio::test]
    async fn this_file_scope_matches_a_document_indexed_by_relative_path() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "u1", "notes/a.md", &code_block("load-csv")).await;

        let found = search_objects_in(&pool, "", "file", "/ws/notes/a.md", "/ws")
            .await
            .unwrap();

        assert_eq!(
            found.len(),
            1,
            "absolute scope must match a relatively-indexed row"
        );
    }

    #[tokio::test]
    async fn this_file_scope_still_excludes_other_documents() {
        let pool = pool_with_objects().await;
        insert(&pool, "mine", "mine", "/ws/notes/a.md", &code_block("mine")).await;
        insert(
            &pool,
            "theirs",
            "theirs",
            "/ws/notes/b.md",
            &code_block("theirs"),
        )
        .await;

        let found = search_objects_in(&pool, "", "file", "notes/a.md", "/ws")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].ref_id, "mine");
    }

    #[tokio::test]
    async fn folder_scope_matches_across_both_path_forms() {
        let pool = pool_with_objects().await;
        insert(&pool, "abs", "abs", "/ws/notes/a.md", &code_block("abs")).await;
        insert(&pool, "rel", "rel", "notes/b.md", &code_block("rel")).await;
        insert(&pool, "far", "far", "/ws/other/c.md", &code_block("far")).await;

        let found = search_objects_in(&pool, "", "folder", "notes/a.md", "/ws")
            .await
            .unwrap();
        let ids: Vec<_> = found.iter().map(|r| r.ref_id.as_str()).collect();

        assert!(ids.contains(&"abs"));
        assert!(ids.contains(&"rel"));
        assert!(
            !ids.contains(&"far"),
            "folder scope leaked into a sibling folder"
        );
    }

    #[tokio::test]
    async fn a_search_with_no_document_path_falls_back_to_the_workspace() {
        // Better than reporting nothing when the editor has not resolved a path.
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "u1", "/ws/notes/a.md", &code_block("load-csv")).await;

        let found = search_objects_in(&pool, "", "file", "", "/ws")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
    }

    #[tokio::test]
    async fn workspace_scope_spans_every_folder() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "One", "notes/a.md", &code_block("one")).await;
        insert(&pool, "u2", "Two", "other/b.md", &code_block("two")).await;

        let found = search_objects_in(&pool, "", "workspace", "notes/a.md", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 2);
    }

    #[tokio::test]
    async fn query_matches_name_and_path() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "Load CSV", "notes/a.md", &code_block("load")).await;
        insert(
            &pool,
            "u2",
            "Other",
            "reports/summary.md",
            &code_block("other"),
        )
        .await;

        let by_name = search_objects_in(&pool, "Load", "workspace", "", "")
            .await
            .unwrap();
        assert_eq!(by_name.len(), 1);

        let by_path = search_objects_in(&pool, "reports", "workspace", "", "")
            .await
            .unwrap();
        assert_eq!(by_path.len(), 1);
        assert_eq!(by_path[0].name, "Other");
    }

    #[tokio::test]
    async fn query_underscore_is_literal_not_a_wildcard() {
        let pool = pool_with_objects().await;
        insert(&pool, "u1", "load_csv", "a.md", &code_block("a")).await;
        insert(&pool, "u2", "loadxcsv", "a.md", &code_block("b")).await;

        let found = search_objects_in(&pool, "load_csv", "workspace", "", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "load_csv");
    }

    #[tokio::test]
    async fn scoped_search_survives_more_than_the_row_limit_of_other_documents() {
        // The regression: 50 rows were fetched first and the scope applied
        // afterwards, so a match in the open file could be pushed out entirely.
        let pool = pool_with_objects().await;
        for i in 0..80 {
            insert(
                &pool,
                &format!("noise{i}"),
                &format!("Noise {i}"),
                "other/noise.md",
                &code_block(&format!("noise{i}")),
            )
            .await;
        }
        insert(
            &pool,
            "wanted",
            "Wanted",
            "notes/a.md",
            &code_block("wanted"),
        )
        .await;

        let found = search_objects_in(&pool, "", "file", "notes/a.md", "")
            .await
            .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "Wanted");
    }

    #[tokio::test]
    async fn ref_ids_resolve_to_their_object() {
        let pool = pool_with_objects().await;
        insert(&pool, "uuid-1", "Load", "a.md", &code_block("load-csv")).await;

        assert_eq!(
            uuid_for_ref_id(&pool, "load-csv").await.unwrap(),
            Some("uuid-1".to_string())
        );
        assert_eq!(uuid_for_ref_id(&pool, "absent").await.unwrap(), None);
        assert_eq!(uuid_for_ref_id(&pool, "").await.unwrap(), None);
    }

    #[tokio::test]
    async fn ref_id_lookup_does_not_confuse_underscore_for_a_wildcard() {
        let pool = pool_with_objects().await;
        insert(&pool, "uuid-x", "X", "a.md", &code_block("loadxcsv")).await;

        assert_eq!(uuid_for_ref_id(&pool, "load_csv").await.unwrap(), None);
    }
}
