use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::Path,
    thread,
    time::Duration,
};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

// A disposable signing key bound this fixture to v99.0.0. The private key is discarded.
const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDY2QjJEODgyMjA2MEU0OUMKUldTYzVHQWdndGl5Wm1Ga281RVVSM0w5UnV0M3Ryb0dTUUUzSTlLZ0hWZzU1Wi9jdEd0d2pVWUYK";
const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTYzVHQWdndGl5Wm51d0ZBNXdWZ1BaOWROcjVsSjk4eDJqUkhtNk9RZmlKNVZxdmxscHFGSGJFL2tRYnUzcll0am5PM05PcnRqNVZBRmRucDk0MTFaWVNaTGhpc21xN3dZPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NTM1NTI5CWZpbGU6c2lnbmVkCXZlcnNpb246OTkuMC4wCk9MOTI1OFJaWVVsMWVoRVZxUkEvdzFvcmM4ZTI3QmpSV0o2Zng0ZGp2Yisyc3ViOFp6R2lkQUR3TkdrT2Fob0g2czNITnVaN24yZWZhdGJicXJObkJ3PT0K";

fn fetch_update(
    bytes: Vec<u8>,
    mut manifest: serde_json::Value,
    key: &str,
    current: &str,
    executable: &Path,
) -> tauri_plugin_updater::Result<(tauri_plugin_updater::Update, Vec<u8>)> {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", server.local_addr().unwrap());
    let platform = format!("linux-{}", std::env::consts::ARCH);
    let artifact = if manifest.get("platforms").is_some() {
        &mut manifest["platforms"][platform]
    } else {
        &mut manifest
    };
    artifact["url"] = format!("{url}/file").into();
    let manifest = manifest.to_string();
    let worker = thread::spawn(move || {
        for body in [manifest.as_bytes(), &bytes] {
            let (mut socket, _) = server.accept().unwrap();
            let mut lines = BufReader::new(&socket).lines().map(Result::unwrap);
            assert!(lines.any(|line| line.is_empty()));
            write!(socket,"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",body.len()).unwrap();
            socket.write_all(body).unwrap();
        }
    });
    let mut context = mock_context(noop_assets());
    context.package_info_mut().version = current.parse().unwrap();
    context.config_mut().plugins.0.insert("updater".into(),serde_json::json!({"endpoints":[url],"pubkey":key,"requireSignedVersion":true,"dangerousInsecureTransportProtocol":true}));
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let result = tauri::async_runtime::block_on(async {
        let update = app
            .updater_builder()
            .executable_path(executable)
            .timeout(Duration::from_secs(30))
            .build()?
            .check()
            .await?
            .unwrap();
        let bytes = update.download(|_, _| {}, || {}).await?;
        Ok((update, bytes))
    });
    if result.is_ok() {
        worker.join().unwrap();
    }
    result
}

#[test]
fn signed_bytes_and_release_version_must_both_match() {
    let download = |bytes: &str, version: &str| {
        fetch_update(
            bytes.as_bytes().to_vec(),
            serde_json::json!({"signature":SIGNATURE,"version":version}),
            KEY,
            "0.0.0",
            &std::env::current_exe().unwrap(),
        )
        .map(|(_, data)| data)
    };
    assert_eq!(
        download("tome test artifact", "99.0.0").unwrap(),
        b"tome test artifact"
    );
    assert!(download("modified", "99.0.0").is_err());
    assert!(download("tome test artifact", "99.0.1").is_err());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires two signed AppImage release folders and their public key"]
fn signed_appimage_update_and_manual_rollback() {
    use std::{env, fs, os::unix::fs::PermissionsExt};
    let dir = env::temp_dir().join(format!("tome-update-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let installed = dir.join("tome.AppImage");
    let backup = dir.join("previous.AppImage");
    let key = env::var("TOME_TEST_PUBLIC_KEY").unwrap();
    let release = |variable: &str, current: &str| {
        let folder = std::path::PathBuf::from(env::var_os(variable).unwrap());
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(folder.join("latest.json")).unwrap()).unwrap();
        let platform = format!("linux-{}", env::consts::ARCH);
        let name = manifest["platforms"][platform]["url"]
            .as_str()
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap();
        fetch_update(
            fs::read(folder.join(name)).unwrap(),
            manifest,
            key.trim(),
            current,
            &installed,
        )
        .unwrap()
    };
    let (first, original) = release("TOME_TEST_PREVIOUS", "0.0.0");
    fs::write(&installed, &original).unwrap();
    fs::set_permissions(&installed, fs::Permissions::from_mode(0o755)).unwrap();
    fs::copy(&installed, &backup).unwrap();
    let (update, mut next) = release("TOME_TEST_NEXT", &first.version);
    assert!(next != original);
    next[0] ^= 1;
    assert!(update.install(&next).is_err());
    assert!(fs::read(&installed).unwrap() == original);
    next[0] ^= 1;
    update.install(&next).unwrap();
    assert!(fs::read(&installed).unwrap() == next);
    assert_ne!(
        fs::metadata(&installed).unwrap().permissions().mode() & 0o100,
        0
    );
    first.verify(&fs::read(&backup).unwrap()).unwrap();
    fs::rename(&backup, &installed).unwrap();
    assert!(fs::read(&installed).unwrap() == original);
    fs::remove_file(&installed).unwrap();
    fs::remove_dir(dir).unwrap();
}
