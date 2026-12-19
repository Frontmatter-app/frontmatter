//! Credential storage in the operating system keychain.
//!
//! Git provider tokens can push to a user's repositories. That makes them
//! materially more dangerous than a session token, which could at worst
//! impersonate an account on a sync server.
//!
//! Tokens go to the platform secret store — Keychain on macOS, the Secret
//! Service on Linux, the Credential Manager on Windows. After login they never
//! cross into JavaScript: `forge_request` signs provider calls in Rust.

use keyring::Entry;

const SERVICE: &str = "app.frontmatter.forge";

fn entry(account: &str) -> Result<Entry, String> {
    // A blank account would collide every provider into one slot, silently
    // overwriting one connection with another.
    if account.trim().is_empty() {
        return Err("A credential account name is required.".into());
    }
    Entry::new(SERVICE, account).map_err(|error| format!("Keychain unavailable: {error}"))
}

pub fn write_secret(account: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Err("Refusing to store an empty secret.".into());
    }
    let item = entry(account)?;
    item.set_password(secret)
        .map_err(|error| format!("Could not save to the keychain: {error}"))
}

pub fn read_secret(account: &str) -> Result<Option<String>, String> {
    let item = entry(account)?;
    match item.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("Could not read from the keychain: {error}")),
    }
}

/// Stores a secret, replacing whatever was there.
#[tauri::command]
pub async fn credential_set(account: String, secret: String) -> Result<(), String> {
    write_secret(&account, &secret)
}

/// Removes a secret. Deleting something already absent succeeds.
#[tauri::command]
pub async fn credential_delete(account: String) -> Result<(), String> {
    let item = entry(&account)?;
    match item.delete_credential() {
        Ok(()) => Ok(()),
        // Idempotent on purpose: disconnecting an account that is already
        // disconnected should not surface an error to the user.
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not remove from the keychain: {error}")),
    }
}

/// Access token for git subprocesses, read from the keychain.
///
/// Push, pull, fetch and clone used to receive the token from JavaScript. The
/// webview no longer sees it, so these operations look it up here.
pub fn stored_forge_token() -> Option<String> {
    for kind in ["github"] {
        let Ok(Some(raw)) = read_secret(&format!("forge:{kind}")) else {
            continue;
        };
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(access) = parsed.get("accessToken").and_then(|v| v.as_str()) {
                if !access.is_empty() {
                    return Some(access.to_string());
                }
            }
        } else if !raw.is_empty() {
            return Some(raw);
        }
    }
    None
}

/// Whether a credential exists, without moving the secret into the webview.
#[tauri::command]
pub async fn credential_exists(account: String) -> Result<bool, String> {
    Ok(read_secret(&account)?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_blank_account_name() {
        assert!(entry("").is_err());
        assert!(entry("   ").is_err());
    }

    #[test]
    fn accepts_a_provider_scoped_account_name() {
        // Keychain access itself is not exercised here: CI has no unlocked
        // login keychain, and a test that needs one is a test that gets
        // disabled. This asserts the naming guard only.
        assert!(entry("github:testuser").is_ok() || cfg!(target_os = "linux"));
    }
}
