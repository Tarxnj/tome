# Use tome on your phone

Open **Settings → Devices** on the computer running tome. The host stays local until you connect it. For private access away from home, [connect Tailscale](#set-up-the-host) on both devices. If you already have a protected HTTPS address or gateway, see [Connect without Tailscale](#other-connection-options).

The QR code opens the private address. The separate one-time code grants owner access. Only pair devices you own. To invite someone else, use [Share](sharing.md) in a conversation.

On a paired device you can continue chats and [choose folders on the host](desktop-and-cli.md#choose-a-working-folder). Pairing does not share your phone’s storage. Attach a file to send a copy. Use the host to manage [trusted modules and remote machines](app-extensions.md). A discussion invitation has separate [status and stop permissions](sharing.md#change-or-end-access).

tome is an installable web app for iPhone and Android. Your computer runs the agent and stores your chats. After pairing, you can close the phone app while a task runs. Keep the computer awake and online. A paired device has owner access to your workspace.

### Edit a project file

Open the conversation, tap **Files**, choose a local text file and tap **Edit file**. **Save file** writes to the project on the host. If the file changed, copy your draft before refreshing. Finish running tasks and pending approvals first. The editor accepts complete UTF-8 text files up to 256 KiB. A guest invitation cannot open this editor. Pair only devices you trust and revoke lost devices under **Settings → Devices**.

**Can I quit the desktop app?** Quitting stops the foreground host that the desktop launcher started. On a managed Linux desktop, turn on **Settings → General → Keep running in background** and wait for it to reconnect. To keep working from your phone, [run the host as a service](desktop-and-cli.md#resume-work-after-a-power-outage) and then open the desktop app. It connects to that service. [See how devices connect](architecture.md#where-a-task-runs).

**Home** shows work awaiting approval and recent chats. If an approval arrives or someone decides it while Home is loading, the phone refreshes the list. When you reconnect, the list reflects decisions made on other devices. Open **More → Settings → Appearance** for wallpaper, reading size and accent on this phone. Use **More → Settings → Plugins** to [add a widget](ui-extensions.md). Open enabled panels under **More → Panels**. An open tab tries to reconnect when the host comes back. If the phone suspends or reloads the tab, reopen your chat and check the last saved message. Unsent text is held in the window.

On Home, **More → Settings → Layout** lets you choose up to three shortcuts and arrange widgets. In a conversation, **Chat**, **Activity** and **Files** switch views while the computer extension is enabled. Tap the people icon in the header to follow [subagents](subagents-and-a2a.md#follow-a-delegation). Use **More → Chat files** to find downloads across chats. Pending approvals stay reachable. Swipe right from the left edge of an open document or Computer panel to dismiss it.

Pair your own devices to one workspace. Every paired device acts as its owner. For unrelated users, run an isolated host per owner with separate storage, credentials, processes and HTTPS origins. A second agent inside a shared host does not create an independent account. A trusted operator can run a [relay](relay.md) for several independent hosts. Each workspace keeps its own pairing and storage.

For someone else's device, use a [guest invitation](sharing.md) to discuss a chat, [steer its agent](sharing.md#steer-the-agent-together) or [try a running app](sharing.md#share-a-running-app). Choose a [dedicated host](hosting.md) for a separate owner. Sharing and incoming peer tasks are independent options. Neither is required for your phone.

On the host, **Settings → Devices** groups paired devices, configured SSH machines and remote agents under **This host** when any are configured. SSH targets come from the host configuration. Their presence doesn't establish that they are online. A connected agent can accept a [task or a reviewed copy of an idle chat](subagents-and-a2a.md#send-a-task-from-the-app).

## Set up the host

1. On the computer, open **Settings → Devices**. Use **Get Tailscale** if needed. Install [Tailscale](https://tailscale.com/download) on both devices and sign in to the same private network. The host account needs access to the `tailscale` command.
2. On a managed Linux desktop, turn on **Keep running in background** to start tome at login and keep working after closing the window. Confirm the change and wait for the app to reconnect.
3. Choose **Connect Tailscale**. If you see **Allow HTTPS in Tailscale**, follow the link, approve the request for this computer, then return and select **Try again**. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) needs MagicDNS and HTTPS. The network owner may need to enable them and permit private access on port 443.
4. When you see **Tailscale connected**, scan the QR code with your phone camera. To use a Home Screen icon, [add it and open it](#install-on-iphone-or-android) before entering the code.
5. Choose **Get pairing code** on the computer. On the phone, enter the eight digits, optionally rename **My phone** and tap **Pair this device**. The code works once for five minutes. Check for **Phone paired** and your device name on the computer.

tome remembers the address in the host data directory and reconnects on startup. If a connection drops, the host retries while it runs. If the address changes, check the new computer name and network before disconnecting and reconnecting. If another service owns port 443 or Tailscale Funnel is enabled, tome leaves that configuration alone. Use a separate protected address if you need to keep that service.

**Disconnect Tailscale** stops this workspace's phone listener and clears its saved connection choice. Your other Tailscale services and paired device records stay in place. Choose **Revoke** to remove a device.

### Other connection options

Open **Other ways to connect** in Devices. An explicit phone, temporary link or gateway configuration takes precedence. Use one route per host. Adding an SSH machine lets the agent run work there. It does not connect a phone.

For [tome Tunnel](relay.md), use the private enrollment file with `TOME_RELAY_FILE`. **Settings → Devices** shows **Tunnel connected** when the host has reached the gateway. The separate `TOME_TUNNEL_TOKEN_FILE` option starts Cloudflare Tunnel. Skip the proxy instructions below and continue at [Install on iPhone or Android](#install-on-iphone-or-android).

1. [Install tome](../README.md) as your operating system user. Open it locally to set up your model and workspace. For unattended jobs, configure [startup after a power outage](desktop-and-cli.md#resume-work-after-a-power-outage).
2. Choose a protected HTTPS address. You can use an existing private network or an identity gateway for access over cellular data. Only the phone listener at `http://127.0.0.1:4189` should receive traffic from the proxy. Keep the desktop listener at `http://127.0.0.1:4188` local.
3. Set `TOME_PHONE_ORIGIN` to the exact HTTPS origin, without a path. Set it on the service that already runs the workspace or launch the built server yourself. Run one host per data directory.

```sh
TOME_PHONE_ORIGIN=https://assistant.example.com npm start
```

The listener is off by default. Use `TOME_PHONE_PORT` for another loopback port and update the proxy target to match. Forward WebSockets and preserve the browser's Origin header.

## Access over cellular data

The [background host](desktop-and-cli.md#run-the-host-in-the-background) runs the agent on your computer after closing the desktop window. It needs power, Internet access and an active service. The desktop stops a host it started itself when you quit. Closing a browser tab leaves a separately started host running.

Keep Tailscale connected on both devices. Turn off Wi-Fi on the phone, open tome and tap **More → Settings → Devices → Check connection**. Look for **Connected to your host**. On the computer, **Check host** checks the local Tailscale connection. Only the phone can confirm that the route works from its network.

You can also use a protected HTTPS address, a [named tunnel](hosting.md#use-a-named-tunnel-instead-of-a-reverse-proxy) or an [enrolled relay](relay.md#managed-enrollment-with-host-tls). The last two use outbound connections from your computer. A relay needs an operator and a reachable gateway. Keep the local desktop port private.

An outbound tunnel with an identity gateway lets you use your phone's browser from outside your home. The gateway provider handles HTTPS traffic. Choose an operator you trust with workspace requests and file transfers.

1. With a domain you control, [create a self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the entire hostname. Allow only your account. Configure the rule before publishing the route.
2. Configure [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) on the host. Route the protected hostname to the phone listener. Enable [WebSockets](https://developers.cloudflare.com/network/websockets/) and bypass caching for this hostname.
3. Test in a signed-out browser on cellular data. You should see the gateway login first. After signing in, choose **Open tome** if prompted. tome then checks the device session. If an unknown account can reach the pairing page, disable the route and check the gateway policy.
4. The gateway and tome sessions expire independently. Open the root address and sign in again if a notification opens a gateway prompt or live updates stop. A gateway that redirects background requests to login can interrupt streaming.

The host can [start and stop a named tunnel](hosting.md#use-a-named-tunnel-instead-of-a-reverse-proxy) using `TOME_TUNNEL_TOKEN_FILE`. Install the connector and configure the protected route first. The app has no hosted relay.

## Temporary phone test

To show a chat or preview to someone else, use a [guest link](sharing.md#invite-a-guest-without-a-vpn). The phone test below gives your own device owner access.

For one short session without configuring a domain, install `cloudflared` 2026.9.2 or newer on the host and use one email address you control.

```sh
TOME_PHONE_EMAIL=you@example.org tome
```

Open **Settings → Devices**. On your phone open the temporary HTTPS address, verify the allowed email and complete tome pairing. Keep the host running. Stopping it closes the connector. Each new run gets a different address, so pair again and remove old sessions you no longer use.

A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) makes the phone listener reachable over the internet. The provider terminates TLS and can see traffic. Use it only for testing with non-sensitive data. Leave permanent phone, sharing, remote-task and machine gateway settings unset. For continued access, choose a [stable address](hosting.md#use-a-named-tunnel-instead-of-a-reverse-proxy).

## Install on iPhone or Android

Open **Settings → Devices** on the host. Scan the QR code with your phone camera or copy the displayed address. It contains only the address. Sign in to the gateway if you use one.

- **iPhone.** Open the host address in Safari and tap **Share → Add to Home Screen**. Turn on **Open as Web App** if Safari shows it, then tap **Add**. [Apple’s iPhone guide](https://support.apple.com/en-ca/guide/iphone/iphea86e5236/27/ios/27)
- **Android.** Open the host address in Chrome and choose **Install app** or **Add to Home screen** from its menu. [Chrome’s web app guide](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en)

1. Open tome from its new icon. On the desktop, open **Settings → Devices → Get pairing code**.
2. Enter the eight digits. Keep **My phone** or choose a name you will recognize. A code expires after five minutes, five incorrect entries, or the first successful pairing. A new code replaces the old one. **Cancel code** invalidates the displayed code. During pairing, the desktop checks for completion and lists the new device automatically.
3. On the phone, open **More → Settings → Devices → Turn on notifications** and allow the system request. iPhone Home Screen web apps support Web Push on iOS 16.4 and later. [WebKit’s iOS push guide](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

A pending approval can now notify this device. Tap the notification to open the conversation. A tap opens the work for review. Choose an approval action inside the chat. The lock screen receives a generic title. Message contents and proposed tool arguments stay in the workspace.

The host queues notifications in SQLite and retries temporary delivery failures. Delivery time depends on the phone’s network, notification permission and Focus settings. Restarting the host preserves the device pairing, unfinished work and queued notices. When all devices are offline, a running host can still do work with reachable apps. Opening a chat requires a connection to the host.

## Offer tome to another person

Give each owner a separate host, workspace and private address. Each person can protect their address with their own account and pair their own devices. Pairing with your personal host grants access to your workspace. A managed public service would need account sign-in, isolated storage and credentials per owner, and separate execution environments. The personal host serves one owner.

## Use your workspace

On a fresh layout the bottom bar opens **Home**, **Chats**, **Activity**, **Files** and **More**. Tap **tome** on Home to open **Agent settings** or **Memory**. Pending decisions appear first. Tap a chat to answer. Use `/tools` to manage tool permissions.

## Remove a device

On the mini PC, open **Settings → Devices** and choose **Revoke** beside the phone. tome disconnects its live sessions, rejects its saved credential and removes its pending notifications. You can revoke an existing device even when the phone listener is disabled. You can also choose **Unpair this device** on the phone. Pairings expire after one year. Expiry also closes the phone’s open event connection. Follow the [device checklist](local-verification.md#on-real-devices-and-accounts) before relying on phone notifications. App-provider sign-ins have separate lifetimes.
