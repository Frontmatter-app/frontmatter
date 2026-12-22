use tauri::menu::{CheckMenuItem, ContextMenu, Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(not(target_os = "macos"))]
use tauri::{LogicalPosition, Position};
use tauri::{Manager, Window};

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct ContextMenuItemDef {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub checked: Option<bool>,
    #[serde(default)]
    pub is_separator: Option<bool>,
    #[serde(default)]
    pub accelerator: Option<String>,
    #[serde(default)]
    pub subitems: Option<Vec<ContextMenuItemDef>>,
}

fn ensure_cm_id(id: &str) -> String {
    if id.starts_with("cm:") {
        id.to_string()
    } else {
        format!("cm:{}", id)
    }
}

fn append_items<R: tauri::Runtime, M: tauri::Manager<R>>(
    app: &M,
    parent_menu: Option<&Menu<R>>,
    parent_sub: Option<&Submenu<R>>,
    items: Vec<ContextMenuItemDef>,
) -> Result<(), String> {
    let attach = |entry: &dyn tauri::menu::IsMenuItem<R>| -> Result<(), String> {
        if let Some(m) = parent_menu {
            m.append(entry).map_err(|e| e.to_string())
        } else if let Some(s) = parent_sub {
            s.append(entry).map_err(|e| e.to_string())
        } else {
            Ok(())
        }
    };

    for item in items {
        if item.is_separator.unwrap_or(false) {
            let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
            attach(&sep)?;
        } else if let Some(subitems) = item.subitems {
            let sub = Submenu::new(app, &item.label, item.enabled.unwrap_or(true))
                .map_err(|e| e.to_string())?;
            append_items(app, None, Some(&sub), subitems)?;
            attach(&sub)?;
        } else if let Some(checked) = item.checked {
            let id = ensure_cm_id(&item.id);
            let check_item = CheckMenuItem::with_id(
                app,
                &id,
                &item.label,
                item.enabled.unwrap_or(true),
                checked,
                item.accelerator.as_deref(),
            )
            .map_err(|e| e.to_string())?;
            attach(&check_item)?;
        } else {
            let id = ensure_cm_id(&item.id);
            let m_item = MenuItem::with_id(
                app,
                &id,
                &item.label,
                item.enabled.unwrap_or(true),
                item.accelerator.as_deref(),
            )
            .map_err(|e| e.to_string())?;
            attach(&m_item)?;
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn show_context_menu(
    window: Window,
    items: Vec<ContextMenuItemDef>,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    let app = window.app_handle();
    let menu = Menu::new(app).map_err(|e| e.to_string())?;
    append_items(app, Some(&menu), None, items)?;

    // On macOS, `muda::show_context_menu` computes `view_rect.size.height - pos.y`
    // without checking `NSView.isFlipped()` (which is true on tao/wry's root view),
    // inverting the vertical popup coordinate. `menu.popup(window)` uses
    // `NSEvent::mouseLocation()` in global screen coordinates and always opens
    // right at the live cursor.
    #[cfg(target_os = "macos")]
    {
        let _ = (x, y);
        menu.popup(window).map_err(|e| e.to_string())?;
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let (Some(x_pos), Some(y_pos)) = (x, y) {
            let pos = Position::Logical(LogicalPosition::new(x_pos, y_pos));
            menu.popup_at(window, pos).map_err(|e| e.to_string())?;
        } else {
            menu.popup(window).map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}
