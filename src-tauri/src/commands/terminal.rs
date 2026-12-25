use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::io::{Read, Write};
use std::path::Path;
use tauri::{Emitter, Manager};

pub struct TerminalSession {
    pub master: Box<dyn MasterPty + Send>,
    pub writer: Box<dyn Write + Send>,
    pub child: Box<dyn portable_pty::Child + Send + Sync>,
    pub window_label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputPayload {
    pub session_id: String,
    pub data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitPayload {
    pub session_id: String,
}

fn default_shell() -> (String, Vec<String>) {
    #[cfg(windows)]
    {
        if let Ok(comspec) = std::env::var("COMSPEC") {
            if !comspec.trim().is_empty() {
                return (comspec, vec![]);
            }
        }
        ("powershell.exe".to_string(), vec![])
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty() && Path::new(s).exists())
            .unwrap_or_else(|| {
                if Path::new("/bin/zsh").exists() {
                    "/bin/zsh".to_string()
                } else {
                    "/bin/sh".to_string()
                }
            });
        // Launch as a login shell so PATH, git, gh, nvm, and user aliases are
        // loaded even when the app is opened from Finder or the Dock.
        (shell, vec!["-l".to_string()])
    }
}

/// Decodes as much valid UTF-8 as possible from `pending`, leaving any
/// incomplete trailing multi-byte sequence in `pending` for the next read.
fn drain_utf8_chunks(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if valid_len > 0 {
                    out.push_str(std::str::from_utf8(&pending[..valid_len]).unwrap_or_default());
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid_len + invalid_len);
                    }
                    None => {
                        // Incomplete multi-byte sequence at the end of the buffer;
                        // wait for the next read to complete it.
                        pending.drain(..valid_len);
                        break;
                    }
                }
            }
        }
    }
    out
}

#[tauri::command]
pub async fn terminal_spawn(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::AppState>,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let target_dir = if !cwd.trim().is_empty() && Path::new(&cwd).is_dir() {
        std::path::PathBuf::from(&cwd)
    } else {
        dirs::home_dir().ok_or_else(|| "Could not determine working directory".to_string())?
    };

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let (shell, shell_args) = default_shell();
    let mut cmd = CommandBuilder::new(&shell);
    for arg in &shell_args {
        cmd.arg(arg);
    }
    cmd.cwd(&target_dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn shell '{shell}': {e}"))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to take PTY writer: {e}"))?;

    let session_id = uuid::Uuid::new_v4().to_string();
    let window_label = window.label().to_string();

    {
        let mut sessions = state
            .terminals
            .lock()
            .map_err(|_| "Terminal state lock poisoned".to_string())?;
        sessions.insert(
            session_id.clone(),
            TerminalSession {
                master: pair.master,
                writer,
                child,
                window_label: window_label.clone(),
            },
        );
    }

    let reader_session_id = session_id.clone();
    let reader_window_label = window_label.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let data = drain_utf8_chunks(&mut pending);
                    if !data.is_empty() {
                        let _ = app.emit_to(
                            &reader_window_label,
                            "terminal-output",
                            TerminalOutputPayload {
                                session_id: reader_session_id.clone(),
                                data,
                            },
                        );
                    }
                }
                Err(_) => break,
            }
        }
        if !pending.is_empty() {
            let tail = String::from_utf8_lossy(&pending).to_string();
            let _ = app.emit_to(
                &reader_window_label,
                "terminal-output",
                TerminalOutputPayload {
                    session_id: reader_session_id.clone(),
                    data: tail,
                },
            );
        }

        if let Ok(mut sessions) = app.state::<crate::AppState>().terminals.lock() {
            sessions.remove(&reader_session_id);
        }
        let _ = app.emit_to(
            &reader_window_label,
            "terminal-exit",
            TerminalExitPayload {
                session_id: reader_session_id,
            },
        );
    });

    Ok(session_id)
}

#[tauri::command]
pub async fn terminal_write(
    state: tauri::State<'_, crate::AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    let mut sessions = state
        .terminals
        .lock()
        .map_err(|_| "Terminal state lock poisoned".to_string())?;
    let Some(session) = sessions.get_mut(&session_id) else {
        return Err("Terminal session not found".to_string());
    };
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to terminal: {e}"))?;
    session
        .writer
        .flush()
        .map_err(|e| format!("Failed to flush terminal: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn terminal_resize(
    state: tauri::State<'_, crate::AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state
        .terminals
        .lock()
        .map_err(|_| "Terminal state lock poisoned".to_string())?;
    let Some(session) = sessions.get(&session_id) else {
        return Ok(());
    };
    session
        .master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to resize terminal: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn terminal_kill(
    state: tauri::State<'_, crate::AppState>,
    session_id: String,
) -> Result<(), String> {
    let session = {
        let mut sessions = state
            .terminals
            .lock()
            .map_err(|_| "Terminal state lock poisoned".to_string())?;
        sessions.remove(&session_id)
    };
    if let Some(mut session) = session {
        let _ = session.child.kill();
    }
    Ok(())
}

/// Terminates every terminal session owned by a closing window so shell
/// processes are never orphaned.
pub fn kill_window_terminals(app: &tauri::AppHandle, window_label: &str) {
    let state = app.state::<crate::AppState>();
    let to_kill: Vec<TerminalSession> = {
        let Ok(mut sessions) = state.terminals.lock() else {
            return;
        };
        let ids: Vec<String> = sessions
            .iter()
            .filter(|(_, s)| s.window_label == window_label)
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| sessions.remove(&id))
            .collect()
    };
    for mut session in to_kill {
        let _ = session.child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drain_utf8_preserves_split_multibyte_characters() {
        let emoji = "🚀".as_bytes();
        let mut pending = vec![b'h', b'i', emoji[0], emoji[1]];
        assert_eq!(drain_utf8_chunks(&mut pending), "hi");
        assert_eq!(pending, vec![emoji[0], emoji[1]]);

        pending.extend_from_slice(&emoji[2..]);
        assert_eq!(drain_utf8_chunks(&mut pending), "🚀");
        assert!(pending.is_empty());
    }

    #[test]
    fn default_shell_returns_non_empty_command() {
        let (shell, _) = default_shell();
        assert!(!shell.trim().is_empty());
    }
}
