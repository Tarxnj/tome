# tome Tunnel

For a personal phone, start with [Tailscale in Settings → Devices](phone.md#set-up-the-host). tome Tunnel is optional and requires a gateway you operate.

Use [the standalone package](../../../packages/tunnel/README.md) to run a gateway without the workspace or agent. Its command is `tome-tunnel`. The workspace includes the same commands under `tome relay`. Both use the same configuration and grant files. For example, `tome-tunnel list` and `tome relay list` show the same registrations when run as the same account on the gateway.

For a map of your own machines, [link your computers](machines.md). That option uses a trusted gateway with a separate hostname for each machine.

Skip the gateway for local use or if a trusted HTTPS route already reaches the host. A relay provides an address for a paired phone away from home. It does not keep the workspace computer awake. A trusted operator can see traffic where TLS terminates.

Use `tome relay list` on the gateway to list registered hostnames without exposing keys. Registration does not guarantee a host is online. Revoking a registration and granting it again invalidates the old connection when the new host connects.

Use a relay when your workspace computer can make outbound connections but has no public address. A trusted operator runs a gateway on a server with DNS and a certificate. Each workspace gets its own hostname and a small private file. The phone uses an ordinary HTTPS address. No inbound port needs to open on the workspace computer.

The two modes below use the same device pairing and session checks. Choose the TLS endpoint before issuing a grant. You supply the hosting, DNS and certificates. No public service starts automatically.

## Managed enrollment with host TLS

A service operator can issue a ten-minute, single-use invitation instead of transferring a permanent credential. The paired browser negotiates TLS 1.3 with the workspace. The gateway carries encrypted bytes over a separate secure WebSocket. Use one dedicated public listener per workspace hostname. Additional hosts need independent listeners and ports or addresses.

On the gateway, point `desk.example.org` and `relay.example.net` at the public listener and control service. Supply a control certificate for `relay.example.net`. Use a process manager to run the following under a dedicated account with permission to listen on port 443.

```sh
export TOME_RELAY_PASSTHROUGH=desk.example.org
export TOME_RELAY_CERT=/etc/tome/control.pem
export TOME_RELAY_KEY=/etc/tome/control.key
tome relay serve
```

In a second operator terminal under the same account, issue one invitation. Keep its contents private. Give the link directly to the host owner.

```sh
TOME_RELAY_PASSTHROUGH=desk.example.org tome relay invite https://desk.example.org https://relay.example.net:8443
```

### Connect from Settings

Keep the certificate and private key for `desk.example.org` on the workspace machine. Configure the two addresses and the host’s certificate paths before starting it.

```sh
export TOME_PHONE_ORIGIN=https://desk.example.org
export TOME_RELAY_GATEWAY=https://relay.example.net:8443
export TOME_PHONE_CERT="$HOME/certs/desk.pem"
export TOME_PHONE_KEY="$HOME/certs/desk.key"
tome
```

1. On that computer, open **Settings → Devices → tome Tunnel**. Check that the gateway matches your operator’s address.
2. Paste the invitation into **Tunnel invitation** and choose **Connect tunnel**. Keep the link out of chat and screenshots. The host checks both addresses and saves its private grant in `<data-dir>/tunnel.json`. Keep the same environment on subsequent starts.
3. Wait for **Tunnel connected**. Check the certificate expiry. Open the workspace address over a different network to verify public reachability. Then use **Get pairing code** to sign in a phone you own.

If you see **Tunnel address in use**, another copy of tome is already connected for this address. That copy keeps serving requests. Stop it and choose **Reconnect now** here to switch computers. To use both computers at once, give each a separate hostname, invitation and grant file. In host TLS mode each computer also needs a matching certificate. A busy tunnel cannot issue a phone pairing code.

The host retries automatically. **Reconnect now** restarts that connection with the saved grant. If the operator revoked it, stop the host, move the old grant to a private location outside the data folder and request a new invitation. The public address and certificate still need to work. A successful gateway connection alone cannot check them.

### Connect from a terminal

For a headless host, use `TOME_RELAY_FILE` instead of `TOME_RELAY_GATEWAY`. Paste the invitation at the prompt. The command creates a new private file and refuses to replace one.

```sh
tome relay enroll "$HOME/desk.json"
export TOME_RELAY_FILE="$HOME/desk.json"
export TOME_PHONE_CERT="$HOME/certs/desk.pem"
export TOME_PHONE_KEY="$HOME/certs/desk.key"
tome
```

For a managed install, you can run `tome background enable` in that environment instead of starting an interactive host. Open **Settings → Devices**. **Tunnel connected** means the host has connected to the gateway. Check the public address separately, then pair your phone. If the connection drops, **Connecting to tunnel…** appears while the host retries. The phone opens the workspace hostname. It must trust the workspace certificate. Renew it on the workspace and restart the host. A disconnected workspace closes incoming connections before the TLS handshake. Revoke an expired invitation or lost enrollment before issuing a replacement.

The operator still observes connection timing, endpoints and sizes and can interrupt traffic. End-to-end transport depends on the browser’s certificate checks. Keep DNS, certificate issuance and the workspace key under independent owner control. Anyone who can present another valid certificate for that hostname can impersonate it. This mode adds no protection against a compromised workspace or paired device.

## Trusted gateway mode

With `TOME_RELAY_PASSTHROUGH` unset, the gateway terminates HTTPS and can see or change workspace traffic. Only use the following multi-host setup with an operator you trust with owner access.

## On the gateway

The examples below run from a built tome checkout. On a standalone gateway, replace `npm start -- relay` with `tome-tunnel`. In this example, point the DNS record for `desk.example.org` at the gateway. Use a valid certificate covering that name. For several hosts, use a certificate covering every hostname, such as a wildcard for your domain. Allow inbound TCP on the public HTTPS port and the control port. Do not publish the desktop or phone listener.

Run the service under a dedicated account with a private directory for grants. Use a service manager to grant the process permission to bind port 443 where required. Avoid running the app as root.

```sh
export TOME_RELAY_DIR="$HOME/.tome-relay"
export TOME_RELAY_CERT=/etc/tome/fullchain.pem
export TOME_RELAY_KEY=/etc/tome/private-key.pem
npm start -- relay serve
```

The defaults are `TOME_RELAY_BIND=0.0.0.0`, `TOME_RELAY_PORT=443` and `TOME_RELAY_CONTROL_PORT=8443`. Keep the control port consistent when granting access. Restart the gateway after rotating the certificate. In a second terminal under the same account and configuration, enroll one host.

```sh
npm start -- relay grant https://desk.example.org "$HOME/desk.json"
```

Use an exact HTTPS origin with no path or trailing slash. Include the public port when it differs from 443. A hostname accepts a single registration. The grant directory keeps a digest. The new JSON file contains the secret. Transfer that file privately to the workspace computer, keep it outside the project, restrict it to the service account and remove the transfer copy. Never send it to a phone or a guest.

## On the workspace computer

Keep one host running for each data directory. Start it with the private file or set the same variable on your [existing service](desktop-and-cli.md#resume-work-after-a-power-outage).

```sh
chmod 600 "$HOME/desk.json"
TOME_RELAY_FILE="$HOME/desk.json" npm start
```

The file supplies the HTTPS origin. Leave `TOME_PHONE_ORIGIN` and the named tunnel unset. The connector only reaches the loopback phone listener. Invitations and remote tasks remain opt-in. Use **Settings → Devices** on the desktop to [pair your own phone](phone.md#install-on-iphone-or-android). A host grant does not pair a device.

1. In a fresh browser, check that the address requires pairing. A disconnected host returns HTTP 503.
2. Pair the phone, start a chat and check live updates. Switch to cellular data and reopen the address. The host and gateway must both stay online.
3. Restart the gateway. An ordinary disconnect triggers [automatic retries](../../../packages/tunnel/README.md#reconnection) every one to 30 seconds. An occupied address or a delay requested by the gateway can take longer. The browser may need a reload. Revoke the device and verify that it needs a new pairing code.

## Stop or rotate access

Revoke a phone in **Devices**. To cut off an entire host, run the following command on the gateway under the same account.

```sh
npm start -- relay revoke https://desk.example.org
```

New registrations are rejected immediately. The gateway checks the grant on each new phone connection and every 15 seconds while connected. When it detects revocation, it closes active streams and returns HTTP 503 to new connections. Remove the old file and restart the host without it, or issue a fresh grant and replace the file. Revoking a host blocks this transport only. If a gateway or credential may be compromised, also revoke paired devices and guest sessions before reconnecting.

The gateway routes by TLS server name. Each registered host accepts up to 64 simultaneous streams. For persistent 503 responses, check DNS, the certificate chain, both ports, the service account's grant directory and the host file. The gateway and workspace must have the same hostname, public origin and control port. [Local checks](local-verification.md) use temporary certificates and simulated phone browsers.
