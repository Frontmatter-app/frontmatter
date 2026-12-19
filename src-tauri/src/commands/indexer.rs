use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::{info, warn};
use uuid::Uuid;

fn stable_object_uuid(doc_path: &str, line: i32) -> String {
    let ns = Uuid::NAMESPACE_URL;
    let name = format!("obj:{}:{}", doc_path, line);
    Uuid::new_v5(&ns, name.as_bytes()).simple().to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ObjectType {
    CodeBlock {
        language: String,
        id: Option<String>,
        profile: Option<String>,
        session: Option<String>,
        continue_of: Option<String>,
        before_line: Option<i32>,
        after_line: Option<i32>,
        ref_id: Option<String>,
    },
    Heading {
        level: i32,
        ref_id: Option<String>,
    },
    Image {
        url: String,
        alt: Option<String>,
        ref_id: Option<String>,
    },
    Table {
        ref_id: Option<String>,
    },
    MathBlock {
        ref_id: Option<String>,
    },
    Diagram {
        diagram_type: String,
        ref_id: Option<String>,
    },
    Output {
        output_type: String,
        parent_uuid: String,
        ref_id: Option<String>,
    },
}

/// The author's `ref="…"`, whichever kind of block carries it.
///
/// Every variant declares `ref_id`, so this reads it once rather than making
/// each call site match on the variant.
pub fn ref_id_of(object_type: &ObjectType) -> Option<String> {
    match object_type {
        ObjectType::CodeBlock { ref_id, .. }
        | ObjectType::Heading { ref_id, .. }
        | ObjectType::Image { ref_id, .. }
        | ObjectType::Table { ref_id, .. }
        | ObjectType::MathBlock { ref_id }
        | ObjectType::Diagram { ref_id, .. }
        | ObjectType::Output { ref_id, .. } => ref_id.clone(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceObject {
    pub uuid: String,
    pub object_type: ObjectType,
    pub name: String,
    pub document_path: String,
    pub start_line: i32,
    pub end_line: i32,
    pub start_col: i32,
    pub end_col: i32,
    pub content_hash: String,
    pub metadata: serde_json::Value,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceReference {
    pub id: String,
    pub document_path: String,
    pub line: i32,
    pub col: i32,
    pub object_uuid: Option<String>,
    pub output_uuid: Option<String>,
    pub marker_text: String,
    pub created_at: String,
    pub updated_at: String,
}

static CODE_BLOCK_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^```(\w+)(.*?)$").unwrap());
static CODE_BLOCK_END_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^```\s*$").unwrap());
static HEADING_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(#{1,6})\s+(.+)$").unwrap());
static IMAGE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^!\[([^\]]*)\]\(([^)]+)\)(.*)$").unwrap());
static TABLE_ROW_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^\|?(\s*[^\|]+\s*\|)+\s*[^\|]*\s*$").unwrap());
static TABLE_SEP_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$").unwrap());
static MATH_BLOCK_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\$\$(.*)$").unwrap());
static MATH_BLOCK_END_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^.*\$\$\s*(?:\{[^}]*\}\s*)?$").unwrap());
/// The opening marker of a transclusion, as the editor actually writes it.
///
/// This matched `{{ref:…}}` for as long as it existed — a syntax nothing in the
/// app ever produced. `doc_references` was therefore always empty, and the
/// commands reading it (`find_references`, `get_references_for_document`)
/// always returned nothing.
static REF_MARKER_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"<!--\s*(ref|exec):\s*([A-Za-z0-9_.\-]+)\s*-->").unwrap());
static META_PAIR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(\w+)\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|(\S+))"#).unwrap());
static INLINE_ATTRS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{([^}]*)\}\s*$").unwrap());

fn parse_inline_attrs(line: &str) -> HashMap<String, String> {
    let mut attrs = HashMap::new();
    if let Some(caps) = INLINE_ATTRS_RE.captures(line) {
        let inner = caps.get(1).unwrap().as_str();
        for pair in META_PAIR_RE.captures_iter(inner) {
            let key = pair.get(1).unwrap().as_str().to_string();
            let value = pair
                .get(2)
                .or_else(|| pair.get(3))
                .or_else(|| pair.get(4))
                .map(|m| m.as_str())
                .unwrap_or("")
                .to_string();
            attrs.insert(key, value);
        }
    }
    attrs
}

fn find_excerpt(lines: &[&str]) -> Option<String> {
    let mut h1_index = None;
    for (i, line) in lines.iter().enumerate() {
        if HEADING_RE.is_match(line) && line.trim_start().starts_with("# ") {
            h1_index = Some(i);
            break;
        }
    }
    let start = match h1_index {
        Some(idx) => idx + 1,
        None => 0,
    };
    for line in &lines[start..] {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with('#') || trimmed.starts_with("```") || trimmed.starts_with("$$") {
            continue;
        }
        let excerpt = trimmed.chars().take(250).collect::<String>();
        return if excerpt.is_empty() {
            None
        } else {
            Some(excerpt)
        };
    }
    None
}

pub struct WorkspaceIndexer {
    pool: sqlx::SqlitePool,
    workspace_path: PathBuf,
    object_names: Arc<RwLock<HashMap<String, usize>>>,
    seen_hashes: Arc<RwLock<HashMap<String, String>>>,
}

impl WorkspaceIndexer {
    pub fn new(pool: sqlx::SqlitePool, workspace_path: PathBuf) -> Self {
        Self {
            pool,
            workspace_path,
            object_names: Arc::new(RwLock::new(HashMap::new())),
            seen_hashes: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn index_workspace(&self) -> Result<(), String> {
        info!("Starting workspace index for {:?}", self.workspace_path);
        self.object_names.write().await.clear();
        self.seen_hashes.write().await.clear();

        // Sync and reconcile filesystem changes to the database
        if let Err(e) =
            crate::workspace_sync::reconcile_workspace(&self.workspace_path, &self.pool).await
        {
            warn!("Reconciliation failed: {}", e);
        }

        let files = self.collect_markdown_files(&self.workspace_path);
        let total = files.len();
        info!("Found {} markdown files", total);

        for (idx, file_path) in files.iter().enumerate() {
            if idx % 100 == 0 {
                info!("Indexing {}/{} files", idx, total);
            }
            if let Err(e) = self.index_file(file_path).await {
                warn!("Failed to index {}: {}", file_path.display(), e);
            }
        }

        info!("Workspace index complete");
        Ok(())
    }

    pub async fn index_file(&self, file_path: &Path) -> Result<(), String> {
        let content = fs::read_to_string(file_path)
            .map_err(|e| format!("Failed to read {}: {}", file_path.display(), e))?;

        let abs_path_str = file_path.to_string_lossy().to_string();
        self.index_content_string(&content, &abs_path_str).await?;

        // Persist file_created_at from filesystem metadata
        if let Ok(meta) = fs::metadata(file_path) {
            if let Ok(created) = meta.created() {
                let created_rfc: String = {
                    let dt: chrono::DateTime<chrono::Utc> = created.into();
                    dt.to_rfc3339()
                };
                let _ = sqlx::query("UPDATE documents SET file_created_at = ? WHERE file_path = ?")
                    .bind(&created_rfc)
                    .bind(&abs_path_str)
                    .execute(&self.pool)
                    .await;
            }
        }

        Ok(())
    }

    /// Index a document whose content is already in memory (no file I/O).
    /// `virtual_path` is used as the stable key in the `objects` table and
    /// for UUID derivation — it should be unique per document (e.g. the doc id).
    pub async fn index_content_string(
        &self,
        content: &str,
        virtual_path: &str,
    ) -> Result<(), String> {
        let rel_path = virtual_path;
        let lines: Vec<&str> = content.lines().collect();

        let mut objects = Vec::new();
        let mut references = Vec::new();

        let mut i = 0;
        while i < lines.len() {
            let line_num = i + 1;
            let line = lines[i];

            // Check for code blocks
            if let Some(caps) = CODE_BLOCK_RE.captures(line) {
                let lang = caps
                    .get(1)
                    .map(|m| m.as_str().to_string())
                    .unwrap_or_default();
                let meta = caps
                    .get(2)
                    .map(|m| m.as_str().trim().to_string())
                    .unwrap_or_default();
                let start_line = line_num;
                let start_col = line.find("```").unwrap_or(0) as i32;

                let mut end_line = start_line;
                let mut j = i + 1;
                while j < lines.len() {
                    if CODE_BLOCK_END_RE.is_match(lines[j]) {
                        end_line = j + 1;
                        break;
                    }
                    j += 1;
                }

                let end_col = lines[end_line - 1].find("```").unwrap_or(0) as i32;
                let code_content = lines[start_line..end_line].join("\n");
                let content_hash = self.hash_content(&code_content);

                let mut object_type = self.parse_code_block_metadata(
                    &lang,
                    &meta,
                    &code_content,
                    rel_path,
                    start_line,
                );

                let mut advance_to = end_line;
                let mut trailing_ref = None;
                if end_line < lines.len() {
                    let trailing = parse_inline_attrs(lines[end_line]);
                    if let Some(r) = trailing.get("ref").or_else(|| trailing.get("rid")) {
                        trailing_ref = Some(r.clone());
                        advance_to = end_line + 1;
                    }
                }

                if let Some(r) = trailing_ref {
                    match &mut object_type {
                        ObjectType::Diagram { ref_id, .. } if ref_id.is_none() => {
                            *ref_id = Some(r);
                        }
                        ObjectType::CodeBlock { ref_id, .. } if ref_id.is_none() => {
                            *ref_id = Some(r);
                        }
                        _ => {}
                    }
                }

                let name = self
                    .resolve_name(
                        &object_type,
                        &code_content,
                        rel_path,
                        start_line,
                        &content_hash,
                    )
                    .await;

                objects.push(WorkspaceObject {
                    uuid: stable_object_uuid(rel_path, start_line as i32),
                    object_type,
                    name,
                    document_path: rel_path.to_string(),
                    start_line: start_line as i32,
                    end_line: end_line as i32,
                    start_col,
                    end_col,
                    content_hash,
                    metadata: serde_json::json!({}),
                    created_at: chrono::Utc::now().to_rfc3339(),
                    updated_at: chrono::Utc::now().to_rfc3339(),
                });

                i = advance_to;
                continue;
            }

            // Check for display math blocks
            if MATH_BLOCK_RE.is_match(line.trim()) {
                let start_line = line_num;
                let start_col = line.find("$$").unwrap_or(0) as i32;
                let mut end_line: Option<usize> = None;

                if line.trim()[2..].contains("$$") {
                    end_line = Some(start_line);
                } else {
                    let mut j = i + 1;
                    while j < lines.len() {
                        if MATH_BLOCK_END_RE.is_match(lines[j].trim()) {
                            end_line = Some(j + 1);
                            break;
                        }
                        j += 1;
                    }
                }

                if let Some(end_line_val) = end_line {
                    let raw = lines[start_line - 1..end_line_val].join("\n");
                    let start_attrs = parse_inline_attrs(lines[start_line - 1]);
                    let end_attrs = parse_inline_attrs(lines[end_line_val - 1]);
                    let mut advance_to = end_line_val;
                    let mut trailing_ref = None;
                    if end_line_val < lines.len() {
                        let trailing = parse_inline_attrs(lines[end_line_val]);
                        if let Some(r) = trailing.get("ref").or_else(|| trailing.get("rid")) {
                            trailing_ref = Some(r.clone());
                            advance_to = end_line_val + 1;
                        }
                    }

                    let ref_id = start_attrs
                        .get("ref")
                        .or_else(|| start_attrs.get("rid"))
                        .or_else(|| end_attrs.get("ref").or_else(|| end_attrs.get("rid")))
                        .cloned()
                        .or(trailing_ref);

                    let content_hash = self.hash_content(&raw);
                    let object_type = ObjectType::MathBlock { ref_id };
                    let name = self
                        .resolve_name(&object_type, &raw, rel_path, start_line, &content_hash)
                        .await;

                    objects.push(WorkspaceObject {
                        uuid: stable_object_uuid(rel_path, start_line as i32),
                        object_type,
                        name,
                        document_path: rel_path.to_string(),
                        start_line: start_line as i32,
                        end_line: end_line_val as i32,
                        start_col,
                        end_col: lines[end_line_val - 1].len() as i32,
                        content_hash,
                        metadata: serde_json::json!({}),
                        created_at: chrono::Utc::now().to_rfc3339(),
                        updated_at: chrono::Utc::now().to_rfc3339(),
                    });

                    i = advance_to;
                    continue;
                }
            }

            // Check for headings
            if let Some(caps) = HEADING_RE.captures(line) {
                let level = caps.get(1).unwrap().as_str().len() as i32;
                let raw_text = caps.get(2).unwrap().as_str().trim().to_string();

                let attrs = parse_inline_attrs(&raw_text);
                let ref_id = attrs.get("ref").or_else(|| attrs.get("rid")).cloned();
                let text = INLINE_ATTRS_RE.replace(&raw_text, "").trim().to_string();
                let content_hash = self.hash_content(&text);

                let name = self.resolve_heading_name(&text, rel_path).await?;

                objects.push(WorkspaceObject {
                    uuid: stable_object_uuid(rel_path, line_num as i32),
                    object_type: ObjectType::Heading { level, ref_id },
                    name,
                    document_path: rel_path.to_string(),
                    start_line: line_num as i32,
                    end_line: line_num as i32,
                    start_col: 0,
                    end_col: line.len() as i32,
                    content_hash,
                    metadata: serde_json::json!({}),
                    created_at: chrono::Utc::now().to_rfc3339(),
                    updated_at: chrono::Utc::now().to_rfc3339(),
                });
            }

            // Check for standalone images
            if let Some(caps) = IMAGE_RE.captures(line) {
                let alt = caps.get(1).map(|m| m.as_str().to_string());
                let url = caps.get(2).unwrap().as_str().to_string();

                let after_md = caps.get(3).map(|m| m.as_str()).unwrap_or("");
                let attrs = parse_inline_attrs(after_md);
                let mut ref_id = attrs.get("ref").or_else(|| attrs.get("rid")).cloned();
                let mut advance_lines = 0;

                if ref_id.is_none() && i + 1 < lines.len() {
                    let trailing = parse_inline_attrs(lines[i + 1]);
                    if let Some(r) = trailing.get("ref").or_else(|| trailing.get("rid")) {
                        ref_id = Some(r.clone());
                        advance_lines = 1;
                    }
                }

                let content_hash = self.hash_content(&url);
                let name = self
                    .resolve_image_name(&url, alt.as_deref(), ref_id.as_deref(), rel_path)
                    .await?;

                objects.push(WorkspaceObject {
                    uuid: stable_object_uuid(rel_path, line_num as i32),
                    object_type: ObjectType::Image {
                        url,
                        alt: alt.clone(),
                        ref_id,
                    },
                    name,
                    document_path: rel_path.to_string(),
                    start_line: line_num as i32,
                    end_line: line_num as i32,
                    start_col: 0,
                    end_col: line.len() as i32,
                    content_hash,
                    metadata: serde_json::json!({}),
                    created_at: chrono::Utc::now().to_rfc3339(),
                    updated_at: chrono::Utc::now().to_rfc3339(),
                });

                i += 1 + advance_lines;
                continue;
            }

            // Check for tables
            if TABLE_ROW_RE.is_match(line.trim())
                && i + 1 < lines.len()
                && !lines[i + 1].trim().is_empty()
                && TABLE_SEP_RE.is_match(lines[i + 1].trim())
            {
                let start_line = line_num;
                let mut end_line = line_num;
                let mut j = i + 1;
                while j < lines.len() {
                    if lines[j].trim().is_empty()
                        || (!TABLE_ROW_RE.is_match(lines[j].trim())
                            && !TABLE_SEP_RE.is_match(lines[j].trim()))
                    {
                        break;
                    }
                    end_line = j + 1;
                    j += 1;
                }

                let raw = lines[start_line - 1..end_line].join("\n");
                let content_hash = self.hash_content(&raw);

                let attrs = parse_inline_attrs(lines[i]);
                let mut advance_to = end_line;
                let mut trailing_ref = None;
                if end_line < lines.len() {
                    let trailing = parse_inline_attrs(lines[end_line]);
                    if let Some(r) = trailing.get("ref").or_else(|| trailing.get("rid")) {
                        trailing_ref = Some(r.clone());
                        advance_to = end_line + 1;
                    }
                }
                let ref_id = attrs
                    .get("ref")
                    .or_else(|| attrs.get("rid"))
                    .cloned()
                    .or(trailing_ref);

                let name = if let Some(r) = &ref_id {
                    self.unique_name(r, "table").await
                } else {
                    self.resolve_table_name(&raw, rel_path).await?
                };

                objects.push(WorkspaceObject {
                    uuid: stable_object_uuid(rel_path, start_line as i32),
                    object_type: ObjectType::Table { ref_id },
                    name,
                    document_path: rel_path.to_string(),
                    start_line: start_line as i32,
                    end_line: end_line as i32,
                    start_col: 0,
                    end_col: lines[end_line - 1].len() as i32,
                    content_hash,
                    metadata: serde_json::json!({}),
                    created_at: chrono::Utc::now().to_rfc3339(),
                    updated_at: chrono::Utc::now().to_rfc3339(),
                });

                i = advance_to;
                continue;
            }

            // Record every transclusion opened on this line, so "where is this
            // block used?" can be answered from the index.
            for caps in REF_MARKER_RE.captures_iter(line) {
                let whole = caps.get(0).unwrap();
                let ref_id = caps.get(2).unwrap().as_str().to_string();
                let now = chrono::Utc::now().to_rfc3339();
                references.push(WorkspaceReference {
                    id: Uuid::new_v4().simple().to_string(),
                    document_path: rel_path.to_string(),
                    line: line_num as i32,
                    col: whole.start() as i32,
                    object_uuid: self.resolve_ref_id(&ref_id).await?,
                    output_uuid: None,
                    marker_text: whole.as_str().to_string(),
                    created_at: now.clone(),
                    updated_at: now,
                });
            }

            i += 1;
        }

        // Persist to database
        self.persist_objects(rel_path, objects).await?;
        self.persist_references(rel_path, references).await?;

        // Compute and persist doc-level metadata
        let word_count = content.split_whitespace().count() as i32;
        let excerpt = find_excerpt(&lines);

        // Update the documents row — may not exist yet for brand-new files, ignore if so
        let _ = sqlx::query("UPDATE documents SET word_count = ?, excerpt = ? WHERE file_path = ?")
            .bind(word_count)
            .bind(&excerpt)
            .bind(rel_path)
            .execute(&self.pool)
            .await;

        Ok(())
    }

    fn collect_markdown_files(&self, dir: &Path) -> Vec<PathBuf> {
        let mut files = Vec::new();
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if name.starts_with('.') || name == "node_modules" || name == "target" {
                            continue;
                        }
                    }
                    files.extend(self.collect_markdown_files(&path));
                } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                    if ext.eq_ignore_ascii_case("md")
                        || ext.eq_ignore_ascii_case("markdown")
                        || ext.eq_ignore_ascii_case("txt")
                    {
                        files.push(path);
                    }
                }
            }
        }
        files
    }

    fn hash_content(&self, content: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(content.as_bytes());
        format!("{:x}", hasher.finalize())
    }

    fn parse_code_block_metadata(
        &self,
        lang: &str,
        meta: &str,
        _content: &str,
        _doc: &str,
        _line: usize,
    ) -> ObjectType {
        let language = if lang.is_empty() {
            "text".to_string()
        } else {
            lang.to_string()
        };

        let mut profile: Option<String> = None;
        let mut session: Option<String> = None;
        let mut continue_of: Option<String> = None;
        let mut before_line: Option<i32> = None;
        let mut after_line: Option<i32> = None;
        let mut id: Option<String> = None;
        let mut ref_id: Option<String> = None;

        for cap in META_PAIR_RE.captures_iter(meta) {
            let key = cap.get(1).unwrap().as_str();
            let value = cap
                .get(2)
                .or_else(|| cap.get(3))
                .or_else(|| cap.get(4))
                .map(|m| m.as_str())
                .unwrap_or("");

            match key {
                "profile" | "p" => profile = Some(value.to_string()),
                "session" | "s" => session = Some(value.to_string()),
                "chain" | "c" => continue_of = Some(value.to_string()),
                "id" => id = Some(value.to_string()),
                "ref" | "rid" => ref_id = Some(value.to_string()),
                "before" | "b" => {
                    if let Ok(n) = value.parse::<i32>() {
                        before_line = Some(n);
                    }
                }
                "after" | "a" => {
                    if let Ok(n) = value.parse::<i32>() {
                        after_line = Some(n);
                    }
                }
                _ => {}
            }
        }

        if language.eq_ignore_ascii_case("mermaid") {
            return ObjectType::Diagram {
                diagram_type: "mermaid".to_string(),
                ref_id,
            };
        }

        ObjectType::CodeBlock {
            language,
            id,
            profile,
            session,
            continue_of,
            before_line,
            after_line,
            ref_id,
        }
    }

    async fn resolve_name(
        &self,
        object_type: &ObjectType,
        content: &str,
        _doc: &str,
        _line: usize,
        hash: &str,
    ) -> String {
        match object_type {
            ObjectType::CodeBlock { id, .. } => {
                if let Some(i) = id {
                    return self.unique_name(i, "code").await;
                }
                // Try to extract from first comment or function
                for l in content.lines().skip(1).take(20) {
                    let trimmed = l.trim();
                    if trimmed.starts_with('#') && trimmed.len() > 1 {
                        let name = trimmed[1..].trim().to_string();
                        if !name.is_empty() {
                            return self.unique_name(&name, "code").await;
                        }
                    }
                    if trimmed.starts_with("def ")
                        || trimmed.starts_with("function ")
                        || trimmed.starts_with("class ")
                    {
                        let name = trimmed
                            .split(['(', ' ', '{', ':'])
                            .nth(1)
                            .unwrap_or("code")
                            .to_string();
                        if !name.is_empty() {
                            return self.unique_name(&name, "code").await;
                        }
                    }
                    if trimmed.starts_with("//") && trimmed.len() > 2 {
                        let name = trimmed[2..].trim().to_string();
                        if !name.is_empty() {
                            return self.unique_name(&name, "code").await;
                        }
                    }
                }
                self.unique_name(&format!("Code Block {}", &hash[..8]), "code")
                    .await
            }
            ObjectType::Heading { .. } => {
                // Name is set separately from heading text
                "".to_string()
            }
            ObjectType::Image { url, alt, .. } => {
                if let Some(a) = alt {
                    if !a.is_empty() {
                        return self.unique_name(a, "image").await;
                    }
                }
                let filename = Path::new(url)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image");
                self.unique_name(filename, "image").await
            }
            ObjectType::Table { ref_id } => {
                if let Some(r) = ref_id {
                    self.unique_name(r, "table").await
                } else {
                    self.unique_name("Table", "table").await
                }
            }
            ObjectType::MathBlock { ref_id } => {
                if let Some(r) = ref_id {
                    self.unique_name(r, "math").await
                } else {
                    let formula = content
                        .lines()
                        .map(|line| {
                            line.trim()
                                .trim_start_matches("$$")
                                .trim_end_matches("$$")
                                .trim()
                        })
                        .find(|line| !line.is_empty() && !line.starts_with('{'))
                        .unwrap_or("Math");
                    let base_owned = formula.chars().take(36).collect::<String>();
                    let base = if base_owned.is_empty() {
                        "Math"
                    } else {
                        base_owned.as_str()
                    };
                    self.unique_name(base, "math").await
                }
            }
            ObjectType::Diagram {
                diagram_type,
                ref_id,
            } => {
                if let Some(r) = ref_id {
                    self.unique_name(r, "diagram").await
                } else {
                    self.unique_name(diagram_type, "diagram").await
                }
            }
            ObjectType::Output { .. } => self.unique_name("Output", "output").await,
        }
    }

    async fn resolve_heading_name(&self, text: &str, doc: &str) -> Result<String, String> {
        let base = text.trim().to_string();
        let mut name = base.clone();
        let mut counter = 1;
        loop {
            let key = format!("heading:{}:{}", doc, name);
            if let Some(existing) = self.object_names.read().await.get(&key) {
                if *existing == 1 {
                    break;
                }
                name = format!("{} {}", base, counter);
                counter += 1;
            } else {
                break;
            }
        }
        self.object_names
            .write()
            .await
            .entry(format!("heading:{}:{}", doc, name))
            .and_modify(|e| *e += 1)
            .or_insert(1);
        Ok(name)
    }

    async fn resolve_image_name(
        &self,
        url: &str,
        alt: Option<&str>,
        ref_id: Option<&str>,
        doc: &str,
    ) -> Result<String, String> {
        let base = ref_id
            .or(alt)
            .unwrap_or_else(|| {
                Path::new(url)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image")
            })
            .to_string();
        let mut name = base.clone();
        let mut counter = 1;
        loop {
            let key = format!("image:{}:{}", doc, name);
            if self.object_names.read().await.contains_key(&key) {
                name = format!("{} {}", base, counter);
                counter += 1;
            } else {
                break;
            }
        }
        self.object_names
            .write()
            .await
            .insert(format!("image:{}:{}", doc, name), 1);
        Ok(name)
    }

    async fn resolve_table_name(&self, raw: &str, doc: &str) -> Result<String, String> {
        let first_line = raw.lines().next().unwrap_or("Table");
        let cells: Vec<&str> = first_line
            .split('|')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        let base = if !cells.is_empty() {
            cells[0].to_string()
        } else {
            "Table".to_string()
        };
        let mut name = base.clone();
        let mut counter = 1;
        loop {
            let key = format!("table:{}:{}", doc, name);
            if self.object_names.read().await.contains_key(&key) {
                name = format!("{} {}", base, counter);
                counter += 1;
            } else {
                break;
            }
        }
        self.object_names
            .write()
            .await
            .insert(format!("table:{}:{}", doc, name), 1);
        Ok(name)
    }

    async fn unique_name(&self, base: &str, kind: &str) -> String {
        let mut name = base.to_string();
        let mut counter = 1;
        loop {
            let key = format!("{}:{}", kind, name);
            if self.object_names.read().await.contains_key(&key) {
                name = format!("{} {}", base, counter);
                counter += 1;
            } else {
                break;
            }
        }
        self.object_names
            .write()
            .await
            .insert(format!("{}:{}", kind, name), 1);
        name
    }

    /// Resolves what a marker names to the object it points at.
    ///
    /// Markers carry an author-supplied `ref=` id; older documents carry a bare
    /// UUID. Both are tried, in that order, so a workspace holding a mix of the
    /// two indexes correctly. A marker naming a block that does not exist
    /// resolves to `None` rather than failing the whole index pass — the
    /// reference is recorded as dangling, which is exactly what it is.
    async fn resolve_ref_id(&self, ref_text: &str) -> Result<Option<String>, String> {
        if let Some(stripped) = ref_text.strip_prefix("uuid:") {
            return Ok(Some(stripped.to_string()));
        }

        let pattern = format!(
            "%\"ref_id\":\"{}\"%",
            ref_text
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let by_ref = sqlx::query(
            "SELECT uuid FROM objects WHERE (ref_id = ? OR object_type LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(ref_text)
        .bind(&pattern)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        if let Some(row) = by_ref {
            return Ok(Some(row.get("uuid")));
        }

        let by_uuid = sqlx::query("SELECT uuid FROM objects WHERE uuid = ? LIMIT 1")
            .bind(ref_text)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| e.to_string())?;

        Ok(by_uuid.map(|r| r.get("uuid")))
    }

    async fn persist_objects(
        &self,
        doc_path: &str,
        objects: Vec<WorkspaceObject>,
    ) -> Result<(), String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        // Remove old objects for this document
        sqlx::query("DELETE FROM objects WHERE document_path = ?")
            .bind(doc_path)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

        for obj in objects {
            sqlx::query(
                "INSERT OR REPLACE INTO objects (uuid, object_type, name, document_path, start_line, end_line, start_col, end_col, content_hash, metadata, ref_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(&obj.uuid)
            .bind(serde_json::to_string(&obj.object_type).map_err(|e| e.to_string())?)
            .bind(&obj.name)
            .bind(&obj.document_path)
            .bind(obj.start_line)
            .bind(obj.end_line)
            .bind(obj.start_col)
            .bind(obj.end_col)
            .bind(&obj.content_hash)
            .bind(obj.metadata.to_string())
            // Promoted out of the JSON blob so it can be searched and ranked.
            .bind(ref_id_of(&obj.object_type))
            .bind(&obj.created_at)
            .bind(&obj.updated_at)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        }

        tx.commit().await.map_err(|e| e.to_string())
    }

    async fn persist_references(
        &self,
        doc_path: &str,
        references: Vec<WorkspaceReference>,
    ) -> Result<(), String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        sqlx::query("DELETE FROM doc_references WHERE document_path = ?")
            .bind(doc_path)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

        for ref_obj in references {
            sqlx::query(
                "INSERT OR REPLACE INTO doc_references (id, document_path, line, col, object_uuid, output_uuid, marker_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(&ref_obj.id)
            .bind(&ref_obj.document_path)
            .bind(ref_obj.line)
            .bind(ref_obj.col)
            .bind(&ref_obj.object_uuid)
            .bind(&ref_obj.output_uuid)
            .bind(&ref_obj.marker_text)
            .bind(&ref_obj.created_at)
            .bind(&ref_obj.updated_at)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        }

        tx.commit().await.map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn index_workspace(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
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

    let indexer = WorkspaceIndexer::new(pool.clone(), std::path::PathBuf::from(workspace_path));
    indexer.index_workspace().await
}

#[tauri::command]
pub async fn index_file(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    file_path: String,
) -> Result<(), String> {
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

    let indexer = WorkspaceIndexer::new(pool.clone(), std::path::PathBuf::from(workspace_path));
    indexer.index_file(std::path::Path::new(&file_path)).await
}

/// Index a cloud/team document from its markdown content string.
/// Called when a document has no local file_path (cloud-only).
/// Uses the document id as a stable virtual path key.
#[tauri::command]
pub async fn index_document_content(
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    document_id: String,
    markdown: String,
) -> Result<(), String> {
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

    let indexer = WorkspaceIndexer::new(pool.clone(), std::path::PathBuf::from(workspace_path));
    // Use __cloud__/<id>.md as a stable virtual path that won't clash with real files
    let virtual_path = format!("__cloud__/{}.md", document_id);
    indexer.index_content_string(&markdown, &virtual_path).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn markers(line: &str) -> Vec<(String, String)> {
        REF_MARKER_RE
            .captures_iter(line)
            .map(|c| {
                (
                    c.get(1).unwrap().as_str().to_string(),
                    c.get(2).unwrap().as_str().to_string(),
                )
            })
            .collect()
    }

    #[test]
    fn matches_the_marker_the_editor_actually_writes() {
        // The pattern used to be `{{ref:…}}`, which nothing ever produced, so
        // `doc_references` stayed empty and every reference lookup returned
        // nothing.
        assert_eq!(
            markers("<!-- ref: load-csv -->"),
            vec![("ref".to_string(), "load-csv".to_string())]
        );
    }

    #[test]
    fn matches_execution_markers_too() {
        assert_eq!(
            markers("<!-- exec: run-report -->"),
            vec![("exec".to_string(), "run-report".to_string())]
        );
    }

    #[test]
    fn accepts_author_ref_ids_and_legacy_uuids() {
        assert_eq!(markers("<!-- ref: my_block.v2 -->")[0].1, "my_block.v2");
        assert_eq!(
            markers("<!-- ref: a3f1c2d4e5b6a7c8d9e0f1a2b3c4d5e6 -->")[0].1,
            "a3f1c2d4e5b6a7c8d9e0f1a2b3c4d5e6"
        );
    }

    #[test]
    fn tolerates_whitespace_variation() {
        assert_eq!(markers("<!--ref:spaced-->")[0].1, "spaced");
        assert_eq!(markers("<!--   ref:   spaced   -->")[0].1, "spaced");
    }

    #[test]
    fn ignores_closing_markers() {
        assert!(markers("<!-- /ref -->").is_empty());
        assert!(markers("<!-- /exec -->").is_empty());
    }

    #[test]
    fn finds_every_marker_on_a_line() {
        // Only the first was recorded before, because a single `captures` call
        // replaced iteration.
        let found = markers("<!-- ref: one --> and <!-- ref: two -->");
        assert_eq!(found.len(), 2);
        assert_eq!(found[1].1, "two");
    }

    #[test]
    fn reports_the_column_of_each_marker() {
        let line = "text <!-- ref: here -->";
        let m = REF_MARKER_RE.captures(line).unwrap().get(0).unwrap();
        assert_eq!(m.start(), 5);
    }

    #[test]
    fn ignores_prose_that_merely_mentions_a_reference() {
        assert!(markers("we use {{ref:old-syntax}} no more").is_empty());
        assert!(markers("<!-- a normal comment -->").is_empty());
    }

    #[test]
    fn table_sep_regex_matches_standard_markdown_tables() {
        assert!(TABLE_SEP_RE.is_match("| :--- | :--- | :--- | :--- |"));
        assert!(TABLE_SEP_RE.is_match("|---|---|"));
        assert!(TABLE_SEP_RE.is_match("| --- | :---: | ---: |"));
        assert!(TABLE_SEP_RE.is_match("--- | ---"));
        assert!(!TABLE_SEP_RE.is_match("|"));
        assert!(!TABLE_SEP_RE.is_match("plain text"));
    }

    #[test]
    fn parse_inline_attrs_supports_ref_variants() {
        let a1 = parse_inline_attrs("{ref=\"sales-summary\"}");
        assert_eq!(a1.get("ref").map(|s| s.as_str()), Some("sales-summary"));

        let a2 = parse_inline_attrs("{rid='sales-summary'}");
        assert_eq!(a2.get("rid").map(|s| s.as_str()), Some("sales-summary"));

        let a3 = parse_inline_attrs("{ref: \"sales-summary\"}");
        assert_eq!(a3.get("ref").map(|s| s.as_str()), Some("sales-summary"));

        let a4 = parse_inline_attrs("{ref=sales-summary}");
        assert_eq!(a4.get("ref").map(|s| s.as_str()), Some("sales-summary"));
    }

    #[tokio::test]
    async fn indexing_content_extracts_ref_ids_for_all_content_types() {
        use sqlx::sqlite::SqlitePoolOptions;
        let pool = SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .expect("in-memory database");
        crate::schema::migrate_database(&pool)
            .await
            .expect("schema");

        let indexer = WorkspaceIndexer::new(pool.clone(), PathBuf::from("/test-workspace"));

        let markdown = r#"
# Demo Document

| Quarter | Target | Revenue | Growth |
| :--- | :--- | :--- | :--- |
| Q1 2026 | $100k | $112k | +12% |
{ref="sales-summary"}

```mermaid
graph LR
  A --> B
```
{ref="arch-flow"}

$$
f(x) = \frac{1}{\sqrt{2\pi}}
$$
{ref="gaussian-dist"}

![Architecture](https://example.com/logo.png)
{ref="yjs-logo"}
"#;

        indexer
            .index_content_string(markdown, "test.md")
            .await
            .expect("index content");

        let rows = sqlx::query("SELECT ref_id, object_type, name FROM objects WHERE ref_id IS NOT NULL ORDER BY ref_id ASC")
            .fetch_all(&pool)
            .await
            .expect("fetch indexed objects");

        let ref_ids: Vec<String> = rows.iter().map(|r| r.get("ref_id")).collect();
        assert_eq!(
            ref_ids,
            vec![
                "arch-flow".to_string(),
                "gaussian-dist".to_string(),
                "sales-summary".to_string(),
                "yjs-logo".to_string(),
            ]
        );
    }
}
