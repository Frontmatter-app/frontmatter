pub const WORKSPACE_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS workspace_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    file_path TEXT,
    stage TEXT NOT NULL DEFAULT 'write',
    focus_mode INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_versions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    snapshot BLOB NOT NULL,
    created_at TEXT NOT NULL,
    label TEXT,
    word_count INTEGER,
    author TEXT,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS annotations (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    start_pos TEXT NOT NULL,
    end_pos TEXT NOT NULL,
    selected_text TEXT NOT NULL,
    note TEXT NOT NULL,
    author_id TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    replies TEXT NOT NULL DEFAULT '[]',
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS draft_nodes (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    level INTEGER NOT NULL,
    title TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS collaborators (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    last_seen TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
    id TEXT PRIMARY KEY,
    last_synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_index (
    path TEXT PRIMARY KEY,
    file_hash TEXT NOT NULL,
    last_modified TEXT NOT NULL,
    document_id TEXT,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS metrics_daily (
    uid TEXT NOT NULL,
    date TEXT NOT NULL,
    edits INTEGER NOT NULL DEFAULT 0,
    writing_time_seconds INTEGER NOT NULL DEFAULT 0,
    hourly_buckets TEXT NOT NULL DEFAULT '[]',
    focus_sessions_total INTEGER NOT NULL DEFAULT 0,
    focus_sessions_avg_min INTEGER NOT NULL DEFAULT 0,
    avg_wpm INTEGER NOT NULL DEFAULT 0,
    peak_wpm INTEGER NOT NULL DEFAULT 0,
    wpm_sample_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (uid, date)
);

-- One row per workspace per day: what the documentation set looked like that
-- day. Keyed by workspace rather than by author, because a stale page or a
-- broken link belongs to the docs, not to whoever last touched them.
CREATE TABLE IF NOT EXISTS doc_health_daily (
    date TEXT PRIMARY KEY,
    documents INTEGER NOT NULL DEFAULT 0,
    words INTEGER NOT NULL DEFAULT 0,
    stale_docs INTEGER NOT NULL DEFAULT 0,
    broken_links INTEGER NOT NULL DEFAULT 0,
    missing_alt_text INTEGER NOT NULL DEFAULT 0,
    empty_sections INTEGER NOT NULL DEFAULT 0,
    unclosed_fences INTEGER NOT NULL DEFAULT 0,
    undefined_acronyms INTEGER NOT NULL DEFAULT 0,
    hard_sentences INTEGER NOT NULL DEFAULT 0,
    passives INTEGER NOT NULL DEFAULT 0,
    inclusive_issues INTEGER NOT NULL DEFAULT 0,
    median_grade INTEGER NOT NULL DEFAULT 0,
    docs_over_grade_target INTEGER NOT NULL DEFAULT 0,
    review_open INTEGER NOT NULL DEFAULT 0,
    review_resolved INTEGER NOT NULL DEFAULT 0,
    oldest_open_review_days INTEGER NOT NULL DEFAULT 0,
    defects INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS objects (
    uuid TEXT PRIMARY KEY,
    object_type TEXT NOT NULL,
    name TEXT NOT NULL,
    document_path TEXT NOT NULL,
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    start_col INTEGER NOT NULL DEFAULT 0,
    end_col INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}',
    ref_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);


CREATE TABLE IF NOT EXISTS outputs (
    uuid TEXT PRIMARY KEY,
    parent_object_uuid TEXT NOT NULL,
    output_type TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    file_path TEXT,
    content TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(parent_object_uuid) REFERENCES objects(uuid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS doc_references (
    id TEXT PRIMARY KEY,
    document_path TEXT NOT NULL,
    line INTEGER NOT NULL,
    col INTEGER NOT NULL,
    object_uuid TEXT,
    output_uuid TEXT,
    marker_text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(object_uuid) REFERENCES objects(uuid) ON DELETE SET NULL,
    FOREIGN KEY(output_uuid) REFERENCES outputs(uuid) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS runtime_settings (
    id TEXT PRIMARY KEY,
    language TEXT NOT NULL,
    runtime_type TEXT NOT NULL DEFAULT 'system',
    executable_path TEXT NOT NULL,
    managed_path TEXT,
    version TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transclusion_hashes (
    uuid TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"#;

use sqlx::{Row, SqlitePool};

pub async fn migrate_database(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query(WORKSPACE_SCHEMA).execute(pool).await?;

    let rows = sqlx::query("PRAGMA table_info(documents)")
        .fetch_all(pool)
        .await?;
    let mut flags = [false; 2];
    for row in &rows {
        if let Ok(name) = row.try_get::<String, _>("name") {
            match name.as_str() {
                "content" => flags[0] = true,
                "focus_mode" => flags[1] = true,
                _ => {}
            }
        }
    }
    let cols = [
        "content TEXT NOT NULL DEFAULT ''",
        "focus_mode INTEGER NOT NULL DEFAULT 0",
    ];
    for (i, col) in cols.iter().enumerate() {
        if !flags[i] {
            sqlx::query(&format!("ALTER TABLE documents ADD COLUMN {col}"))
                .execute(pool)
                .await?;
        }
    }

    // The Firestore era, dropped. `cloud_id`, `cloud_synced`, `cloud_path` and
    // `last_cloud_sync` recorded which `cloud_documents` record a local file
    // mirrored; `offline_enabled` pinned one of those for offline use. There is
    // no such record — a document is a file in a git repository — and nothing
    // has written any of the five since that went.
    //
    // This is the first *destructive* step in this function, so it is worth
    // saying what it can and cannot lose. All five describe a copy that no
    // longer exists anywhere; the document's own `content`, `file_path` and
    // history are untouched. Dropped by name and only when present, so running
    // it twice is a no-op and a database that never had them is unaffected.
    for column in [
        "cloud_id",
        "cloud_synced",
        "cloud_path",
        "offline_enabled",
        "last_cloud_sync",
    ] {
        let present = sqlx::query("PRAGMA table_info(documents)")
            .fetch_all(pool)
            .await?
            .iter()
            .any(|row| {
                row.try_get::<String, _>("name")
                    .map(|n| n == column)
                    .unwrap_or(false)
            });
        if present {
            sqlx::query(&format!("ALTER TABLE documents DROP COLUMN {column}"))
                .execute(pool)
                .await?;
        }
    }

    // `ref_id` is the author's `ref="…"` attribute: the durable identity of a
    // referenceable block, and what the `@` picker shows. It used to live only
    // inside the `object_type` JSON blob, so it could not be searched or sorted
    // by — the picker displayed it while the query matched on `name`, which for
    // an unnamed block is a content hash. Typing the name you could see
    // returned nothing.
    let object_columns = sqlx::query("PRAGMA table_info(objects)")
        .fetch_all(pool)
        .await?;
    let has_ref_id = object_columns.iter().any(|row| {
        row.try_get::<String, _>("name")
            .map(|n| n == "ref_id")
            .unwrap_or(false)
    });

    if !has_ref_id {
        sqlx::query("ALTER TABLE objects ADD COLUMN ref_id TEXT")
            .execute(pool)
            .await?;

        // Backfill from the blob, so an existing workspace becomes searchable
        // without waiting to be re-indexed.
        let existing = sqlx::query("SELECT uuid, object_type FROM objects")
            .fetch_all(pool)
            .await?;

        for row in existing {
            let (Ok(uuid), Ok(blob)) = (
                row.try_get::<String, _>("uuid"),
                row.try_get::<String, _>("object_type"),
            ) else {
                continue;
            };

            let ref_id = serde_json::from_str::<serde_json::Value>(&blob)
                .ok()
                .and_then(|v| v.get("ref_id").and_then(|r| r.as_str()).map(str::to_string));

            if let Some(ref_id) = ref_id {
                sqlx::query("UPDATE objects SET ref_id = ? WHERE uuid = ?")
                    .bind(&ref_id)
                    .bind(&uuid)
                    .execute(pool)
                    .await?;
            }
        }
    }

    // After the column is guaranteed, for both a fresh database and one just
    // migrated.
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_objects_ref_id ON objects(ref_id)")
        .execute(pool)
        .await?;

    let vrows = sqlx::query("PRAGMA table_info(document_versions)")
        .fetch_all(pool)
        .await?;
    let mut vflags = [false; 3];
    for row in &vrows {
        if let Ok(name) = row.try_get::<String, _>("name") {
            match name.as_str() {
                "label" => vflags[0] = true,
                "word_count" => vflags[1] = true,
                "author" => vflags[2] = true,
                _ => {}
            }
        }
    }
    let vcols = ["label TEXT", "word_count INTEGER", "author TEXT"];
    for (i, col) in vcols.iter().enumerate() {
        if !vflags[i] {
            sqlx::query(&format!("ALTER TABLE document_versions ADD COLUMN {col}"))
                .execute(pool)
                .await?;
        }
    }

    // New columns on documents: word_count, excerpt, file_created_at
    let drows = sqlx::query("PRAGMA table_info(documents)")
        .fetch_all(pool)
        .await?;
    let mut dflags = [false; 3];
    for row in &drows {
        if let Ok(name) = row.try_get::<String, _>("name") {
            match name.as_str() {
                "word_count" => dflags[0] = true,
                "excerpt" => dflags[1] = true,
                "file_created_at" => dflags[2] = true,
                _ => {}
            }
        }
    }
    let dcols = [
        "word_count INTEGER NOT NULL DEFAULT 0",
        "excerpt TEXT",
        "file_created_at TEXT",
    ];
    for (i, col) in dcols.iter().enumerate() {
        if !dflags[i] {
            sqlx::query(&format!("ALTER TABLE documents ADD COLUMN {col}"))
                .execute(pool)
                .await?;
        }
    }

    // Replies on annotations. They lived only in the Yjs document before, so a
    // local file lost every reply the moment the document was reloaded.
    let arows = sqlx::query("PRAGMA table_info(annotations)")
        .fetch_all(pool)
        .await?;
    let has_replies = arows.iter().any(|row| {
        row.try_get::<String, _>("name")
            .map(|name| name == "replies")
            .unwrap_or(false)
    });
    if !has_replies {
        sqlx::query("ALTER TABLE annotations ADD COLUMN replies TEXT NOT NULL DEFAULT '[]'")
            .execute(pool)
            .await?;
    }

    // Net words and fixed prose issues per day. The edit counter next to them
    // counts Yjs change events, which is a number about the editor rather than
    // about the writing; these two are the ones that mean something on their
    // own.
    let mrows = sqlx::query("PRAGMA table_info(metrics_daily)")
        .fetch_all(pool)
        .await?;
    let mut mflags = [false; 2];
    for row in &mrows {
        if let Ok(name) = row.try_get::<String, _>("name") {
            match name.as_str() {
                "words_written" => mflags[0] = true,
                "issues_resolved" => mflags[1] = true,
                _ => {}
            }
        }
    }
    let mcols = [
        "words_written INTEGER NOT NULL DEFAULT 0",
        "issues_resolved INTEGER NOT NULL DEFAULT 0",
    ];
    for (i, col) in mcols.iter().enumerate() {
        if !mflags[i] {
            sqlx::query(&format!("ALTER TABLE metrics_daily ADD COLUMN {col}"))
                .execute(pool)
                .await?;
        }
    }

    // Focus sessions table
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS focus_sessions (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL,
            words_written INTEGER NOT NULL DEFAULT 0,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
        )",
    )
    .execute(pool)
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    /// The five columns this migration exists to remove.
    const CLOUD_COLUMNS: [&str; 5] = [
        "cloud_id",
        "cloud_synced",
        "cloud_path",
        "offline_enabled",
        "last_cloud_sync",
    ];

    async fn empty_pool() -> sqlx::SqlitePool {
        SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .expect("in-memory database")
    }

    async fn columns(pool: &sqlx::SqlitePool, table: &str) -> Vec<String> {
        sqlx::query(&format!("PRAGMA table_info({table})"))
            .fetch_all(pool)
            .await
            .expect("table_info")
            .iter()
            .map(|row| row.get::<String, _>("name"))
            .collect()
    }

    /// An `objects` table from before `ref_id` was promoted to a column, with
    /// the value reachable only inside the JSON blob.
    async fn legacy_objects(pool: &sqlx::SqlitePool) {
        sqlx::query(
            "CREATE TABLE objects (
                uuid TEXT PRIMARY KEY,
                object_type TEXT NOT NULL,
                name TEXT NOT NULL,
                document_path TEXT NOT NULL,
                start_line INTEGER NOT NULL,
                end_line INTEGER NOT NULL,
                start_col INTEGER NOT NULL DEFAULT 0,
                end_col INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL,
                metadata TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
        )
        .execute(pool)
        .await
        .expect("legacy objects table");

        for (uuid, blob) in [
            (
                "u1",
                r#"{"type":"CodeBlock","language":"python","ref_id":"load-csv"}"#,
            ),
            (
                "u2",
                r#"{"type":"CodeBlock","language":"bash","ref_id":null}"#,
            ),
            ("u3", r#"{"type":"Table","ref_id":"sales"}"#),
        ] {
            sqlx::query(
                "INSERT INTO objects (uuid, object_type, name, document_path, start_line, end_line, content_hash, created_at, updated_at) \
                 VALUES (?, ?, 'Code Block 4f23416b', 'a.md', 1, 3, 'h', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .bind(uuid)
            .bind(blob)
            .execute(pool)
            .await
            .expect("legacy row");
        }
    }

    #[tokio::test]
    async fn an_existing_workspace_gains_a_ref_id_column() {
        let pool = empty_pool().await;
        legacy_objects(&pool).await;

        migrate_database(&pool).await.expect("migrate");

        assert!(columns(&pool, "objects")
            .await
            .contains(&"ref_id".to_string()));
    }

    #[tokio::test]
    async fn existing_rows_are_backfilled_so_nothing_needs_reindexing() {
        // Without the backfill an existing workspace would stay unsearchable
        // until every document happened to be re-indexed.
        let pool = empty_pool().await;
        legacy_objects(&pool).await;

        migrate_database(&pool).await.expect("migrate");

        let value = |uuid: &'static str| {
            let pool = pool.clone();
            async move {
                sqlx::query("SELECT ref_id FROM objects WHERE uuid = ?")
                    .bind(uuid)
                    .fetch_one(&pool)
                    .await
                    .expect("row")
                    .get::<Option<String>, _>("ref_id")
            }
        };

        assert_eq!(value("u1").await, Some("load-csv".to_string()));
        assert_eq!(value("u3").await, Some("sales".to_string()));
        // A block with no `ref=` has nothing to backfill.
        assert_eq!(value("u2").await, None);
    }

    #[tokio::test]
    async fn migrating_an_already_migrated_workspace_changes_nothing() {
        let pool = empty_pool().await;
        legacy_objects(&pool).await;

        migrate_database(&pool).await.expect("first");
        migrate_database(&pool).await.expect("second");

        let refs: Vec<Option<String>> = sqlx::query("SELECT ref_id FROM objects ORDER BY uuid")
            .fetch_all(&pool)
            .await
            .expect("rows")
            .iter()
            .map(|row| row.get("ref_id"))
            .collect();

        assert_eq!(
            refs,
            vec![
                Some("load-csv".to_string()),
                None,
                Some("sales".to_string())
            ]
        );
    }

    /// A `documents` table as it stood before the cloud columns were dropped.
    async fn legacy_documents(pool: &sqlx::SqlitePool) {
        sqlx::query(
            "CREATE TABLE documents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                content TEXT NOT NULL DEFAULT '',
                file_path TEXT,
                stage TEXT NOT NULL DEFAULT 'write',
                focus_mode INTEGER NOT NULL DEFAULT 0,
                cloud_id TEXT,
                cloud_synced INTEGER NOT NULL DEFAULT 0,
                cloud_path TEXT,
                offline_enabled INTEGER NOT NULL DEFAULT 0,
                last_cloud_sync TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
        )
        .execute(pool)
        .await
        .expect("legacy schema");
    }

    #[tokio::test]
    async fn a_fresh_database_has_no_cloud_columns() {
        let pool = empty_pool().await;
        migrate_database(&pool).await.expect("migrate");

        let names = columns(&pool, "documents").await;
        for column in CLOUD_COLUMNS {
            assert!(
                !names.contains(&column.to_string()),
                "{column} should be gone"
            );
        }
    }

    #[tokio::test]
    async fn an_existing_database_loses_them() {
        let pool = empty_pool().await;
        legacy_documents(&pool).await;

        migrate_database(&pool).await.expect("migrate");

        let names = columns(&pool, "documents").await;
        for column in CLOUD_COLUMNS {
            assert!(
                !names.contains(&column.to_string()),
                "{column} should be dropped"
            );
        }
    }

    #[tokio::test]
    async fn the_documents_survive() {
        // The point of dropping rather than recreating. All five columns
        // described a copy in a service that no longer exists; the document
        // itself is untouched.
        let pool = empty_pool().await;
        legacy_documents(&pool).await;
        sqlx::query(
            "INSERT INTO documents (id, title, content, file_path, stage, cloud_id, created_at, updated_at)
             VALUES ('d1', 'Chapter One', '# Real content', '/notes/ch1.md', 'write', 'firestore-abc', 'x', 'y')",
        )
        .execute(&pool)
        .await
        .expect("insert");

        migrate_database(&pool).await.expect("migrate");

        let row = sqlx::query("SELECT title, content, file_path FROM documents WHERE id = 'd1'")
            .fetch_one(&pool)
            .await
            .expect("select");
        assert_eq!(row.get::<String, _>("title"), "Chapter One");
        assert_eq!(row.get::<String, _>("content"), "# Real content");
        assert_eq!(row.get::<String, _>("file_path"), "/notes/ch1.md");
    }

    #[tokio::test]
    async fn running_it_twice_is_a_no_op() {
        // Every boot runs this. A drop that threw the second time would mean
        // the app opened a workspace exactly once.
        let pool = empty_pool().await;
        legacy_documents(&pool).await;

        migrate_database(&pool).await.expect("first");
        migrate_database(&pool).await.expect("second");
        migrate_database(&pool).await.expect("third");

        assert!(columns(&pool, "documents")
            .await
            .contains(&"word_count".to_string()));
    }

    #[tokio::test]
    async fn a_legacy_database_still_gains_the_newer_columns() {
        // The additive half of this function has to keep working across the
        // destructive one: `word_count`, `excerpt` and `file_created_at` were
        // added after the cloud columns and before they were removed.
        let pool = empty_pool().await;
        legacy_documents(&pool).await;

        migrate_database(&pool).await.expect("migrate");

        let names = columns(&pool, "documents").await;
        for column in ["word_count", "excerpt", "file_created_at"] {
            assert!(
                names.contains(&column.to_string()),
                "{column} should be added"
            );
        }
    }
}
