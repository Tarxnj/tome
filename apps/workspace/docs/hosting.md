# Keep tome running on a dedicated computer

For a small host, [choose services at startup](app-extensions.md#select-features-at-startup). Persist the host data directory and the configured offer paths across deployments. Local named shells need Python 3 on Unix or the Windows command shell. A service manager or container that stops all child processes also ends the sessions. After a machine restart, inspect files and remote work before restarting commands.

A spare PC and a private cloud VM use the same host. That machine stays online when you close a browser or turn off a phone. A phone runs the web app and reconnects to that host. A task that needs approval waits for its owner. A second host can accept an [explicit remote request](subagents-and-a2a.md#send-a-task-from-the-app).

Use one dedicated machine or VM per owner. The operating system account running the service can use that machine's files, network and tools. Keep the desktop listener on loopback. A person with local access to that listener can act as the owner. Independent owners need separate execution environments and credentials. This example assumes an administrator who controls the machine, DNS and inbound access.

For a personal computer behind a home router, [connect Tailscale](phone.md#set-up-the-host). To operate your own gateway, [run a relay](relay.md) on the publicly reachable server and keep the agent and files on the home machine. The following setup runs the agent itself on the server.

## Prepare a host for each owner

Use a discussion invitation when two people need to work on one file. Use independent hosts when people need their own provider keys, private files and shell commands. Each owner gets a separate computer or VM, network boundary, disk, operating system account and HTTPS hostname. Two data directories under one desktop account do not provide this separation.

On a clean Linux build machine matching the target OS and CPU, build the repository first. Choose a new destination path for each owner. Create only the parent directory. The preparation script creates the destination and stops if it already exists.

```sh
npm ci --ignore-scripts
npm run build
node apps/workspace/deploy/prepare-host.mjs north.example.org ../north-host
node apps/workspace/deploy/prepare-host.mjs south.example.org ../south-host
```

The [preparation script](../deploy/prepare-host.mjs) copies compiled code, runtime assets, notices and package manifests. It installs production dependencies from the lockfile. It writes a service unit, an environment file and a proxy configuration for the requested DNS name. It refuses an existing destination. It creates no VMs, signs in to no accounts and starts no listeners.

For each owner, provision a fresh Linux VM with Node.js and Caddy. Give the VM a private disk and access only to the networks it needs. Keep the instance metadata service and other owners' private addresses out of reach. Supply the prepared `opt/tome` and `etc` files at the paths below. Review the proxy configuration before applying it. Keep the application files read-only for the service account. Set `/etc/tome/host.env` to mode `0600`.

On first launch, systemd creates two private directories. The service stores its database and master key in `/var/lib/tome`. Commands that use the service account's home folder use `/var/lib/tome-home`. Keep those paths separate. The host refuses to use a home folder as its data directory.

Configure accounts inside each owner's VM. Avoid cloning an initialized disk. Keep each owner's backups and device enrollment separate. Do not put unrelated owners in the same trusted machine group.

Verify the two owners independently. Create a chat and file on each host. Restart one host and confirm the other still works. [Restore an offline copy](desktop-and-cli.md#copy-a-stopped-workspace) only into a fresh VM for the same owner. A full copy includes the original key and credentials.

## Start on Linux

1. On a dedicated VM, install a [supported Node.js version](../../../docs/install.md#nodejs-versions), the build dependencies and the [app](../README.md). Use a read-only deployment copy under `/opt/tome` after building. Check `/usr/bin/node --version` before enabling the service. This path can differ from your shell. For Node 26, require 26.15.1 or later. Install the optional computer and voice dependencies only if you use them.
2. Copy [host.env.example](../deploy/host.env.example) to `/etc/tome/host.env` with owner-only permissions. Set the exact HTTPS origin without a path. Keep both optional flags at zero to start. Never put credentials in project files.
3. Install [tome.service](../deploy/tome.service) under `/etc/systemd/system/`. Keep the data directory at `/var/lib/tome` across upgrades. This service starts a separate workspace. For an existing desktop, prefer [user startup](desktop-and-cli.md#resume-work-after-a-power-outage).
4. Copy the [proxy example](../deploy/Caddyfile) to your dedicated Caddy configuration. Replace `assistant.example.org` with your hostname. Protect it with a private network or access gateway that passes WebSockets. Point the proxy only to the phone listener on `127.0.0.1:4189`. Avoid public access to either application port.

On the target host, run the CLI with the exact Node executable in `ExecStart`. If it reports an unsupported version, update the system installation or point the unit at a supported system-wide Node executable. A version manager in your login shell does not change the service. Start the services only after the CLI and both configuration checks pass.

```sh
/usr/bin/node /opt/tome/apps/workspace/server/dist/cli.js --help
systemd-analyze verify /etc/systemd/system/tome.service
caddy validate --config /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now tome.service
sudo systemctl reload caddy
```

Use your private VM console or an administrator-only connection to open the local desktop at `http://127.0.0.1:4188`. Configure a model and open **Settings → Devices**. Pair your phone. Visit the HTTPS address in a fresh unpaired browser to check that it asks for pairing. Verify you can revoke the phone. Check the proxy's authentication rules before enabling guest links or A2A.

## Use a named tunnel instead of a reverse proxy

An owner with a managed domain can use [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) and `cloudflared`. No tunnel starts by default.

1. Set an identity policy for the dedicated hostname in Cloudflare Access. Only allow the intended users. Configure a named tunnel route to `http://127.0.0.1:4189`. Keep the local owner port 4188 private.
2. Install `cloudflared` with [token-file support](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/cloudflared-parameters/run-parameters/#token-file). Keep its token in a private file owned by the service account, outside all agent workspaces. Set permissions to `0600`. Run one connector per host.
3. Start the built app with both environment variables set. Replace the hostname and file path.

```sh
TOME_PHONE_ORIGIN=https://assistant.example.org \
TOME_TUNNEL_TOKEN_FILE="$HOME/.config/tome/tunnel-token" npm start
```

Open **Settings → Devices** on the host and scan the code. Verify that an unapproved browser cannot reach the app. The owner device pairing check still applies. The app stops its connector during shutdown. If the connector crashes, the local host stays available. tome retries after one second, doubling the wait up to one minute. A minute of uptime resets that delay. A clean exit, SIGTERM, SIGINT or host shutdown ends retries. tome checks the private token file before each attempt. If validation or launch fails, correct the problem and restart the host. Check the connector log before relying on remote access. The tunnel operator terminates HTTPS. Use this only for an account and route you control.

For a short phone check use [temporary phone access](phone.md#temporary-phone-test). To browse conversations and assign work across computers, [join a trusted group](machines.md#join-from-settings). A temporary phone link cannot enroll a machine.

## Optional access

| Setting                                    | Effect                                                        |
| ------------------------------------------ | ------------------------------------------------------------- |
| `TOME_SHARING=1`                           | Enables [invitations](sharing.md) for selected chats          |
| `TOME_REMOTE_TASKS=1` and `TOME_A2A_TOKEN` | Enables incoming tasks over HTTPS for a trusted peer          |
| `TOME_PHONE_PORT`                          | Changes the listener port. Update the proxy upstream as well. |

Use a long random token for the trusted peer. A gateway must preserve the bearer header. Change the token and restart to rotate it. Keep logs free of credentials, full invitations and personal prompts. Disable tools the receiving agent does not need.

## Operate the host

Check `systemctl status tome` and `journalctl -u tome` on this machine. Back up the state directory, master key and workspaces together while the service is stopped. Restore into an isolated machine with sharing and remote tasks disabled. Verify saved chats, remove obsolete devices and invitations, then check scheduled work and model access before bringing the restored machine online. Avoid two active copies of scheduled work.

Test browser control, file access and local speech under the service account. A background service has its own home and temporary directory. It does not share your desktop login or its microphone session. For more on signing in over cellular data, see the [phone guide](phone.md#access-over-cellular-data).

## Automatic recovery backups

[Set up automatic backups](recovery.md) to protect conversations, attachments and files under the host's workspace. The host must be running and able to reach the chosen private drive. Store the key separately. Back up external project directories yourself. The daily snapshots below cover the SQLite database alone.

## Daily database snapshots

Mount a private, encrypted destination on the host. Create a separate directory for this owner outside the tome data folder. Grant only the service account write access. Set `TOME_BACKUP_DIR=/mnt/private/backups/tome` in the service environment. For the supplied systemd service, allow that directory with `ReadWritePaths=` and require its mount with `RequiresMountsFor=` in a service override.

The backups extension checks at startup and hourly. It creates `tome-YYYY-MM-DD.sqlite` once per UTC day with an integrity check. An existing file for that date is left alone. A missing destination produces a host warning and a retry. Set retention on the destination. Remove the variable and restart to stop scheduled writes.

A snapshot contains sensitive conversations and database records. It excludes workspace files, attachments, external projects and the encryption key. Protect those separately. Test recovery on an isolated host before relying on the backup. A local directory on the same disk cannot protect against disk failure.
