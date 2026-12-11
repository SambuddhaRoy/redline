//! Redline's native shell (the app; the backend it drives is the Peregrine engine). Everything model-related lives in the backend (HTTP on 127.0.0.1:47800);
//! this side only runs bootstrap.ps1, owns the backend and phone-bridge processes, keeps the tray icon, and stores
//! chat threads on disk.
use std::io::{BufRead, BufReader};
use std::net::TcpStream;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const COMMANDS: [&str; 4] = ["check", "install", "sync", "stop"];

#[derive(Default)]
struct Backend(Mutex<Option<Child>>);

/// The phone remote's bridge (remote/bridge.mjs), run with the system's Node for as long as Redline runs.
#[derive(Default)]
struct Phone(Mutex<Option<Child>>);

/// Set while "run in the background" is on: closing the window then hides it to the tray instead of quitting.
#[derive(Default)]
struct Background(AtomicBool);

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

/// bootstrap.ps1 and remote/bridge.mjs ship as resources next to backend/; in `tauri dev` they sit in the repo.
fn resource(app: &AppHandle, rel: &str) -> PathBuf {
    let bundled = app.path().resource_dir().map(|d| d.join(rel));
    match bundled {
        Ok(p) if p.exists() => plain(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join(rel),
    }
}

fn bootstrap_path(app: &AppHandle) -> PathBuf {
    resource(app, "bootstrap.ps1")
}

/// resource_dir() is a verbatim `\\?\C:\...` path; PowerShell runs a script from one but leaves
/// $PSScriptRoot empty, so bootstrap.ps1 couldn't find backend\ next to it.
fn plain(p: PathBuf) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => p,
    }
}

fn powershell(app: &AppHandle, args: &[&str]) -> Command {
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(bootstrap_path(app))
        .args(args)
        .stdin(Stdio::null()) // a GUI app has no console stdin; PowerShell exits silently on the dead handle
        .creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Runs one bootstrap.ps1 command and forwards each JSON line it prints as it happens. Returns
/// `{code, events}` (code 0 ok, 1 error, 2 needs administrator, 3 reboot required). The events come back
/// too because channel messages can land after the command's reply, so decisions must not rely on them.
#[tauri::command]
async fn bootstrap(app: AppHandle, command: String, on_event: Channel<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !COMMANDS.contains(&command.as_str()) {
        return Err(format!("unknown command {command}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = powershell(&app, &[&command])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        // Drain stderr on its own thread so a chatty error stream can't block stdout.
        let mut err_pipe = child.stderr.take().unwrap();
        let err_reader = std::thread::spawn(move || {
            let mut s = String::new();
            let _ = std::io::Read::read_to_string(&mut err_pipe, &mut s);
            s
        });
        let mut events = Vec::new();
        for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) {
                let _ = on_event.send(v.clone());
                events.push(v);
            }
        }
        let code = child.wait().map(|s| s.code().unwrap_or(1)).map_err(|e| e.to_string())?;
        let stderr = err_reader.join().unwrap_or_default();
        let tail: String = stderr.chars().rev().take(2000).collect::<Vec<_>>().into_iter().rev().collect();
        Ok(serde_json::json!({ "code": code, "events": events, "stderr": tail, "script": bootstrap_path(&app) }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Turning WSL on needs an elevated prompt; Windows shows the UAC dialog.
#[tauri::command]
fn install_wsl(app: AppHandle) -> Result<(), String> {
    let script = bootstrap_path(&app);
    let inner = format!("-NoProfile -ExecutionPolicy Bypass -File \"{}\" install", script.display());
    Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", &format!("Start-Process powershell -Verb RunAs -Wait -ArgumentList '{inner}'")])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// `bootstrap.ps1 start` blocks for the backend's lifetime, so it runs as a child we keep.
#[tauri::command]
fn start_backend(app: AppHandle, backend: State<Backend>) -> Result<(), String> {
    let mut slot = backend.0.lock().unwrap();
    if let Some(child) = slot.as_mut() {
        if child.try_wait().map_err(|e| e.to_string())?.is_none() {
            return Ok(());
        }
    }
    let child = powershell(&app, &["start"]).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    *slot = Some(child);
    Ok(())
}

/// Stops the distro (gateway + trtllm-serve) and our child. Used on exit and before an update installs.
fn stop(app: &AppHandle) {
    let backend = app.state::<Backend>();
    let child = backend.0.lock().unwrap().take();
    if let Some(mut child) = child {
        let _ = powershell(app, &["stop"]).status();
        let _ = child.kill();
    }
}

#[tauri::command]
async fn stop_backend(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || stop(&app)).await.map_err(|e| e.to_string())
}

/// Starts the bridge. If something already holds its port (a bridge run by hand), this one exits at once and the
/// other keeps serving: both read the same ~/.redline-remote.json, so the code shown stays right.
fn start_phone(app: &AppHandle) {
    let log = app.path().app_data_dir().map(|d| {
        let _ = std::fs::create_dir_all(&d);
        d.join("phone-bridge.log")
    });
    let Ok(Ok(out)) = log.map(std::fs::File::create) else { return };
    let Ok(err) = out.try_clone() else { return };
    let child = Command::new("node")
        .arg(resource(app, "remote/bridge.mjs"))
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    // ponytail: no Node means no phone remote; the Phone screen says so, the rest of Redline doesn't care
    *app.state::<Phone>().0.lock().unwrap() = child.ok();
}

/// /T takes the agents the bridge spawned (opencode, hermes) down with it.
fn stop_phone(app: &AppHandle) {
    if let Some(child) = app.state::<Phone>().0.lock().unwrap().take() {
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

#[tauri::command]
fn phone_status(app: AppHandle) -> serde_json::Value {
    let home = PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default());
    let cfg: serde_json::Value = std::fs::read_to_string(home.join(".redline-remote.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let port = cfg["port"].as_u64().unwrap_or(47820) as u16;
    let up = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_ok();
    let log = app.path().app_data_dir().map(|d| d.join("phone-bridge.log")).unwrap_or_default();
    serde_json::json!({ "up": up, "code": cfg["code"], "port": port, "log": log })
}

fn reg(args: &[&str]) -> bool {
    Command::new("reg")
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .is_ok_and(|s| s.success())
}

#[tauri::command]
fn get_background() -> bool {
    reg(&["query", RUN_KEY, "/v", "Redline"])
}

/// On: a Run entry starts Redline at sign-in with --background (tray only, no window).
#[tauri::command]
fn set_background(on: bool, background: State<Background>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let line = format!("\"{}\" --background", exe.display());
    let ok = if on {
        reg(&["add", RUN_KEY, "/v", "Redline", "/t", "REG_SZ", "/d", &line, "/f"])
    } else {
        reg(&["delete", RUN_KEY, "/v", "Redline", "/f"]) || !get_background()
    };
    if !ok {
        return Err("Windows didn't accept the change to the startup list.".into());
    }
    background.0.store(on, Ordering::Relaxed);
    Ok(())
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
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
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

fn threads_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("threads.json"))
}

#[tauri::command]
fn load_threads(app: AppHandle) -> Result<String, String> {
    match std::fs::read_to_string(threads_file(&app)?) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("[]".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// Write to a temp file and rename, so a crash mid-write never leaves half a history.
#[tauri::command]
fn save_threads(app: AppHandle, json: String) -> Result<(), String> {
    let path = threads_file(&app)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Opening Redline while it sits in the tray brings that one forward instead of starting a second engine.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(Backend::default())
        .manage(Phone::default())
        .manage(Background::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap, install_wsl, start_backend, stop_backend, load_threads, save_threads,
            phone_status, get_background, set_background
        ])
        .setup(|app| {
            let handle = app.handle();
            app.state::<Background>().0.store(get_background(), Ordering::Relaxed);
            tray(handle)?;
            start_phone(handle);
            // The window starts hidden (tauri.conf.json); a sign-in launch leaves it that way and lives in the tray.
            if !std::env::args().any(|a| a == "--background") {
                show(handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<Background>().0.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Redline")
        .run(|app, event| {
            // Quitting frees the GPU and takes the phone bridge down.
            if let RunEvent::Exit = event {
                stop_phone(app);
                stop(app);
            }
        });
}
