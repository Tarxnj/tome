use std::time::Duration;
use tauri::{AppHandle, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::UpdaterExt;

pub fn configuration(
    feed: Option<&str>,
    key: Option<&str>,
) -> Result<Option<serde_json::Value>, &'static str> {
    match (feed, key) {
        (None, None) => Ok(None),
        (Some(feed), Some(key))
            if !key.trim().is_empty()
                && Url::parse(feed).is_ok_and(|url| {
                    url.scheme() == "https"
                        && url.username().is_empty()
                        && url.password().is_none()
                        && url.fragment().is_none()
                }) =>
        {
            Ok(Some(serde_json::json!({
                "endpoints": [feed],
                "pubkey": key.trim(),
                "requireSignedVersion": true
            })))
        }
        _ => Err("Desktop updates require both an HTTPS TOME_UPDATE_FEED and TOME_UPDATE_PUBKEY"),
    }
}

pub fn start(app: AppHandle, host: crate::host::DesktopHost) {
    std::thread::spawn(move || {
        let mut deferred = None;
        loop {
            if let Err(error) =
                tauri::async_runtime::block_on(check(&app, &mut deferred, host.clone()))
            {
                eprintln!("Desktop update failed: {error}");
            }
            std::thread::sleep(Duration::from_secs(6 * 60 * 60));
        }
    });
}

async fn check(
    app: &AppHandle,
    deferred: &mut Option<String>,
    host: crate::host::DesktopHost,
) -> tauri_plugin_updater::Result<()> {
    let installer_host = host.clone();
    let updater = app
        .updater_builder()
        .on_before_exit(move || installer_host.stop())
        .timeout(Duration::from_secs(120))
        .build()?;
    let Some(update) = updater.check().await? else {
        return Ok(());
    };
    if deferred.as_ref() == Some(&update.version) {
        return Ok(());
    }
    if update.download_url.scheme() != "https" {
        eprintln!("Ignored an insecure desktop download address");
        return Ok(());
    }
    let bytes = update.download(|_, _| {}, || {}).await?;
    let restart = app.dialog()
        .message(format!("tome {} is ready. Save your work before restarting. A separately running host will keep its current version.", update.version))
        .title("Desktop update")
        .buttons(MessageDialogButtons::OkCancelCustom("Install and restart".into(), "Later".into()))
        .blocking_show();
    if !restart {
        *deferred = Some(update.version);
        return Ok(());
    }
    if let Err(error) = update.install(bytes) {
        app.dialog()
            .message("tome could not install this update. Check the desktop logs and try again.")
            .show(|_| {});
        return Err(error);
    }
    host.stop();
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unsigned_builds_never_contact_a_feed() {
        assert_eq!(configuration(None, None).unwrap(), None);
        for bad in [
            None,
            Some("http://localhost/releases"),
            Some("https://u:p@example.org"),
        ] {
            assert!(configuration(bad, Some("key")).is_err());
        }
        let feed = Some("https://example.org/release.json");
        assert!(configuration(feed, None).is_err());
        assert!(configuration(feed, Some(" ")).is_err());
        let config = configuration(feed, Some("public-key")).unwrap().unwrap();
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(config).unwrap();
        assert!(parsed.require_signed_version);
        assert!(!parsed.allow_downgrades);
        assert!(!parsed.dangerous_insecure_transport_protocol);
    }
}
