//! Optional local llama.cpp (`llama-cpp-2`) grammar model management.
//!
//! Models are downloaded only on explicit user action into
//! `<app_data_dir>/models/` and can be deleted or opted out of at any time.
//!
//! In-process inference uses the optional `local-llm` Cargo feature backed by
//! `llama-cpp-2` (which requires `cmake` and a C++ toolchain at build time).
//! Default builds compile without `cmake` while still exposing full catalog,
//! download, progress, cancel, and delete management.

use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone)]
struct CatalogEntry {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    languages: &'static str,
    filename: &'static str,
    url: &'static str,
    size_bytes: u64,
    ram_mb: u32,
    recommended: bool,
}

const CATALOG: &[CatalogEntry] = &[
    CatalogEntry {
        id: "qwen2.5-0.5b-instruct-q4_k_m",
        name: "Qwen 2.5 0.5B Instruct",
        description: "Fastest option for basic grammar and agreement fixes on low-RAM laptops.",
        languages: "Multilingual (29+ langs)",
        filename: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
        size_bytes: 491_000_000,
        ram_mb: 900,
        recommended: false,
    },
    CatalogEntry {
        id: "llama-3.2-1b-instruct-q4_k_m",
        name: "Llama 3.2 1B Instruct",
        description: "Balanced speed and grammar accuracy for everyday writing.",
        languages: "EN, DE, FR, IT, PT, HI, ES, TH",
        filename: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
        url: "https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf",
        size_bytes: 808_000_000,
        ram_mb: 1400,
        recommended: false,
    },
    CatalogEntry {
        id: "qwen2.5-1.5b-instruct-q4_k_m",
        name: "Qwen 2.5 1.5B Instruct",
        description: "Best small multilingual model for grammar, punctuation, and concise phrasing.",
        languages: "Multilingual (29+ langs)",
        filename: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
        size_bytes: 1_120_000_000,
        ram_mb: 1800,
        recommended: true,
    },
    CatalogEntry {
        id: "gemma-2-2b-it-q4_k_m",
        name: "Gemma 2 2B Instruct",
        description: "Strong natural rewrites and clarity suggestions.",
        languages: "Broad multilingual",
        filename: "gemma-2-2b-it-Q4_K_M.gguf",
        url: "https://huggingface.co/bartowski/gemma-2-2b-it-GGUF/resolve/main/gemma-2-2b-it-Q4_K_M.gguf",
        size_bytes: 1_710_000_000,
        ram_mb: 2600,
        recommended: false,
    },
    CatalogEntry {
        id: "qwen2.5-3b-instruct-q4_k_m",
        name: "Qwen 2.5 3B Instruct",
        description: "Highest local quality for complex sentences and tone.",
        languages: "Multilingual (29+ langs)",
        filename: "qwen2.5-3b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
        size_bytes: 2_100_000_000,
        ram_mb: 3200,
        recommended: false,
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub languages: String,
    pub filename: String,
    pub size_bytes: u64,
    pub ram_mb: u32,
    pub recommended: bool,
    pub downloaded: bool,
    pub downloaded_bytes: u64,
    pub path: Option<String>,
    pub downloading: bool,
    pub runtime_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelProgress {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub status: &'static str,
    pub error: Option<String>,
}

fn active_downloads() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static ACTIVE: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn find_entry(model_id: &str) -> Result<&'static CatalogEntry, String> {
    CATALOG
        .iter()
        .find(|entry| entry.id == model_id)
        .ok_or_else(|| format!("Unknown local model: {}", model_id))
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {}", e))?;
    Ok(base.join("models"))
}

fn runtime_available() -> bool {
    cfg!(feature = "local-llm")
}

#[tauri::command]
pub async fn list_local_models(app: AppHandle) -> Result<Vec<LocalModelInfo>, String> {
    let dir = models_dir(&app)?;
    let downloading_ids: Vec<String> = active_downloads()
        .lock()
        .map_err(|e| format!("Download registry lock poisoned: {}", e))?
        .keys()
        .cloned()
        .collect();

    Ok(CATALOG
        .iter()
        .map(|entry| {
            let full_path = dir.join(entry.filename);
            let metadata = std::fs::metadata(&full_path).ok();
            let downloaded = metadata.is_some();
            let downloaded_bytes = metadata.map(|m| m.len()).unwrap_or(0);
            LocalModelInfo {
                id: entry.id.to_string(),
                name: entry.name.to_string(),
                description: entry.description.to_string(),
                languages: entry.languages.to_string(),
                filename: entry.filename.to_string(),
                size_bytes: entry.size_bytes,
                ram_mb: entry.ram_mb,
                recommended: entry.recommended,
                downloaded,
                downloaded_bytes,
                path: if downloaded {
                    Some(full_path.to_string_lossy().to_string())
                } else {
                    None
                },
                downloading: downloading_ids.iter().any(|id| id == entry.id),
                runtime_available: runtime_available(),
            }
        })
        .collect())
}

#[tauri::command]
pub async fn download_local_model(
    app: AppHandle,
    model_id: String,
) -> Result<LocalModelInfo, String> {
    let entry = find_entry(&model_id)?;
    let dir = models_dir(&app)?;
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("Could not create models directory: {}", e))?;

    let final_path = dir.join(entry.filename);
    let part_path = dir.join(format!("{}.part", entry.filename));

    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = active_downloads()
            .lock()
            .map_err(|e| format!("Download registry lock poisoned: {}", e))?;
        if active.contains_key(&model_id) {
            return Err(format!("{} is already downloading.", entry.name));
        }
        active.insert(model_id.clone(), cancel_flag.clone());
    }

    let result = stream_download(&app, entry, &part_path, &final_path, &cancel_flag).await;

    if let Ok(mut active) = active_downloads().lock() {
        active.remove(&model_id);
    }

    if let Err(err) = result {
        let _ = tokio::fs::remove_file(&part_path).await;
        let _ = app.emit(
            "local-model-progress",
            LocalModelProgress {
                model_id: model_id.clone(),
                downloaded_bytes: 0,
                total_bytes: entry.size_bytes,
                status: if cancel_flag.load(Ordering::Relaxed) {
                    "cancelled"
                } else {
                    "error"
                },
                error: Some(err.clone()),
            },
        );
        return Err(err);
    }

    let downloaded_bytes = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    let _ = app.emit(
        "local-model-progress",
        LocalModelProgress {
            model_id: model_id.clone(),
            downloaded_bytes,
            total_bytes: downloaded_bytes,
            status: "completed",
            error: None,
        },
    );

    Ok(LocalModelInfo {
        id: entry.id.to_string(),
        name: entry.name.to_string(),
        description: entry.description.to_string(),
        languages: entry.languages.to_string(),
        filename: entry.filename.to_string(),
        size_bytes: entry.size_bytes,
        ram_mb: entry.ram_mb,
        recommended: entry.recommended,
        downloaded: true,
        downloaded_bytes,
        path: Some(final_path.to_string_lossy().to_string()),
        downloading: false,
        runtime_available: runtime_available(),
    })
}

async fn stream_download(
    app: &AppHandle,
    entry: &CatalogEntry,
    part_path: &PathBuf,
    final_path: &PathBuf,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    let client = reqwest::Client::new();
    let mut response = client
        .get(entry.url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Download failed with HTTP {}", response.status()));
    }

    let total_bytes = response.content_length().unwrap_or(entry.size_bytes);
    let mut file = tokio::fs::File::create(part_path)
        .await
        .map_err(|e| format!("Could not create temp model file: {}", e))?;

    let mut downloaded_bytes: u64 = 0;
    let mut last_emit: u64 = 0;

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Error reading model stream: {}", e))?
    {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Download cancelled.".to_string());
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Error writing model file: {}", e))?;
        downloaded_bytes += chunk.len() as u64;

        // Emit at most roughly every 1% / 512 KB to avoid flooding IPC.
        if downloaded_bytes - last_emit >= 512 * 1024 || downloaded_bytes == total_bytes {
            last_emit = downloaded_bytes;
            let _ = app.emit(
                "local-model-progress",
                LocalModelProgress {
                    model_id: entry.id.to_string(),
                    downloaded_bytes,
                    total_bytes,
                    status: "downloading",
                    error: None,
                },
            );
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Error flushing model file: {}", e))?;
    drop(file);

    tokio::fs::rename(part_path, final_path)
        .await
        .map_err(|e| format!("Could not finalize downloaded model: {}", e))?;

    Ok(())
}

#[tauri::command]
pub async fn cancel_local_model_download(model_id: String) -> Result<(), String> {
    if let Ok(active) = active_downloads().lock() {
        if let Some(flag) = active.get(&model_id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_local_model(app: AppHandle, model_id: String) -> Result<(), String> {
    let entry = find_entry(&model_id)?;
    let dir = models_dir(&app)?;
    let final_path = dir.join(entry.filename);
    let part_path = dir.join(format!("{}.part", entry.filename));

    if final_path.exists() {
        evict_cached_model(&final_path);
        tokio::fs::remove_file(&final_path)
            .await
            .map_err(|e| format!("Could not delete model file: {}", e))?;
    }
    if part_path.exists() {
        let _ = tokio::fs::remove_file(&part_path).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn check_grammar_local_llm(
    app: AppHandle,
    model_id: String,
    text: String,
    style_hints: Vec<String>,
    language: Option<String>,
) -> Result<String, String> {
    let entry = find_entry(&model_id)?;
    let path = models_dir(&app)?.join(entry.filename);
    if !path.exists() {
        return Err(format!("Model '{}' is not downloaded yet.", entry.name));
    }
    if text.trim().is_empty() {
        return Ok(text);
    }

    run_local_inference(path, text, style_hints, language).await
}

#[cfg(feature = "local-llm")]
fn build_prompt(text: &str, style_hints: &[String], language: Option<&str>) -> String {
    let lang_instruction = match language.map(str::trim).filter(|s| !s.is_empty()) {
        None => "Detect the language and script of the text and keep the output in that exact same language and script. Never translate or romanize.".to_string(),
        Some(lang) if lang.eq_ignore_ascii_case("auto") => {
            "Detect the language and script of the text and keep the output in that exact same language and script. Never translate or romanize.".to_string()
        }
        Some(lang) => format!("The text is written in {lang}. Correct it in {lang} only, preserving its original script and diacritics. Never translate or romanize."),
    };
    let hints = if style_hints.is_empty() {
        String::new()
    } else {
        format!("\nPreferences:\n- {}", style_hints.join("\n- "))
    };
    format!(
        "Correct grammar, spelling, punctuation, agreement, and awkward wording in the text below. \
{lang_instruction} \
Preserve the author's meaning, tone, code spans, links, and Markdown formatting. \
If no corrections are needed, return the text unchanged. \
Output ONLY the corrected text with no commentary.{hints}\n\nText:\n{text}\n\nCorrected:\n"
    )
}

#[cfg(feature = "local-llm")]
struct CachedModel {
    path: PathBuf,
    backend: llama_cpp_2::llama_backend::LlamaBackend,
    model: llama_cpp_2::model::LlamaModel,
}

#[cfg(feature = "local-llm")]
fn model_cache() -> &'static Mutex<Option<CachedModel>> {
    static CACHE: OnceLock<Mutex<Option<CachedModel>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

#[cfg(feature = "local-llm")]
fn evict_cached_model(path: &PathBuf) {
    if let Ok(mut guard) = model_cache().lock() {
        if guard.as_ref().map(|c| &c.path == path).unwrap_or(false) {
            *guard = None;
        }
    }
}

#[cfg(not(feature = "local-llm"))]
fn evict_cached_model(_path: &PathBuf) {}

#[cfg(feature = "local-llm")]
async fn run_local_inference(
    model_path: PathBuf,
    text: String,
    style_hints: Vec<String>,
    language: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        use llama_cpp_2::context::params::LlamaContextParams;
        use llama_cpp_2::llama_backend::LlamaBackend;
        use llama_cpp_2::llama_batch::LlamaBatch;
        use llama_cpp_2::model::params::LlamaModelParams;
        use llama_cpp_2::model::{AddBos, LlamaModel};
        use llama_cpp_2::sampling::LlamaSampler;
        use std::num::NonZeroU32;

        const CTX_SIZE: u32 = 2048;

        let mut cache_guard = model_cache()
            .lock()
            .map_err(|e| format!("Model cache lock poisoned: {}", e))?;

        let needs_load = cache_guard
            .as_ref()
            .map(|c| c.path != model_path)
            .unwrap_or(true);
        if needs_load {
            let backend = LlamaBackend::init().map_err(|e| format!("llama init failed: {}", e))?;
            let model_params = LlamaModelParams::default();
            let model = LlamaModel::load_from_file(&backend, &model_path, &model_params)
                .map_err(|e| format!("Failed to load model: {}", e))?;
            *cache_guard = Some(CachedModel {
                path: model_path.clone(),
                backend,
                model,
            });
        }

        let cached = cache_guard
            .as_ref()
            .ok_or("Model cache unexpectedly empty")?;
        let model = &cached.model;

        let ctx_params = LlamaContextParams::default().with_n_ctx(NonZeroU32::new(CTX_SIZE));
        let mut ctx = model
            .new_context(&cached.backend, ctx_params)
            .map_err(|e| format!("Failed to create llama context: {}", e))?;

        let prompt = build_prompt(&text, &style_hints, language.as_deref());

        let tokens = model
            .str_to_token(&prompt, AddBos::Always)
            .map_err(|e| format!("Tokenization failed: {}", e))?;

        if tokens.len() >= (CTX_SIZE as usize) - 16 {
            return Err("Text chunk is too long for the local model context window.".to_string());
        }

        let mut batch = LlamaBatch::new(CTX_SIZE as usize, 1);
        let last_idx = (tokens.len() as i32) - 1;
        for (i, token) in tokens.iter().enumerate() {
            batch
                .add(*token, i as i32, &[0], i as i32 == last_idx)
                .map_err(|e| format!("Batch add failed: {}", e))?;
        }
        ctx.decode(&mut batch)
            .map_err(|e| format!("Prompt decode failed: {}", e))?;

        let mut n_cur = batch.n_tokens();
        let remaining_ctx = (CTX_SIZE as i32) - n_cur - 4;
        let max_new = (text.len().max(64) * 2).min(remaining_ctx.max(1) as usize) as i32;
        let mut sampler = LlamaSampler::greedy();
        let mut output = String::new();

        for _ in 0..max_new {
            let token = sampler.sample(&ctx, batch.n_tokens() - 1);
            if model.is_eog_token(token) {
                break;
            }
            let piece = model
                .token_to_str(token, llama_cpp_2::model::Special::Tokenize)
                .unwrap_or_default();
            output.push_str(&piece);

            batch.clear();
            batch
                .add(token, n_cur, &[0], true)
                .map_err(|e| format!("Batch add failed: {}", e))?;
            n_cur += 1;
            ctx.decode(&mut batch)
                .map_err(|e| format!("Decode failed: {}", e))?;
        }

        let trimmed = output.trim().to_string();
        Ok(if trimmed.is_empty() { text } else { trimmed })
    })
    .await
    .map_err(|e| format!("Local inference panicked: {}", e))?
}

#[cfg(not(feature = "local-llm"))]
async fn run_local_inference(
    _model_path: PathBuf,
    _text: String,
    _style_hints: Vec<String>,
    _language: Option<String>,
) -> Result<String, String> {
    Err(
        "This build does not include the optional llama-cpp-2 runtime. Rebuild with `--features local-llm` (requires cmake) to run local model inference."
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_are_unique_and_non_empty() {
        let mut ids = std::collections::HashSet::new();
        for entry in CATALOG {
            assert!(!entry.id.is_empty());
            assert!(ids.insert(entry.id), "duplicate model id {}", entry.id);
            assert!(entry.url.starts_with("https://huggingface.co/"));
            assert!(entry.filename.ends_with(".gguf"));
            assert!(entry.size_bytes > 0);
        }
    }

    #[test]
    fn find_entry_rejects_unknown_id() {
        assert!(find_entry("does-not-exist").is_err());
        assert!(find_entry("llama-3.2-1b-instruct-q4_k_m").is_ok());
    }

    #[cfg(feature = "local-llm")]
    #[test]
    fn build_prompt_handles_auto_and_explicit_languages() {
        let auto = build_prompt("Bonjour tout le monde.", &[], Some("auto"));
        assert!(auto.contains("Detect the language"));
        assert!(auto.contains("Never translate"));

        let es = build_prompt("Hola mundo.", &["Keep it concise".into()], Some("Spanish"));
        assert!(es.contains("The text is written in Spanish"));
        assert!(es.contains("Keep it concise"));
    }
}
