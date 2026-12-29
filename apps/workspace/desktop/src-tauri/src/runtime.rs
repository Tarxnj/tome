use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::host::ForegroundHost;

const ENTRY: &str = "apps/workspace/bin/tome.mjs";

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
