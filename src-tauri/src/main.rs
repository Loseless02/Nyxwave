#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::ipc::{InvokeBody, Request};
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

const MAX_PROJECT_BYTES: u64 = 20 * 1024 * 1024;
const BG: Color = Color(7, 6, 13, 255);
static POPOUT_ID: AtomicU32 = AtomicU32::new(0);

fn header<'a>(req: &'a Request<'_>, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Ask where to save, then write the raw request body there. Returns the chosen path.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let kind = header(&request, "x-kind").unwrap_or("wav");
    let name: String = header(&request, "x-name")
        .unwrap_or("nyxwave.wav")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .collect();
    let (label, ext) = if kind == "nyx" { ("Nyxwave projesi", "nyx") } else { ("WAV ses", "wav") };
    let picked = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter(label, &[ext])
        .blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// Pick a project file and return its text.
#[tauri::command]
async fn open_project(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Nyxwave projesi", &["nyx", "json"])
        .blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_PROJECT_BYTES {
        return Err("file too large".into());
    }
    fs::read_to_string(&path).map(Some).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_file, open_project])
        .setup(|app| {
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Nyxwave")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1000.0, 620.0)
                .center()
                .decorations(false)
                .shadow(true)
                .background_color(BG)
                // Let the page receive dropped audio files (HTML5 drag & drop).
                .disable_drag_drop_handler()
                // Panels popped out with window.open() become real windows that keep
                // window.opener, so the main window keeps driving them (one audio engine).
                .on_new_window(move |_url, features| {
                    let n = POPOUT_ID.fetch_add(1, Ordering::Relaxed);
                    let built = WebviewWindowBuilder::new(
                        &handle,
                        format!("panel-{n}"),
                        WebviewUrl::External("about:blank".parse().unwrap()),
                    )
                    .window_features(features)
                    .title("Nyxwave")
                    .background_color(BG)
                    .on_document_title_changed(|w, title| {
                        let _ = w.set_title(&title);
                    })
                    .build();
                    match built {
                        Ok(window) => NewWindowResponse::Create { window },
                        Err(_) => NewWindowResponse::Deny,
                    }
                })
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window quits, even if panel windows are still open.
            if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Nyxwave");
}
