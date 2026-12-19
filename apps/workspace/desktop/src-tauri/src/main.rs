#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod host;
mod updates;

use host::{stop_host, wait_for_host};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};

struct ServerProcess(Mutex<Option<Child>>);

fn open_external_url(url: &Url) {
    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return;
    }
    let raw = url.as_str();
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(raw).spawn();
    #[cfg(target_os = "windows")]
    let _ = Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", raw])
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open")
        .arg(raw)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

fn is_local_tome(url: &Url, port: u16) -> bool {
    match url.scheme() {
        "blob" | "data" | "about" => true,
        "http" | "https" => {
            matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
                && url.port() == Some(port)
        }
        _ => false,
    }
}

#[cfg(target_os = "linux")]
fn can_request_microphone(url: &Url, origin: &Url) -> bool {
    url.scheme() == "http" && url.origin() == origin.origin()
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn only_the_desktop_origin_can_request_a_microphone() {
    let origin = Url::parse("http://127.0.0.1:4188").unwrap();
    for url in [
        "http://127.0.0.1:4189",
        "data:text/plain,hello",
        "https://example.org",
        "blob:http://127.0.0.1:4188/example",
    ] {
        assert!(!can_request_microphone(&Url::parse(url).unwrap(), &origin));
    }
    assert!(can_request_microphone(
        &origin.join("/channel/1").unwrap(),
        &origin
    ));
}

#[test]
fn launcher_can_locate_the_managed_host_away_from_the_checkout() {
    let home = std::env::temp_dir().join(format!("tome-test-home-{}", std::process::id()));
    std::fs::create_dir(&home).unwrap();
    let entry = home.join(".local/share/tome/current/apps/workspace/bin/tome.mjs");
    std::fs::create_dir_all(entry.parent().unwrap()).unwrap();
    std::fs::write(&entry, b"").unwrap();
    let found = managed_host(&home);
    std::fs::remove_dir_all(&home).unwrap();
    assert_eq!(found, Some(entry));
    assert!(managed_host(&home).is_none());
}

fn managed_host(home: &std::path::Path) -> Option<PathBuf> {
    let entry = home.join(".local/share/tome/current/apps/workspace/bin/tome.mjs");
    entry.is_file().then_some(entry)
}

fn find_server_entry() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("TOME_SERVER_ENTRY") {
        let p = PathBuf::from(explicit);
        if p.exists() {
            return Some(p);
        }
    }
    if let Some(entry) = std::env::home_dir().and_then(|home| managed_host(&home)) {
        return Some(entry);
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(PathBuf::from);
        for _ in 0..6 {
            if let Some(ref cur) = dir {
                for rel in ["server/dist/cli.js", "resources/cli.js"] {
                    let candidate = cur.join(rel);
                    if candidate.exists() {
                        return Some(candidate);
                    }
                }
                dir = cur.parent().map(PathBuf::from);
            } else {
                break;
            }
        }
    }
    if !cfg!(debug_assertions) {
        return None;
    }
    for rel in [
        "server/dist/cli.js",
        "../server/dist/cli.js",
        "apps/workspace/server/dist/cli.js",
        "../../server/dist/cli.js",
    ] {
        let candidate = PathBuf::from(rel);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

fn main() {
    let mut context = tauri::generate_context!();
    let config = updates::configuration(
        option_env!("TOME_UPDATE_FEED"),
        option_env!("TOME_UPDATE_PUBKEY"),
    )
    .expect("Invalid release settings");
    let mut builder = tauri::Builder::default();
    let updates_enabled = config.is_some();
    if let Some(settings) = config {
        context
            .config_mut()
            .plugins
            .0
            .insert("updater".into(), settings);
        builder = builder
            .plugin(tauri_plugin_dialog::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }
    let port: u16 = std::env::var("TOME_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(4188);

    let mut child = if TcpStream::connect(("127.0.0.1", port)).is_err() {
        match find_server_entry() {
            Some(entry) => Command::new("node")
                .env("TOME_HOST_LAUNCH", "desktop")
                .arg(entry)
                .arg("--port")
                .arg(port.to_string())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .spawn()
                .ok(),
            None => {
                eprintln!(
                    "Install the tome host or set TOME_SERVER_ENTRY to its launcher."
                );
                None
            }
        }
    } else {
        None
    };

    if !wait_for_host(port, Duration::from_secs(12)) {
        if let Some(proc) = child.as_mut() {
            stop_host(proc);
        }
        eprintln!(
            "No tome host answered on 127.0.0.1:{port}. Check the server and TOME_PORT."
        );
        std::process::exit(1);
    }

    let app = builder
        .manage(ServerProcess(Mutex::new(child)))
        .setup(move |app| {
            let url: Url = format!("http://127.0.0.1:{port}").parse()?;
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()));
            #[cfg(target_os = "linux")]
            let window = window.on_permission_request(move |view, kind| {
                use gtk::prelude::*;
                use tauri::webview::{PermissionKind, PermissionResponse};
                match kind {
                    PermissionKind::Microphone => {}
                    PermissionKind::Camera | PermissionKind::DisplayCapture => {
                        return PermissionResponse::Deny
                    }
                    _ => return PermissionResponse::Default,
                }
                let trusted = || {
                    view.url()
                        .is_ok_and(|current| can_request_microphone(&current, &url))
                };
                if !trusted() {
                    return PermissionResponse::Deny;
                }
                let Ok(parent) = view.window().gtk_window() else {
                    return PermissionResponse::Deny;
                };
                let prompt = gtk::MessageDialog::new(
                    Some(&parent),
                    gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
                    gtk::MessageType::Question,
                    gtk::ButtonsType::None,
                    "Allow tome to use your microphone for this recording?",
                );
                prompt.add_button("Cancel", gtk::ResponseType::Cancel);
                prompt.add_button("Allow", gtk::ResponseType::Accept);
                prompt.set_default_response(gtk::ResponseType::Cancel);
                let answer = prompt.run();
                prompt.close();
                if answer == gtk::ResponseType::Accept && trusted() {
                    PermissionResponse::Allow
                } else {
                    PermissionResponse::Deny
                }
            });
            let _main_window = window
                .title("tome")
                .inner_size(1360.0, 880.0)
                .min_inner_size(960.0, 640.0)
                .resizable(true)
                .on_new_window(|target, _features| {
                    open_external_url(&target);
                    NewWindowResponse::Deny
                })
                .on_navigation(move |target| {
                    if is_local_tome(target, port) {
                        true
                    } else {
                        open_external_url(target);
                        false
                    }
                })
                .build()?;
            #[cfg(target_os = "linux")]
            _main_window.with_webview(|view| {
                use webkit2gtk::{SettingsExt, WebViewExt};
                if let Some(settings) = view.inner().settings() {
                    settings.set_enable_media_stream(true);
                }
            })?;
            if updates_enabled {
                updates::start(app.handle().clone());
            }
            Ok(())
        })
        .build(context)
        .expect("failed to build tome desktop app");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<ServerProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut proc) = guard.take() {
                        stop_host(&mut proc);
                    }
                }
            }
        }
    });
}
