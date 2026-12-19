use tauri::menu::{CheckMenuItem, ContextMenu, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{LogicalPosition, Manager, Position, Window};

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

#[tauri::command]
pub async fn show_context_menu(
    window: Window,
    items: Vec<ContextMenuItemDef>,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    let app = window.app_handle();
    let menu = Menu::new(app).map_err(|e| e.to_string())?;

    for item in items {
        if item.is_separator.unwrap_or(false) {
            let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
            menu.append(&sep).map_err(|e| e.to_string())?;
        } else if let Some(subitems) = item.subitems {
            let sub = Submenu::new(app, &item.label, item.enabled.unwrap_or(true))
                .map_err(|e| e.to_string())?;
            for subitem in subitems {
                if subitem.is_separator.unwrap_or(false) {
                    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
                    sub.append(&sep).map_err(|e| e.to_string())?;
                } else if let Some(checked) = subitem.checked {
                    let id = ensure_cm_id(&subitem.id);
                    let check_item = CheckMenuItem::with_id(
                        app,
                        &id,
                        &subitem.label,
                        subitem.enabled.unwrap_or(true),
                        checked,
                        subitem.accelerator.as_deref(),
                    )
                    .map_err(|e| e.to_string())?;
                    sub.append(&check_item).map_err(|e| e.to_string())?;
                } else {
                    let id = ensure_cm_id(&subitem.id);
                    let m_item = MenuItem::with_id(
                        app,
                        &id,
                        &subitem.label,
                        subitem.enabled.unwrap_or(true),
                        subitem.accelerator.as_deref(),
                    )
                    .map_err(|e| e.to_string())?;
                    sub.append(&m_item).map_err(|e| e.to_string())?;
                }
            }
            menu.append(&sub).map_err(|e| e.to_string())?;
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
            menu.append(&check_item).map_err(|e| e.to_string())?;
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
            menu.append(&m_item).map_err(|e| e.to_string())?;
        }
    }

    if let (Some(x_pos), Some(y_pos)) = (x, y) {
        let pos = Position::Logical(LogicalPosition::new(x_pos, y_pos));
        menu.popup_at(window, pos).map_err(|e| e.to_string())?;
    } else {
        menu.popup(window).map_err(|e| e.to_string())?;
    }

    Ok(())
}
