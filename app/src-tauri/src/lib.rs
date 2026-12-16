//! Redline's desktop shell. It runs the Redline service (service/redline.mjs: the OpenAI API the coding agents use,
//! downloads, the phone bridge) with the Node it ships with, keeps a tray icon, and shows the management window.
//! Closing the window leaves everything running; Quit in the tray stops the service and frees the GPU.
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_updater::{Update, UpdaterExt};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

#[derive(Default)]
struct Service(Mutex<Option<Child>>, Mutex<Option<String>>); // the node process, or why it couldn't start
#[derive(Default)]
struct Pending(Mutex<Option<(Update, Vec<u8>)>>); // a downloaded, signature-checked update waiting to install

/// Node (a plain copy, named so that Task Manager and the installer can tell it from other Nodes) and the service,
/// both shipped as resources; in `tauri dev` they sit in the repo.
fn service_paths(app: &AppHandle) -> (PathBuf, PathBuf) {
    // resource_dir() is a verbatim \\?\ path, which Node can't resolve its imports from
    let dir = app.path().resource_dir().map(|d| PathBuf::from(d.to_string_lossy().trim_start_matches(r"\\?\").to_string()));
    match dir {
        Ok(d) if !cfg!(debug_assertions) => (d.join("redline-service.exe"), d.join("service").join("redline.mjs")),
        _ => {
            let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
            (here.join("redline-service.exe"), here.join("../../service/redline.mjs"))
        }
    }
}

fn start_service(app: &AppHandle) {
    let state = app.state::<Service>();
    let log = dirs_log(app);
    let (node, script) = service_paths(app);
    let child = std::fs::File::create(&log).and_then(|out| {
        let err = out.try_clone()?;
        Command::new(node).arg(script).stdin(Stdio::null()).stdout(out).stderr(err)
            .creation_flags(CREATE_NO_WINDOW).spawn()
    });
    match child {
        Ok(c) => *state.0.lock().unwrap() = Some(c),
        Err(e) => *state.1.lock().unwrap() = Some(format!("Couldn't start the Redline service: {e}. Installing Redline again fixes a missing file.")),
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
        // TensorRT runs inside WSL, out of taskkill's reach. Does nothing on a PC without it
        let _ = Command::new("wsl").args(["--terminate", "Redline"])
            .stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).status();
    }
}

/// GET on the local service; None when nothing answers. HTTP/1.0, so the service closes the connection when done.
fn service_get(path: &str) -> Option<String> {
    let mut s = TcpStream::connect_timeout(&"127.0.0.1:47800".parse().unwrap(), Duration::from_secs(2)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    s.write_all(format!("GET {path} HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").as_bytes()).ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    Some(out)
}

/// Updating from 1.0.1 or older exits without stopping the service, which keeps the port and the GPU. A Redline
/// service of another version can only be such a leftover, so stop it (and its llama-server) before starting ours.
fn stop_stale_service() {
    let Some(status) = service_get("/api/status") else { return };
    if !status.contains("\"version\":\"") || status.contains(&format!("\"version\":\"{}\"", env!("CARGO_PKG_VERSION"))) {
        return; // not Redline, or this version (a dev service)
    }
    let Ok(out) = Command::new("netstat").args(["-ano", "-p", "tcp"]).creation_flags(CREATE_NO_WINDOW).output() else { return };
    let listing = String::from_utf8_lossy(&out.stdout);
    let pid = listing.lines().map(|l| l.split_whitespace().collect::<Vec<_>>())
        .find(|c| c.len() == 5 && c[1] == "127.0.0.1:47800" && c[3] == "LISTENING").map(|c| c[4].to_string());
    if let Some(pid) = pid {
        let _ = Command::new("taskkill").args(["/PID", &pid, "/T", "/F"])
            .stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).status();
        std::thread::sleep(Duration::from_secs(1)); // let Windows release the port
    }
}

/// Checks GitHub at start and every 6 hours and downloads any update in the background. It installs once Redline
/// is idle with its window closed, so it never restarts under an agent run or someone using the window; the
/// header's button installs right away. The installer restarts Redline with the same arguments (--background stays).
fn auto_update(app: AppHandle) {
    if cfg!(debug_assertions) {
        return; // `tauri dev` would install the release over the installed copy
    }
    std::thread::spawn(move || {
        let mut checked: Option<Instant> = None;
        loop {
            std::thread::sleep(Duration::from_secs(60));
            let ready = app.state::<Pending>().0.lock().unwrap().is_some();
            if !ready && checked.is_none_or(|t| t.elapsed() > Duration::from_secs(6 * 3600)) {
                checked = Some(Instant::now());
                if let Some(version) = tauri::async_runtime::block_on(fetch_update(&app)) {
                    let _ = app.emit("update-ready", version);
                }
                continue;
            }
            let open = app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false);
            if ready && !open && service_get("/api/idle").is_some_and(|r| r.contains("\"idle\":true")) {
                let _ = install_update(app.clone());
            }
        }
    });
}

async fn fetch_update(app: &AppHandle) -> Option<String> {
    let handle = app.clone();
    // The updater ends the app with process::exit, which skips RunEvent::Exit, so stop the service here
    let update = app.updater_builder().on_before_exit(move || stop_service(&handle)).build().ok()?.check().await.ok()??;
    let bytes = update.download(|_, _| {}, || {}).await.ok()?; // checks the signature against tauri.conf.json's key
    let version = update.version.clone();
    *app.state::<Pending>().0.lock().unwrap() = Some((update, bytes));
    Some(version)
}

/// The version downloaded and waiting to install, if any.
#[tauri::command]
fn update_version(app: AppHandle) -> Option<String> {
    app.state::<Pending>().0.lock().unwrap().as_ref().map(|(u, _)| u.version.clone())
}

/// Installs the downloaded update: Redline closes, the installer runs without questions, and Redline starts again.
#[tauri::command]
fn install_update(app: AppHandle) -> Result<(), String> {
    let pending = app.state::<Pending>().0.lock().unwrap().take();
    let (update, bytes) = pending.ok_or("No update is downloaded.")?;
    update.install(bytes).map_err(|e| e.to_string()) // only returns if the installer couldn't start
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

/// Opens a web page in the user's browser.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Only https links can be opened.".into());
    }
    Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).spawn().map(drop).map_err(|e| e.to_string())
}

/// WebView2 keeps drawing, at the screen's full rate, in a hidden or minimized window until it's told to stop.
fn draw(app: &AppHandle, on: bool) {
    if let Some(w) = app.get_webview_window("main") {
        let view: &tauri::Webview = w.as_ref();
        let _ = if on { view.show() } else { view.hide() };
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        draw(app, true);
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
        .manage(Service::default())
        .manage(Pending::default())
        .invoke_handler(tauri::generate_handler![service_error, get_background, set_background, update_version, install_update, open_url])
        .setup(|app| {
            let handle = app.handle();
            tray(handle)?;
            stop_stale_service();
            start_service(handle);
            auto_update(handle.clone());
            // The window starts hidden (tauri.conf.json); a sign-in launch leaves it that way.
            if std::env::args().any(|a| a == "--background") {
                draw(handle, false);
            } else {
                show(handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
                draw(window.app_handle(), false);
            }
            // minimizing sizes it to nothing
            WindowEvent::Resized(s) => draw(window.app_handle(), s.width > 0 && window.is_visible().unwrap_or(true)),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building Redline")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_service(app);
            }
        });
}
