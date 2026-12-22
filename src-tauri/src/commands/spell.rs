//! The laptop's own spell checker.
//!
//! macOS, Windows, and most Linux desktops already ship a dictionary, a
//! dialect, and a list of words the user has taught the machine. This module
//! is the door to that dictionary: suggestions for a misspelled word, and
//! "learn this word" so a name or a product term stops being flagged.
//!
//! The webview already draws the native underlines when `spellcheck` is on.
//! What it cannot do, once the editor replaces the native right-click menu, is
//! offer those suggestions or learn a word. That is what these commands are
//! for.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellCheckResult {
    /// False when this build has no way to query the OS dictionary.
    pub available: bool,
    pub misspelled: bool,
    pub suggestions: Vec<String>,
}

/// Turns on continuous spell checking before the webview is created.
///
/// WKWebView reads `WebContinuousSpellCheckingEnabled` once, at creation.
/// Leaving it unset is why a Tauri window can look as though spell check is
/// off even though `spellcheck="true"` is on the editor.
pub fn enable_continuous_spellchecking() {
    #[cfg(target_os = "macos")]
    macos::enable_continuous_spellchecking();
}

#[tauri::command]
pub fn spell_available() -> bool {
    backend_available()
}

#[tauri::command]
pub fn spell_check_word(word: String) -> SpellCheckResult {
    let trimmed = word.trim();
    if trimmed.is_empty() {
        return SpellCheckResult {
            available: backend_available(),
            misspelled: false,
            suggestions: Vec::new(),
        };
    }

    match lookup(trimmed) {
        Some((misspelled, suggestions)) => SpellCheckResult {
            available: true,
            misspelled,
            suggestions,
        },
        None => SpellCheckResult {
            available: false,
            misspelled: false,
            suggestions: Vec::new(),
        },
    }
}

#[tauri::command]
pub fn spell_learn_word(word: String) -> Result<(), String> {
    let trimmed = word.trim();
    if trimmed.is_empty() {
        return Err("Nothing to learn.".into());
    }
    learn(trimmed)
}

fn backend_available() -> bool {
    #[cfg(target_os = "macos")]
    {
        true
    }
    #[cfg(not(target_os = "macos"))]
    {
        hunspell::available()
    }
}

fn lookup(word: &str) -> Option<(bool, Vec<String>)> {
    #[cfg(target_os = "macos")]
    {
        Some(macos::lookup(word))
    }
    #[cfg(not(target_os = "macos"))]
    {
        hunspell::lookup(word)
    }
}

fn learn(word: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::learn(word);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        hunspell::learn(word)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{ns_string, NSRange, NSString, NSUserDefaults};

    pub fn enable_continuous_spellchecking() {
        let defaults = NSUserDefaults::standardUserDefaults();
        defaults.setBool_forKey(true, ns_string!("WebContinuousSpellCheckingEnabled"));
        defaults.setBool_forKey(true, ns_string!("WebGrammarCheckingEnabled"));
    }

    fn prepare() {
        // NSSpellChecker talks to a system service that is not up until AppKit
        // is. A Tauri window has already done this; a unit test has not.
        if let Some(mtm) = objc2::MainThreadMarker::new() {
            let _ = objc2_app_kit::NSApplication::sharedApplication(mtm);
        }
    }

    pub fn lookup(word: &str) -> (bool, Vec<String>) {
        prepare();
        let checker = NSSpellChecker::sharedSpellChecker();
        let ns_word = NSString::from_str(word);
        let language = NSString::from_str("en");
        let misspelled = unsafe {
            checker.checkSpellingOfString_startingAt_language_wrap_inSpellDocumentWithTag_wordCount(
                &ns_word,
                0,
                Some(&language),
                false,
                0,
                std::ptr::null_mut(),
            )
        };
        if misspelled.length == 0 {
            return (false, Vec::new());
        }

        let range = NSRange {
            location: misspelled.location,
            length: misspelled.length,
        };
        let guesses = checker.guessesForWordRange_inString_language_inSpellDocumentWithTag(
            range,
            &ns_word,
            Some(&language),
            0,
        );
        let mut suggestions = Vec::new();
        if let Some(guesses) = guesses {
            let limit = guesses.count().min(6);
            for index in 0..limit {
                suggestions.push(guesses.objectAtIndex(index).to_string());
            }
        }
        (true, suggestions)
    }

    pub fn learn(word: &str) {
        prepare();
        NSSpellChecker::sharedSpellChecker().learnWord(&NSString::from_str(word));
    }
}

/// Best-effort Hunspell, used on Linux and as a Windows fallback when the
/// binary is on PATH. Native webview underlines still work without it.
#[cfg(not(target_os = "macos"))]
mod hunspell {
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn available() -> bool {
        Command::new("hunspell")
            .arg("-v")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    pub fn lookup(word: &str) -> Option<(bool, Vec<String>)> {
        if !available() {
            return None;
        }

        let mut child = Command::new("hunspell")
            .args(["-a"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;

        {
            let stdin = child.stdin.as_mut()?;
            writeln!(stdin, "{word}").ok()?;
        }

        let output = child.wait_with_output().ok()?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        // First line is the version banner. The next line is the result:
        // `*` correct, `& original count offset: sug, sug`, `# original offset`.
        let line = stdout.lines().nth(1).unwrap_or("").trim();
        if line.is_empty()
            || line.starts_with('*')
            || line.starts_with('+')
            || line.starts_with('-')
        {
            return Some((false, Vec::new()));
        }
        if let Some(rest) = line.strip_prefix("& ") {
            let suggestions = rest
                .split(':')
                .nth(1)
                .unwrap_or("")
                .split(',')
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .take(6)
                .collect();
            return Some((true, suggestions));
        }
        if line.starts_with('#') {
            return Some((true, Vec::new()));
        }
        Some((false, Vec::new()))
    }

    pub fn learn(word: &str) -> Result<(), String> {
        // Hunspell's personal dictionary is a user file; without a long-running
        // process the reliable path is the OS list. If hunspell is present,
        // `+word` is not a thing we can persist from here, so report that.
        let _ = word;
        Err("Learning a word needs the system spell checker.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_word_is_not_misspelled() {
        let result = spell_check_word("   ".into());
        assert!(!result.misspelled);
        assert!(result.suggestions.is_empty());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_flags_a_plain_misspelling_and_offers_the_correction() {
        let result = spell_check_word("teh".into());
        assert!(result.available);
        assert!(result.misspelled);
        assert!(
            result
                .suggestions
                .iter()
                .any(|item| item.eq_ignore_ascii_case("the")),
            "expected 'the' among {:?}",
            result.suggestions
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_accepts_a_correct_word() {
        let result = spell_check_word("the".into());
        assert!(result.available);
        assert!(!result.misspelled);
    }
}
