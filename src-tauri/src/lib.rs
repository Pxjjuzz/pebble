use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter};

const MENU_TOGGLE: &str = "toggle-visibility";
const MENU_RESET: &str = "reset-position";
const MENU_QUIT: &str = "quit";

/// Event the frontend listens for. The menu itself lives in Rust, but window
/// visibility, position and click-through polling are owned by the webview, so
/// toggle/reset are handed over as events; quit is handled here directly.
const MENU_ACTION_EVENT: &str = "menu-action";

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let toggle = MenuItem::with_id(app, MENU_TOGGLE, "Show / Hide", true, None::<&str>)?;
    let reset = MenuItem::with_id(app, MENU_RESET, "Reset Position", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit", true, None::<&str>)?;
    Menu::with_items(app, &[&toggle, &reset, &separator, &quit])
}

/// Single handler shared by the tray menu and the right-click context menu.
fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        MENU_TOGGLE => {
            let _ = app.emit(MENU_ACTION_EVENT, "toggle");
        }
        MENU_RESET => {
            let _ = app.emit(MENU_ACTION_EVENT, "reset-position");
        }
        MENU_QUIT => app.exit(0),
        _ => {}
    }
}

/// Right-clicking the pet pops up the same menu as the tray, at the cursor.
#[tauri::command]
fn popup_context_menu(app: AppHandle, window: tauri::Window) -> Result<(), String> {
    let menu = build_menu(&app).map_err(|error| error.to_string())?;
    window.popup_menu(&menu).map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .invoke_handler(tauri::generate_handler![popup_context_menu])
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            let icon = app
                .default_window_icon()
                .cloned()
                .ok_or("default window icon is missing")?;

            let tray = TrayIconBuilder::with_id("pebble-tray")
                .icon(icon.clone())
                .menu(&menu)
                .tooltip("Pebble")
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| handle_menu_event(app, event.id().as_ref()));

            // On macOS draw the tray icon as a template so it follows the
            // menu bar's light/dark appearance.
            #[cfg(target_os = "macos")]
            let tray = tray.icon_templated(icon);

            tray.build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Pebble");
}
