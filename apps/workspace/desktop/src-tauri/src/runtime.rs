use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::host::ForegroundHost;

const ENTRY: &str = "apps/workspace/bin/tome.mjs";

fn managed(release: &Path) -> bool {
    release
        .file_name()
        .and_then(|name| name.to_str()?.strip_prefix("release-"))
        .is_some_and(|suffix| {
            !suffix.is_empty() && suffix.bytes().all(|c| c.is_ascii_alphanumeric())
        })
        && std::fs::read(release.join(".tome-install")).is_ok_and(|bytes| bytes == b"managed")
}

// current_exe() names the previous build, including inside a managed macOS bundle.
fn managed_release(exe: &Path) -> Option<&Path> {
    exe.ancestors().skip(1).take(4).find(|dir| managed(dir))
}

fn replacement(exe: &Path) -> Option<Command> {
    let release = managed_release(exe)?;
    let old = release.file_name()?.to_str()?;
    let root = release.parent()?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let pointer: serde_json::Value =
            serde_json::from_slice(&std::fs::read(root.join("current.json")).ok()?).ok()?;
        let current = root
            .join(pointer["release"].as_str()?)
            .canonicalize()
            .ok()?;
        if pointer["format"] != 1
            || pointer["previous"] != old
            || current == release
            || current.parent() != Some(root)
            || !managed(&current)
        {
            return None;
        }
        let mut cmd = Command::new(std::env::var_os("TOME_NODE")?);
        cmd.arg(root.join("bin/tome.mjs"))
            .arg("--desktop-window")
            .creation_flags(0x08000000);
        Some(cmd)
    }
    #[cfg(unix)]
    {
        let current = root.join("current").canonicalize().ok()?;
        if current == release
            || current.parent() != Some(root)
            || !managed(&current)
            || std::fs::read_to_string(current.join(".tome-previous")).ok()? != old
        {
            return None;
        }
        Some(Command::new(current.join("tome-desktop")))
    }
}

fn updated_launcher() -> Option<Command> {
    replacement(&std::env::current_exe().ok()?.canonicalize().ok()?)
}

#[cfg(unix)]
fn service_marker(root: &Path, port: u16) -> Option<String> {
    let path = root.join("data/server.lock");
    let info = std::fs::symlink_metadata(&path).ok()?;
    if !info.is_file() || info.len() > 1024 {
        return None;
    }
    let marker: serde_json::Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    if marker["port"] != port {
        return None;
    }
    Some(marker["startedAt"].as_str()?.to_owned())
}

pub fn wait_for_replacement(host: &crate::host::DesktopHost, port: u16) -> bool {
    if host.wait_for_update() {
        return updated_launcher().is_some();
    }
    // A background host can keep its PID across exec. Its new lock and health
    // response identify the handoff even when the WebView is suspended.
    #[cfg(unix)]
    {
        use std::time::Duration;
        let Ok(exe) = std::env::current_exe().and_then(|path| path.canonicalize()) else {
            return false;
        };
        let Some(release) = managed_release(&exe) else {
            return false;
        };
        let Some(root) = release.parent() else {
            return false;
        };
        let Some(original) = service_marker(root, port) else {
            return false;
        };
        let current = root.join("current");
        loop {
            std::thread::sleep(Duration::from_secs(1));
            if std::fs::read_link(&current).is_ok_and(|next| next != release)
                && replacement(&exe).is_some()
                && service_marker(root, port).is_some_and(|active| active != original)
                && crate::host::wait_for_host(port, Duration::from_secs(12))
            {
                return true;
            }
        }
    }
    #[cfg(windows)]
    {
        let _ = port;
        false
    }
}

pub fn relaunch(port: u16) {
    if let Some(mut command) = updated_launcher() {
        if let Err(error) = command.env("TOME_PORT", port.to_string()).spawn() {
            eprintln!("Update installed. Reopen tome to continue: {error}");
        }
    }
}

pub struct Runtime {
    node: PathBuf,
    entry: PathBuf,
}

impl Runtime {
    // A signed build uses only the host staged alongside this exact version.
    pub fn bundled(resources: &Path, version: &str) -> io::Result<Self> {
        let host = resources.join("host");
        let record: serde_json::Value =
            serde_json::from_slice(&std::fs::read(host.join("runtime.json"))?)?;
        let (platform, arch) = (
            match std::env::consts::OS {
                "macos" => "darwin",
                "windows" => "win32",
                value => value,
            },
            match std::env::consts::ARCH {
                "x86_64" => "x64",
                "aarch64" => "arm64",
                value => value,
            },
        );
        if record["format"] != 1
            || record["version"] != version
            || record["arch"] != arch
            || record["platform"] != platform
        {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "Wrong desktop runtime version or platform.",
            ));
        }
        let node = host
            .join("runtime")
            .join(format!("node{}", std::env::consts::EXE_SUFFIX));
        let entry = host.join(ENTRY);
        if !node.is_file()
            || !entry.is_file()
            || !host.join("apps/workspace/web/dist/index.html").is_file()
        {
            return Err(io::Error::new(
                ErrorKind::NotFound,
                "The desktop runtime is incomplete.",
            ));
        }
        Ok(Self { node, entry })
    }

    pub fn local(entry: PathBuf) -> Self {
        let node = std::env::var_os("TOME_NODE")
            .map(PathBuf::from)
            .or_else(|| {
                #[cfg(target_os = "macos")]
                if let Some(exe) = std::env::current_exe().ok() {
                    let native = exe.parent()?.join("../Resources/node-runtime");
                    if native.is_file() {
                        return Some(native);
                    }
                }
                None
            })
            .unwrap_or_else(|| PathBuf::from("node"));
        Self { node, entry }
    }

    pub fn launch(self, port: u16) -> io::Result<ForegroundHost> {
        let mut command = Command::new(&self.node);
        if let Some(bin) = self.node.parent().filter(|p| p.is_absolute()) {
            let inherited = std::env::var_os("PATH").unwrap_or_default();
            let path = std::iter::once(bin.to_path_buf()).chain(std::env::split_paths(&inherited));
            command.env(
                "PATH",
                std::env::join_paths(path).map_err(io::Error::other)?,
            );
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        command
            .env("TOME_HOST_LAUNCH", "desktop")
            .env("TOME_DESKTOP_PIPE", "1")
            .env_remove("TOME_DESKTOP_WEBVIEW")
            .env_remove("TOME_NODE")
            .env_remove("TOME_SERVER_ENTRY")
            .arg(self.entry)
            .arg("--port")
            .arg(port.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .map(ForegroundHost)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[cfg(unix)]
    #[test]
    fn follows_only_the_release_that_replaced_this_desktop() {
        let root = std::env::temp_dir().join(format!("tome-relaunch-{}", std::process::id()));
        let old = root.join("release-abc123");
        let new = root.join("release-abc456");
        let exe = old.join("desktop-bin");
        fs::create_dir_all(&old).unwrap();
        fs::create_dir(&new).unwrap();
        fs::write(old.join(".tome-install"), "managed").unwrap();
        std::os::unix::fs::symlink(&new, root.join("current")).unwrap();
        assert!(replacement(&exe).is_none());
        fs::write(new.join(".tome-previous"), "release-unrelated").unwrap();
        assert!(replacement(&exe).is_none());
        fs::write(new.join(".tome-previous"), "release-abc123").unwrap();
        assert!(replacement(&exe).is_none());
        fs::write(new.join(".tome-install"), "managed").unwrap();
        assert_eq!(
            replacement(&exe).unwrap().get_program(),
            new.canonicalize().unwrap().join("tome-desktop")
        );
        assert!(replacement(&old.join("tome.app/Contents/MacOS/tome")).is_some());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn detects_an_exec_on_the_same_port_even_with_the_same_pid() {
        let root = std::env::temp_dir().join(format!("tome-exec-{}", std::process::id()));
        fs::create_dir_all(root.join("data")).unwrap();
        let file = root.join("data/server.lock");
        let write = |stamp: &str| {
            fs::write(
                &file,
                serde_json::json!({"port":4188, "pid": 45, "startedAt":stamp}).to_string(),
            )
            .unwrap()
        };
        assert_eq!(service_marker(&root, 4188), None);
        write("first");
        let first = service_marker(&root, 4188).unwrap();
        assert_eq!(service_marker(&root, 4189), None);
        fs::write(&file, "invalid").unwrap();
        assert_eq!(service_marker(&root, 4188), None);
        write("second");
        assert_ne!(service_marker(&root, 4188).unwrap(), first);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn packaged_host_requires_a_complete_matching_installation() {
        let resources =
            std::env::temp_dir().join(format!("tome-runtime-test-{}", std::process::id()));
        let root = resources.join("host");
        let web = root.join("apps/workspace/web/dist");
        fs::create_dir(&resources).unwrap();
        for dir in [
            web.clone(),
            root.join("runtime"),
            root.join("apps/workspace/bin"),
        ] {
            fs::create_dir_all(dir).unwrap();
        }
        let record = serde_json::json!({"format":1,"platform":if cfg!(windows){"win32"}else if cfg!(target_os="macos"){"darwin"}else{"linux"},"arch":if cfg!(target_arch="x86_64"){"x64"}else{"arm64"},"version":"1.0.0"});
        fs::write(root.join("runtime.json"), record.to_string()).unwrap();
        fs::write(root.join(ENTRY), "").unwrap();
        let node = root
            .join("runtime")
            .join(format!("node{}", std::env::consts::EXE_SUFFIX));
        fs::write(&node, "").unwrap();
        assert!(Runtime::bundled(&resources, "1.0.0").is_err());
        fs::write(web.join("index.html"), "").unwrap();
        assert!(Runtime::bundled(&resources, "1.0.1").is_err());
        let host = Runtime::bundled(&resources, "1.0.0").unwrap();
        assert_eq!(host.entry, root.join(ENTRY));
        assert_eq!(host.node, node);
        fs::remove_dir_all(resources).unwrap();
    }
}
