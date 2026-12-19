//! Signed forge HTTP, performed in Rust so the access token never enters the
//! webview.
//!
//! The adapters used to call `credential_get` and attach `Authorization`
//! themselves. That put a `repo`-scoped GitHub token in JavaScript memory,
//! where any XSS in the preview could read it. Requests now name the provider;
//! this command looks the token up, refreshes it if needed, and signs.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use super::credentials;

const GITHUB_CLIENT_ID: &str = "Ov23lioKyZe16OROpwdy";
const GITHUB_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredTokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgeHttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

fn account_key(kind: &str) -> Result<String, String> {
    match kind {
        "github" => Ok(format!("forge:{kind}")),
        _ => Err(format!("No adapter for {kind}.")),
    }
}

fn allowed_url(kind: &str, url: &str) -> bool {
    match kind {
        "github" => {
            url.starts_with("https://api.github.com/") || url.starts_with("https://github.com/")
        }
        _ => false,
    }
}

fn parse_stored(raw: &str) -> StoredTokens {
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(raw) {
        if let Some(access) = parsed.get("accessToken").and_then(|v| v.as_str()) {
            return StoredTokens {
                access_token: access.to_string(),
                refresh_token: parsed
                    .get("refreshToken")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                expires_at: parsed.get("expiresAt").and_then(|v| v.as_i64()),
            };
        }
    }
    StoredTokens {
        access_token: raw.to_string(),
        refresh_token: None,
        expires_at: None,
    }
}

async fn refresh_tokens(kind: &str, refresh_token: &str) -> Result<StoredTokens, String> {
    let (token_url, client_id) = match kind {
        "github" => (GITHUB_TOKEN_URL, GITHUB_CLIENT_ID),
        _ => return Err(format!("No adapter for {kind}.")),
    };

    let mut form = HashMap::new();
    form.insert("client_id", client_id);
    form.insert("grant_type", "refresh_token");
    form.insert("refresh_token", refresh_token);

    let raw: serde_json::Value = reqwest::Client::new()
        .post(token_url)
        .header("Accept", "application/json")
        .form(&form)
        .send()
        .await
        .map_err(|error| format!("Could not reach the provider: {error}"))?
        .json()
        .await
        .map_err(|error| format!("The provider sent an unreadable response: {error}"))?;

    let access = raw
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            raw.get("error_description")
                .or_else(|| raw.get("error"))
                .and_then(|v| v.as_str())
                .unwrap_or("The connection expired. Connect the account again.")
                .to_string()
        })?;

    let expires_in = raw.get("expires_in").and_then(|v| v.as_i64());
    let expires_at = expires_in.map(|seconds| {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        now + (seconds - 60).max(0) * 1000
    });

    Ok(StoredTokens {
        access_token: access.to_string(),
        refresh_token: raw
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or_else(|| Some(refresh_token.to_string())),
        expires_at,
    })
}

async fn access_token(kind: &str) -> Result<String, String> {
    let account = account_key(kind)?;
    let raw = credentials::read_secret(&account)?
        .ok_or_else(|| format!("Connect a {kind} account first."))?;
    let mut stored = parse_stored(&raw);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    if stored.expires_at.is_some_and(|expires| now >= expires) {
        let refresh = stored
            .refresh_token
            .as_deref()
            .ok_or("The connection expired. Connect the account again.")?;
        stored = refresh_tokens(kind, refresh).await?;
        let payload = serde_json::json!({
            "accessToken": stored.access_token,
            "refreshToken": stored.refresh_token,
            "expiresAt": stored.expires_at,
        });
        credentials::write_secret(&account, &payload.to_string())?;
    }

    Ok(stored.access_token)
}

/// Performs an authenticated request to the named forge.
#[tauri::command]
pub async fn forge_request(
    kind: String,
    method: String,
    url: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<ForgeHttpResponse, String> {
    if !allowed_url(&kind, &url) {
        return Err("Refusing to send a forge token to that URL.".into());
    }

    let token = access_token(&kind).await?;
    let client = reqwest::Client::new();
    let mut request = match method.to_uppercase().as_str() {
        "GET" => client.get(&url),
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "PATCH" => client.patch(&url),
        "DELETE" => client.delete(&url),
        other => return Err(format!("Unsupported method {other}.")),
    };

    request = request.header("Authorization", format!("Bearer {token}"));
    if let Some(headers) = headers {
        for (name, value) in headers {
            if name.eq_ignore_ascii_case("authorization") {
                continue;
            }
            request = request.header(name, value);
        }
    }
    if let Some(body) = body {
        request = request.body(body);
    }

    let response = request
        .send()
        .await
        .map_err(|error| format!("Could not reach the provider: {error}"))?;

    let status = response.status().as_u16();
    let mut out_headers = HashMap::new();
    for (name, value) in response.headers() {
        if let Ok(text) = value.to_str() {
            out_headers.insert(name.as_str().to_string(), text.to_string());
        }
    }
    let body = response
        .text()
        .await
        .map_err(|error| format!("The provider sent an unreadable response: {error}"))?;

    Ok(ForgeHttpResponse {
        status,
        headers: out_headers,
        body,
    })
}
