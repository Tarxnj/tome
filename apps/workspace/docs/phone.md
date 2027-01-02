# Use tome on your phone

Open **Settings → Devices** on the computer running tome. The host stays local until you connect it. For private access away from home, [connect Tailscale](#set-up-the-host) on both devices. If you already have a protected HTTPS address or gateway, see [Connect without Tailscale](#other-connection-options).

The QR code opens the private address. Your phone needs a route to the host before you scan it. tome does not provide a hosted relay. A one-time code or device link grants owner access. Only pair devices you own. To invite someone else, use [Share](sharing.md) in a conversation.

On a paired device you can continue chats and [choose folders on the host](desktop-and-cli.md#choose-a-working-folder). Pairing does not share your phone’s storage. Attach a file to send a copy. Manage [trusted modules](app-extensions.md) on the host. You can [allow a phone to manage SSH machines](#grant-workspace-administration) separately. A discussion invitation has separate [status and stop permissions](sharing.md#change-or-end-access).

tome is an installable web app for iPhone and Android. Your computer runs the agent and stores your chats. After pairing, you can close the phone app while a task runs. Keep the computer awake and online. A paired device has owner access to your workspace.

On a paired device, **Paired host** means the computer running tome. A project on another machine shows its SSH name. The paired computer still keeps the conversation.

### Give a trusted person owner access

Owners can run commands with your computer account’s permissions. Give each person their own key so you can end their access independently. For access to one chat, [invite a guest](sharing.md) instead.

1. On the host, enable private phone access. Open **Settings → Devices → Workspace owners**.
2. Choose **Separate workspace** for independent chats, AI sign-ins and settings. Choose **This workspace** only if this person should be able to use all your chats and connected accounts, approve actions and edit your files. Enter their name and select **Add owner**. Review the workspace and issue the key. Share it privately and select **Hide key**. You cannot change the workspace for an existing key.
3. On a device with access to the private address, open that address in a separate browser profile. Select **Sign in with an owner key**, enter the key, label the device and select **Open my workspace**. Use a separate browser profile for each person because cookies and browser extensions belong to the profile.
4. Connect an AI account if you chose a separate workspace. In a shared workspace, the owner uses this host’s connections. The host administrator keeps control of enrollment, networking and installation.

Under **Signed-in devices**, **Sign out device** ends one session. Anyone with the key can sign back in. **Replace key** ends all sessions for this person and issues a different key. **Pause access** ends the person’s sessions and stops their separate workspace if they have one. Chats and settings stay on disk. Other people can keep working. Use **Restore access** to issue a fresh key.

If your phone disconnects while your workspace starts, reconnect and reopen it. The host drops requests that were still waiting for startup. Work already running continues, and you stay signed in.

If the host’s private address changes, open the new address and sign in with your owner key. The host reopens previously active workspaces after a restart. If one can’t reopen, the others can still run. After the host administrator restores that workspace’s original key file or keychain access, reload the page to retry.

### Edit a project file

Open the conversation, tap **Files**, choose a local text file and tap **Edit file**. **Save file** writes to the project on the host. If the file changed, copy your draft before refreshing. Finish running tasks and pending approvals first. The editor accepts complete UTF-8 text files up to 256 KiB. A guest invitation cannot open this editor. Pair only devices you trust and revoke lost devices under **Settings → Devices**.

**An app needs me to sign in.** Open **Apps & A2A** on the host computer, find the app and choose **Sign in**. Complete the browser prompt there. Your paired phone uses the host connection and doesn’t need a copy of the app token.

**Can I quit the desktop app?** Quitting stops the foreground host that the desktop launcher started. On a managed Linux desktop, turn on **Settings → Devices → Keep running in background** and wait for tome to reconnect. The host stays available while you’re signed in. If you need it to start before you sign in after a restart, see [Resume work after a power outage](desktop-and-cli.md#resume-work-after-a-power-outage). [See how devices connect](architecture.md#where-a-task-runs).

**Home** shows work awaiting approval and recent chats. If an approval arrives or someone decides it while Home is loading, the phone refreshes the list. When you reconnect, the list reflects decisions made on other devices. Open **Open navigation → Settings → Appearance** to set a wallpaper, reading size and accent. With [Sync across my devices](desktop-and-cli.md#sync-across-devices) on, changes here also reach the desktop. If the desktop already had a personal wallpaper before this update, enable sync there first. Turn it off on your phone for independent preferences. Use **Open navigation → Settings → Plugins** to [add a widget](ui-extensions.md). Open enabled panels under **More → Panels**. An open tab tries to reconnect when the host comes back. If the phone suspends or reloads the tab, reopen your chat and check the last saved message. Unsent text is held in the window.

Open **Settings → Layout** to choose shortcuts and arrange widgets. The first three pinned items appear in the navigation drawer. A pending approval can take one of these slots. In a conversation, **Chat**, **Activity** and **Files** switch views while the computer extension is enabled. Open **Subagents** above the message box to follow [subagents](subagents-and-a2a.md#follow-a-delegation). To find downloads across chats, choose **Files** on Home from the drawer. Check **More** for unpinned destinations. Swipe right from the left edge of an open document or Computer panel to dismiss it.

To [offer tome to another person](#offer-tome-to-another-person), choose between a discussion invitation, an owner workspace and a dedicated host. Sharing and incoming peer tasks are independent options. Neither is required for your phone.

On the host, **Settings → Devices** groups paired devices, configured SSH machines and remote agents under **This host** when any are configured. SSH targets come from the host configuration. Their presence doesn't establish that they are online. A connected agent can accept a [task or a reviewed copy of an idle chat](subagents-and-a2a.md#send-a-task-from-the-app).

## Set up the host

1. On the computer, open **Settings → Devices**. On a managed Linux desktop, turn on **Keep running in background** to keep using tome after closing the window. Confirm **Start background host** and wait for tome to reconnect. The same switch is under **Settings → Workspace defaults**.
2. Install [Tailscale](https://tailscale.com/download) on both devices. Sign in to the same private network and check that both devices are connected. The host account needs access to the `tailscale` command.
3. In **Settings → Devices**, select **Connect Tailscale**. If the command is missing, use **Get Tailscale**, install it and select **Check again**. Complete any [approval steps](#if-setup-stops).
4. When you see **Tailscale connected**, scan the QR code with your phone camera. To use a Home Screen icon, [add it and open it](#install-on-iphone-or-android) before entering the code.
5. Choose **Get pairing code** on the computer. On the phone, enter the eight digits, optionally rename **My phone** and tap **Pair this device**. The code works once for five minutes. Check for **Phone paired** and your device name on the computer.

### If setup stops

**Allow Tailscale access** means this Linux account needs permission to manage Tailscale Serve. [Operator access][operator] lets the account change Tailscale settings across the computer, including outside tome. On a shared or managed computer, ask the administrator first.

- If you want to grant that permission, select **Allow and connect** on a supported Linux desktop. Approve the system prompt. tome retries the private connection after approval. Enter your password only in the system prompt.
- If you prefer the terminal or the prompt is unavailable, open a terminal on the host as the account that runs tome. Copy the command from Devices (`sudo tailscale set --operator="$USER"`), run it and select **Try again**. If another account is already the operator, ask the administrator before changing it.

| What you see                                      | What to do                                                                                                                                                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Start the Tailscale service**                   | Open Tailscale. On Linux with systemd, run `sudo systemctl start tailscaled` on the host. Choose **Try again**.                                                                                                                                             |
| **Sign in to Tailscale** or **Turn on Tailscale** | Open Tailscale and connect. On Linux, run `sudo tailscale up` and follow any sign-in link in the terminal. Return to **Connect Tailscale**.                                                                                                                 |
| **Approve this computer**                         | Ask the private network owner to approve the mini PC, then try again.                                                                                                                                                                                       |
| **Tailscale is starting**                         | Let the service finish starting and retry.                                                                                                                                                                                                                  |
| **Allow private HTTPS**                           | Choose **Allow HTTPS in Tailscale** if offered. Approve the request for this host, then choose **Try again**. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) requires MagicDNS, HTTPS and permission to reach the host on port 443. |
| **Waiting for device**                            | Open tome again in the same browser or Home Screen app. If the form reappears, allow cookies for this site. Revoke the waiting device on the computer and get a fresh code.                                                                                 |

[operator]: https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission

The QR code contains the address only. The first request with the new cookie confirms pairing. If that request never arrives, the waiting entry expires five minutes after the code was accepted. If the form is open in two tabs, the second tab uses the existing session without spending a fresh code.

tome saves the address after Tailscale confirms the private route. Stopping the host during setup cancels the attempt. A saved connection resumes the next time the host starts. If a connection drops, the host retries while it runs. If the address changes, check the new computer name and network before disconnecting and reconnecting. If another service owns port 443 or Tailscale Funnel is enabled, tome leaves that configuration alone. Use a separate protected address if you need to keep that service.

**Disconnect Tailscale** cancels retries, stops this workspace's phone listener and clears the saved connection and any unused pairing code. If cleanup fails, tome waits until it can clear the old code before opening the listener again. If you see **Finish disconnecting**, phone access has stopped but the host could reconnect on restart. Restore write access to the host data folder and choose **Disconnect Tailscale** again before restarting.

Paired device records, other Tailscale services and Linux operator access stay in place. Choose **Revoke** to remove a device. An administrator can clear the operator with `sudo tailscale set --operator=` if no other application needs that permission.

### Other connection options

The desktop offers Tailscale for new phone connections. You can configure a private address, a temporary test link or a gateway when starting the host instead. An explicit route replaces the Tailscale setup in Devices. Use one route per host. SSH targets are for running tools on another computer.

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

Keep Tailscale connected on both devices. Turn off Wi-Fi on the phone, open tome and tap **Open navigation → Settings → Devices → Check connection**. Look for **Connected to your host**. Only the phone can confirm that the route works from its network.

On the computer, **Check host** verifies that the private HTTPS address still points to tome’s phone listener. If the route disappears or points to a different port, tome closes its listener and pauses pairing. Use **Try again** to reconnect or wait for the saved connection to retry.

You can also use a protected HTTPS address, a [named tunnel](hosting.md#use-a-named-tunnel-instead-of-a-reverse-proxy) or an [enrolled relay](relay.md#managed-enrollment-with-host-tls). The last two use outbound connections from your computer. A relay needs an operator and a reachable gateway. Keep the local desktop port private.

An outbound tunnel with an identity gateway lets you use your phone's browser from outside your home. The gateway provider handles HTTPS traffic. Choose an operator you trust with workspace requests and file transfers.

1. With a domain you control, [create a self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the entire hostname. Allow only your account. Configure the rule before publishing the route.
2. Configure [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) on the host. Route the protected hostname to the phone listener. Enable [WebSockets](https://developers.cloudflare.com/network/websockets/) and bypass caching for this hostname.
3. Test in a signed-out browser on cellular data. You should see the gateway login first. After signing in, choose **Open tome** if prompted. tome then checks the device session. If an unknown account can reach the pairing page, disable the route and check the gateway policy.
4. The gateway and tome sessions expire independently. Open the root address and sign in again if a notification opens a gateway prompt or live updates stop. A gateway that redirects background requests to login can interrupt streaming.

The host can [start and stop a named tunnel](hosting.md#use-a-named-tunnel-instead-of-a-reverse-proxy) using `TOME_TUNNEL_TOKEN_FILE`. Install the connector and configure the protected route first.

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
3. On the phone, open **Open navigation → Settings → Devices → Turn on notifications** and allow the system request. iPhone Home Screen web apps support Web Push on iOS 16.4 and later. [WebKit’s iOS push guide](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

### Pair with a link

For a browser that already reaches your private host, open **Settings → Devices → Use a one-time link** on the computer. Choose **Create link** and **Copy**. Open it only on your own device, check the address, enter a device name and tap **Pair this device**. The recipient can use all your chats, connected accounts, files and tools. Use a [guest invitation](sharing.md) for a collaborator.

The link works once for ten minutes. Opening the page alone leaves it unused. Choose **Cancel link** to stop it before pairing. A new code or link replaces the current one. The QR code never contains the secret. For a Home Screen installation, open the installed icon and enter the numeric code there. Temporary phone addresses support the numeric code only.

### Approval notifications

A pending approval can now notify this device. The installed web app includes its notification icon, so the phone can display the alert without contacting your host for an image. Tap the notification to open the conversation, then review the request and choose an action in the chat. The lock screen receives a generic title. Message contents and proposed tool arguments stay in the workspace.

If you reinstall the host at the same address, pair your phone again and turn on notifications. tome replaces the browser subscription if the new host uses a different notification key.

The host queues notifications in SQLite and retries temporary delivery failures. Each attempt has an eight-second deadline. If the host stops before the push service confirms delivery, the host can retry after restart while the approval is pending. If you see the same notice twice, check the current request in the chat. Delivery time depends on the phone’s network, notification permission and Focus settings. Restarting the host preserves the device pairing, unfinished work and queued notices. When all devices are offline, a running host can still do work with reachable apps. Opening a chat requires a connection to the host.

### Reopen while disconnected

Open tome once while connected. If your browser allows service workers and offline storage, you can reopen it during an outage. The connection screen uses this browser’s tome language and light or dark mode. If the network is up but the host is unavailable, check that the computer is awake and reachable on your private network.

Under **Open when connected**, keep **This page** to return to the current address or choose **Home**, **Activity**, or **Files**. On one of those pages, its name is already selected. The choice lasts only until you leave or reload the screen. You need a connection to read chats, open files, send messages, or start work. The screen queues nothing.

Select **Try again** to check the host now. Automatic checks pause while the page is hidden and resume when you return. The host checks the current sign-in before the selected page opens. If access has ended, the host asks you to pair again. A page that was already open can still show content during an outage.

The offline cache keeps one public reconnect page, its script, stylesheet and icon. An update keeps the previous screen until all four files match the new build. After pairing, the phone also saves verified public startup files for a faster return. If a file is missing, the phone can still show the reconnect screen and request the file when online. If your browser clears the cache, open the app or pairing page online to restore it. Chats, drafts, uploads, account credentials, and API responses stay out of this cache. Push permission is optional.

## Offer tome to another person

- For one chat, send a [guest invitation](sharing.md). You can separately let the guest [steer the agent](sharing.md#steer-the-agent-together) or [try a running app](sharing.md#share-a-running-app).
- For someone you trust to run commands under your computer account, [issue an owner key](#give-a-trusted-person-owner-access). They sign in with their own owner key at the same private address. Pairing them with your code would give them your workspace. Creating another agent leaves both agents in the same account.
- For unrelated users, [prepare a dedicated host](hosting.md#prepare-a-host-for-each-owner) with a separate execution environment and private HTTPS address for each person. A trusted operator can run a [relay](relay.md) for several independent hosts. Each workspace keeps its own pairing and storage.

## Use your workspace

Tap **Open navigation** in the upper left. The drawer brings together **New chat**, **Search**, **Projects**, your shortcuts and recent chats. Open the actions beside a chat to pin, archive or delete it. Archiving and restoring change the list on the computer as well. **Settings** stays at the bottom. Tap **Settings** at the top to choose a section. **Done** returns to the screen where you opened Settings, or Home if you followed a direct link. Tap **tome** on Home to open **Agent settings**. Pending decisions appear first. Tap a chat to answer. Use `/tools` to manage tool permissions.

While the agent works, tap **Steer now** beside Send to switch to **Queue**. Tap a [waiting message](chat.md#queue-or-steer) above the message box to read it. You can edit or cancel an owner message from a paired phone. Open **Subagents** to see assignments and messages waiting for a helper. Tap **Open thread** to send one to that helper. [Unsent drafts](chat.md#return-to-a-draft) stay in the tab where you typed them. To reply to an earlier answer, tap **⋯ → Quote reply** below it and add your question.

From a global page like **Activity**, choose **Chats** in the drawer to return to recent work. Inside a conversation, choose **Chat** to dismiss the current panel. **Activity** and **Files** in a conversation refer to the active workspace. **More → Chat files** opens the shared file list across chats.

When a project points to an SSH workspace, open **Files**, choose the destination folder, then tap **Upload**. The confirmation names the destination machine. To save a file on your phone, open it and tap **Download**. Transfers accept one file up to 8 MiB. An upload with an existing name leaves the original intact.

## Grant workspace administration

By default a paired phone can use your chats, files and tools. Pair only a device you trust with that access. Send a [guest invitation](sharing.md) to share a conversation with someone else.

1. Finish pairing and open the workspace on your phone.
2. On the computer, open **Settings → Devices → Paired devices**, find that phone and choose **Grant administration…**. Review the device name and access list, then select **Allow administration**.
3. On that phone, open **Settings → Devices** and check for **Workspace administrator**. You can manage Git, SSH machines, backup schedules and destinations, automations, enabled reports and Discord bots, and diagnostics. You can also reload the installed policy. These actions affect the computer. For example, a new backup destination can receive copies of private data.
4. Choose **Remove administration** on the computer to end these extra permissions. The phone keeps ordinary access and loses access to the live worker view. This does not undo completed actions or cancel work already accepted. Choose **Revoke** to end pairing.

Pairing, owner accounts, installing executable plugins, built-in service switches, credential storage, recovery, host maintenance and network setup still require the computer. A device cannot grant itself administration.

## Link sign-outs

If you paired a device separately with two computers in one [machine group](machines.md#link-two-computers), you can end those sessions together. Leave them independent if you often use one computer while the other is asleep. For one computer and one phone, ordinary pairing is enough.

1. On the first computer, open **Settings → Devices → Paired devices**. Under the confirmed device, choose **Link sign-outs** and select the other computer.
2. Choose **Offer link**. Only that computer can see this device name and accept the offer for ten minutes. You can still choose **Cancel offer**.
3. On the other computer, open **Link sign-outs** for the corresponding paired device, select the first computer and choose **Accept link** for the displayed name. Check the computer names on both sides.
4. Use **Revoke on linked computers** on a computer or **Unpair this device** on the phone. Unpairing also ends sessions linked through another computer. To separate them again, revoke and pair the devices afresh.

This shares the ability to end those sessions. Each computer keeps its own account, files, history and permissions. Ordinary Tailscale pairing, an SSH alias and a guest invitation do not enroll a machine or link sessions.

If a linked computer is unreachable, the phone pauses access while keeping its sign-in. Local revocation still works. When delivery is pending, leave the host running or choose **Try again**. Once the computers reconnect, tome rechecks the linked sessions before allowing access. A new enrollment at an old address cannot confirm the previous link.

## Remove a device

On the mini PC, open **Settings → Devices** and choose **Revoke** beside the phone. tome disconnects its live sessions, rejects its saved credential and removes its pending notifications. You can revoke an existing device even when the phone listener is disabled. You can also choose **Unpair this device** on the phone. Pairings expire after one year. After revocation or expiry, an open phone app returns to the code screen when it next reaches the host. This clears unsent text. A temporary connection loss keeps your draft in the open window. Revoking access cannot erase downloaded files or content already visible on an offline phone. Follow the [device checklist](local-verification.md#on-real-devices-and-accounts) before relying on phone notifications. App-provider sign-ins have separate lifetimes.
