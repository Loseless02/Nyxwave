#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod discord;

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::ipc::{InvokeBody, Request};
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

// Projects carry their vocal take and imported sounds, so they can be large.
const MAX_PROJECT_BYTES: u64 = 400 * 1024 * 1024;
const BG: Color = Color(7, 6, 13, 255);
static POPOUT_ID: AtomicU32 = AtomicU32::new(0);

fn header<'a>(req: &'a Request<'_>, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Header values are ASCII, so names and paths (Turkish letters, spaces) arrive percent-encoded.
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// "Kaydet" writes straight over the project file you opened or last saved. Only an existing,
/// absolute .nyx file is accepted; anything else falls back to asking where to save.
fn existing_project(request: &Request<'_>) -> Option<PathBuf> {
    let path = PathBuf::from(percent_decode(header(request, "x-path")?)?);
    let is_nyx = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("nyx"));
    (is_nyx && path.is_absolute() && path.is_file()).then_some(path)
}

/// Write via a temp file and rename, so a failed write never leaves half a project behind.
fn write_safely(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("nyx.tmp");
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Save the raw request body. With `x-path` (a project already on disk) it is overwritten in
/// place; otherwise a save dialog asks where. Returns the path written, or None if cancelled.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let kind = header(&request, "x-kind").unwrap_or("wav");
    if kind == "nyx" {
        if let Some(path) = existing_project(&request) {
            write_safely(&path, bytes)?;
            return Ok(Some(path.display().to_string()));
        }
        // auto-save: only ever writes over the existing file, never asks where
        if header(&request, "x-auto").is_some() {
            return Ok(None);
        }
    }
    let raw = header(&request, "x-name").unwrap_or("nyxwave.wav");
    let name: String = percent_decode(raw)
        .unwrap_or_else(|| raw.to_string())
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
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
    if kind == "nyx" { write_safely(&path, bytes)? } else { fs::write(&path, bytes).map_err(|e| e.to_string())? }
    Ok(Some(path.display().to_string()))
}

/// Pick a project file and return (path, text); the path lets "Kaydet" write back to it.
#[tauri::command]
async fn open_project(app: AppHandle) -> Result<Option<(String, String)>, String> {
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
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(Some((path.display().to_string(), text)))
}

/// Show (activity = JSON built by the front end) or clear the Discord card.
#[tauri::command]
fn discord_set(state: tauri::State<'_, discord::Discord>, client: String, activity: Option<String>) -> Result<(), String> {
    match activity {
        Some(activity) => {
            let id_ok = (15..=22).contains(&client.len()) && client.bytes().all(|b| b.is_ascii_digit());
            if !id_ok || !activity.starts_with('{') {
                return Err("invalid activity".into());
            }
            state.send(discord::Msg::Set { client, activity });
        }
        None => state.send(discord::Msg::Clear),
    }
    Ok(())
}

#[tauri::command]
fn discord_status(state: tauri::State<'_, discord::Discord>) -> String {
    state.status()
}

/// Window sizes are in 100% pixels. At 150-200% a laptop screen has fewer of those than the
/// window asks for, which pushed the title bar buttons off screen. Shrink the window (and its
/// minimum) to the work area and centre it again.
fn fit_to_screen(w: &tauri::WebviewWindow, min_w: f64, min_h: f64) {
    let Ok(Some(monitor)) = w.current_monitor() else { return };
    let Ok(size) = w.outer_size() else { return };
    let scale = monitor.scale_factor();
    let area = monitor.work_area().size.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    if size.width <= area.width && size.height <= area.height {
        return;
    }
    let (fw, fh) = (size.width.min(area.width), size.height.min(area.height));
    let _ = w.set_min_size(Some(tauri::LogicalSize::new(min_w.min(fw), min_h.min(fh))));
    let _ = w.set_size(tauri::LogicalSize::new(fw, fh));
    let _ = w.center();
}

/// The top bar needs 1440 CSS px. In a narrower window (a laptop at 150-200%, or a window made
/// small) zoom the page out like Ctrl+minus instead of letting the bar push the window buttons
/// off the side.
fn fit_zoom(w: &tauri::WebviewWindow) {
    let (Ok(size), Ok(scale)) = (w.inner_size(), w.scale_factor()) else { return };
    let width = size.to_logical::<f64>(scale).width;
    let _ = w.set_zoom((width / 1440.0).clamp(0.6, 1.0));
}

/// A Nyxwave window: "main", or "view-N" for Dosya › Yeni pencere (a second, independent
/// Nyxwave to open another project in, e.g. to compare two songs side by side).
fn build_window(app: &AppHandle, label: &str, title: &str) -> tauri::Result<tauri::WebviewWindow> {
    let handle = app.clone();
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(1440.0, 900.0)
        .min_inner_size(1000.0, 620.0)
        .center()
        .decorations(false)
        .shadow(true)
        .background_color(BG)
        // Let the page receive dropped audio files (HTML5 drag & drop).
        .disable_drag_drop_handler()
        // Panels popped out with window.open() become real windows that keep
        // window.opener, so the window that opened them keeps driving them (one audio engine).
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
        .build()
}

static VIEW_ID: AtomicU32 = AtomicU32::new(2);

// async: on Windows, building a webview window inside a synchronous command deadlocks
#[tauri::command]
async fn new_window(app: AppHandle) -> Result<(), String> {
    let n = VIEW_ID.fetch_add(1, Ordering::Relaxed);
    let w = build_window(&app, &format!("view-{n}"), &format!("Nyxwave {n}")).map_err(|e| e.to_string())?;
    fit_to_screen(&w, 1000.0, 620.0);
    fit_zoom(&w);
    // a little down and to the right of the first one, so both are visible
    if let Ok(pos) = w.outer_position() {
        let _ = w.set_position(tauri::PhysicalPosition::new(pos.x + 48 * (n as i32 - 1), pos.y + 36 * (n as i32 - 1)));
    }
    let _ = w.set_focus();
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(discord::Discord::start())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_file, open_project, discord_set, discord_status, new_window])
        .setup(|app| {
            let main = build_window(app.handle(), "main", "Nyxwave")?;
            fit_to_screen(&main, 1000.0, 620.0);
            fit_zoom(&main);
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            let nyx = label == "main" || label.starts_with("view-");
            if nyx && matches!(event, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
                if let Some(w) = window.app_handle().get_webview_window(label) {
                    fit_zoom(&w);
                }
            }
            // Closing the main window quits, even if panel windows are still open.
            if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Nyxwave");
}
