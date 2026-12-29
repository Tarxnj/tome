#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod host;
mod runtime;
mod updates;

use host::wait_for_host;
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::webview::NewWindowResponse;
use tauri::{RunEvent, Url, WebviewUrl, WebviewWindowBuilder};

fn browser_command(url: &Url) -> Option<Command> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    #[cfg(target_os = "macos")]
    let mut browser = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut browser = Command::new("rundll32");
    #[cfg(target_os = "windows")]
    browser.arg("url.dll,FileProtocolHandler");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut browser = Command::new("xdg-open");
    browser.arg(url.as_str());
    Some(browser)
}

fn launch_browser(mut browser: Command) -> std::io::Result<std::thread::JoinHandle<()>> {
    // Some openers wait for the browser to exit. Reap them off the window thread.
    std::thread::Builder::new()
        .name("browser-launch".into())
        .spawn(move || {
            let result = browser
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            if !result.is_ok_and(|status| status.success()) {
                eprintln!("Could not open the browser. Check your default browser and try again.");
            }
        })
}

fn open_external_url(url: &Url) {
    if let Some(browser) = browser_command(url) {
        if let Err(error) = launch_browser(browser) {
            eprintln!("Could not start the browser launcher: {error}");
        }
    }
}

#[test]
fn browser_receives_one_web_address() {
    for value in [
        "https://login.example/authorize?scope=a%20b&state=123",
        "http://127.0.0.1:4188/",
    ] {
        let url = Url::parse(value).unwrap();
        let command = browser_command(&url).unwrap();
        assert_eq!(command.get_args().last().unwrap(), url.as_str());
    }
    for value in [
        "file:///tmp/file",
        "data:text/plain,no",
        "javascript:void(0)",
    ] {
        assert!(browser_command(&Url::parse(value).unwrap()).is_none());
    }
}

#[cfg(all(test, unix))]
#[test]
fn finished_browser_helper_is_reaped_while_the_desktop_is_open() {
    use rustix::process::{test_kill_process, Pid};
    let dir = std::env::temp_dir().join(format!("tome-opener-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let record = dir.join("pid");
    let mut helper = Command::new("sh");
    helper
        .args(["-c", r#"echo $$ > "$1""#, "test"])
        .arg(&record);
    launch_browser(helper).unwrap().join().unwrap();
    let raw = std::fs::read_to_string(&record).unwrap();
    std::fs::remove_file(record).unwrap();
    std::fs::remove_dir(dir).unwrap();
    let pid = Pid::from_raw(raw.trim().parse().unwrap()).unwrap();
    assert_eq!(test_kill_process(pid), Err(rustix::io::Errno::SRCH));
}

fn is_local_tome(url: &Url, port: u16) -> bool {
    match url.scheme() {
        "blob" | "data" | "about" => true,
        "http" | "https" => {
            matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
                && url.port_or_known_default() == Some(port)
        }
        _ => false,
    }
}

#[test]
fn local_navigation_accepts_the_default_http_port() {
    let url = Url::parse("http://127.0.0.1:80/settings").unwrap();
    assert!(is_local_tome(&url, 80));
    assert!(!is_local_tome(&url, 4188));
    assert!(!is_local_tome(
        &Url::parse("http://example.org").unwrap(),
        80
    ));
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

    let child = if TcpStream::connect(("127.0.0.1", port)).is_err() {
        let runtime = if updates_enabled {
            let resources = tauri::utils::platform::resource_dir(
                context.package_info(),
                &tauri::utils::Env::default(),
            )
            .expect("Cannot locate the desktop installation");
            runtime::Runtime::bundled(&resources, &context.package_info().version.to_string())
        } else {
            find_server_entry()
                .map(runtime::Runtime::local)
                .ok_or_else(|| {
                    std::io::Error::new(
                        std::io::ErrorKind::NotFound,
                        "Install the tome host or set TOME_SERVER_ENTRY to its launcher.",
                    )
                })
        };
        match runtime.and_then(|runtime| runtime.launch(port)) {
            Ok(child) => Some(child),
            Err(error) => {
                eprintln!("Could not launch the tome host: {error}");
                std::process::exit(1);
            }
        }
    } else {
        None
    };

    if !wait_for_host(port, Duration::from_secs(12)) {
        drop(child);
        eprintln!("No tome host answered on 127.0.0.1:{port}. Check the server and TOME_PORT.");
        std::process::exit(1);
    }

    let host = host::DesktopHost::new(child);
    let on_update = host.clone();
    let app = builder
        .setup(move |app| {
            let url: Url = format!("http://127.0.0.1:{port}").parse()?;
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()));
            #[cfg(any(target_os = "linux", windows))]
            let window = match std::env::var_os("TOME_DESKTOP_WEBVIEW").map(PathBuf::from) {
                Some(path) if path.is_absolute() => window.data_directory(path),
                _ => window,
            };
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
                updates::start(app.handle().clone(), on_update);
            }
            Ok(())
        })
        .build(context)
        .expect("failed to build tome desktop app");

    app.run(move |_, event| match event {
        RunEvent::MainEventsCleared => host.reap(),
        RunEvent::Exit => host.stop(),
        _ => (),
    });
}
