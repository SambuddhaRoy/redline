//! Redline's desktop shell. It runs the Redline service (service/redline.mjs: the OpenAI API OpenCode and Hermes
//! use, downloads, the phone bridge) with the system's Node, keeps a tray icon, and shows the management window.
//! Closing the window leaves everything running; Quit in the tray stops the service and frees the GPU.
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

#[derive(Default)]
struct Service(Mutex<Option<Child>>, Mutex<Option<String>>); // the node process, or why it couldn't start

/// The service ships as a resource; in `tauri dev` it sits in the repo.
fn service_path(app: &AppHandle) -> PathBuf {
    let bundled = app.path().resource_dir().map(|d| d.join("service").join("redline.mjs"));
    match bundled {
        // resource_dir() is a verbatim \\?\ path, which Node can't resolve its imports from
        Ok(p) if p.exists() => PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\").to_string()),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../service/redline.mjs"),
    }
}

fn start_service(app: &AppHandle) {
    let state = app.state::<Service>();
    let log = dirs_log(app);
    let child = std::fs::File::create(&log).and_then(|out| {
        let err = out.try_clone()?;
        Command::new("node").arg(service_path(app)).stdin(Stdio::null()).stdout(out).stderr(err)
            .creation_flags(CREATE_NO_WINDOW).spawn()
    });
    match child {
        Ok(c) => *state.0.lock().unwrap() = Some(c),
        Err(e) => *state.1.lock().unwrap() = Some(format!(
            "Couldn't start the Redline service: {e}. It needs Node.js 22 or newer from nodejs.org.")),
    }
}

fn dirs_log(app: &AppHandle) -> PathBuf {
    let dir = app.path().app_log_dir().unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&dir);
    dir.join("service.log")
}

/// /T takes llama-server and any agents the phone started down with it.
fn stop_service(app: &AppHandle) {
    if let Some(child) = app.state::<Service>().0.lock().unwrap().take() {
        let _ = Command::new("taskkill").args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).status();
    }
}

/// Why the service isn't answering: it never started, or it exited (the tail of its log says why).
#[tauri::command]
fn service_error(app: AppHandle) -> Option<String> {
    let state = app.state::<Service>();
    if let Some(e) = state.1.lock().unwrap().clone() {
        return Some(e);
    }
    let exited = state.0.lock().unwrap().as_mut().is_some_and(|c| c.try_wait().ok().flatten().is_some());
    exited.then(|| {
        let log = std::fs::read_to_string(dirs_log(&app)).unwrap_or_default();
        let tail: Vec<&str> = log.lines().rev().take(6).collect();
        format!("The Redline service stopped:\n{}", tail.into_iter().rev().collect::<Vec<_>>().join("\n"))
    })
}

fn reg(args: &[&str]) -> bool {
    Command::new("reg").args(args).stdout(Stdio::null()).stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW).status().is_ok_and(|s| s.success())
}

#[tauri::command]
fn get_background() -> bool {
    reg(&["query", RUN_KEY, "/v", "Redline"])
}

/// On: a Run entry starts Redline at sign-in with --background (tray only, no window).
#[tauri::command]
fn set_background(on: bool) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let ok = if on {
        reg(&["add", RUN_KEY, "/v", "Redline", "/t", "REG_SZ", "/d", &format!("\"{}\" --background", exe.display()), "/f"])
    } else {
        reg(&["delete", RUN_KEY, "/v", "Redline", "/f"]) || !get_background()
    };
    ok.then_some(()).ok_or_else(|| "Windows didn't accept the change to the startup list.".into())
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Redline", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Redline", true, None::<&str>)?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().cloned().expect("bundle has an icon"))
        .tooltip("Redline")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Opening Redline while it's in the tray brings that one forward instead of starting a second service.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(Service::default())
        .invoke_handler(tauri::generate_handler![service_error, get_background, set_background])
        .setup(|app| {
            let handle = app.handle();
            tray(handle)?;
            start_service(handle);
            // The window starts hidden (tauri.conf.json); a sign-in launch leaves it that way.
            if !std::env::args().any(|a| a == "--background") {
                show(handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Redline")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_service(app);
            }
        });
}
