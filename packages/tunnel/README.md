# tome Tunnel

Reach an application on a private computer through a gateway you operate. The host opens an outbound WebSocket over TLS. Your browser visits the application's HTTPS address. The gateway forwards traffic to a single listener on the host's loopback interface.

You need a running host, a reachable gateway, DNS and certificates. The application must authenticate its users. Anyone who can reach the public address can send it traffic. Never point the tunnel at an unprotected admin service. A connection only carries traffic. It does not sync project files or run jobs on the gateway.

## Install

Use Node.js `>=22.19.0 <26 || >=26.15.1`. The ESM package uses `ws` for WebSockets and `typebox` for grant validation. It does not require an agent, database or desktop app.

From the repository root, run `npm ci` and `npm run build -w @tome/tunnel`. Use `node packages/tunnel/bin/tome-tunnel.mjs --help` in a checkout. To install just the library in another project, use its release archive.

```sh
npm install ./tome-tunnel-0.0.1.tgz
npx --no-install tome-tunnel --help
```

## Keep TLS on the host

Use one dedicated public listener per application hostname. Point `desk.example.org` and `gateway.example.org` to the gateway. The host keeps the private key for `desk.example.org`. The gateway needs its own certificate for `gateway.example.org` and permission to bind its ports.

On the gateway, start the listener under a dedicated account. Use a service manager to keep it running. The listening message confirms that both ports are open and shutdown handlers are ready. Send `SIGTERM` or `SIGINT` to close both listeners.

```sh
export TOME_RELAY_DIR="$HOME/.tome-relay"
export TOME_RELAY_PASSTHROUGH=desk.example.org
export TOME_RELAY_CERT=/etc/tome/gateway.pem
export TOME_RELAY_KEY=/etc/tome/gateway.key
tome-tunnel serve
```

In another terminal with the same settings, create a single-use invitation. Send it privately to the host operator. The invitation expires after ten minutes.

```sh
tome-tunnel invite https://desk.example.org https://gateway.example.org:8443
```

On the host, run the following command and paste the invitation at the prompt. Choose a new path. The resulting file contains a long-lived credential. Keep it private.

```sh
tome-tunnel enroll "$HOME/desk.json"
```

An application using the library can now forward traffic to its own HTTPS listener on `127.0.0.1:4189`. Start that listener first and ensure its certificate covers `desk.example.org`. A browser still needs to authenticate to the application.

```ts
import { connectRelay, readGrant } from "@tome/tunnel";
import { homedir } from "node:os";
import { join } from "node:path";

const connection = connectRelay({
	grant: readGrant(join(homedir(), "desk.json")),
	port: 4189,
});

process.once("SIGTERM", () => connection.close());
```

Read `connection.status` for `connecting`, `connected`, `reconnecting` or `closed`. A connection to the gateway confirms only the control channel. Verify the application from a separate network. Calling `close()` stops retries and active streams.

## Reconnection

An active host keeps its address until it disconnects or loses its grant. If a second host presents the same valid grant, the gateway returns HTTP 409 on the control channel. The second client reports `reconnecting` with `connection.addressInUse` set to `true`. Stop the first client or enroll the second at a different address. An older gateway without this signal reports an ordinary disconnection.

Ordinary retries start after about a second and can take up to 30 seconds. A busy address waits at least one gateway heartbeat (15 seconds) and up to five minutes. Each delay includes a random offset to spread retries. The client honors longer `Retry-After` delays in seconds or as an HTTP date, up to one hour. It closes a refused handshake without waiting for a response body. A connection that lasts at least two heartbeat intervals resets the delay for the next disconnect.

## Operate the gateway

- `tome-tunnel list` lists registrations, including pending invitations. It does not check whether a host is online.
- `tome-tunnel revoke https://desk.example.org` removes a registration. Active streams close on the next check, normally within 15 seconds. Revoke before replacing an expired invitation or a lost credential.
- `TOME_RELAY_BIND`, `TOME_RELAY_PORT` and `TOME_RELAY_CONTROL_PORT` default to `0.0.0.0`, `443` and `8443`. Include a nonstandard port in the corresponding HTTPS origin. Use bare hostnames for `TOME_RELAY_PASSTHROUGH`.
- In host TLS mode, the gateway can observe connections and traffic sizes. Protect the host's certificate and control of its DNS.

If you trust the gateway to read and modify application traffic, you can leave `TOME_RELAY_PASSTHROUGH` unset. The gateway then terminates HTTPS for each registered hostname, and the local service receives HTTP. Configure a certificate covering those names. Replace invitation and enrollment with `tome-tunnel grant https://desk.example.org /private/desk.json` on the gateway. Transfer that file privately to the host and remove the transfer copy. Store the gateway's grant directory separately.

## Link owner computers

Use a trusted gateway with wildcard DNS and a certificate covering each machine hostname. Set `TOME_RELAY_DOMAIN` to the base domain on the gateway. Issue `tome-tunnel link home studio` and paste the one-use invitation into `tome-tunnel join studio.json` on the computer. Repeat with a different name for the second computer. Group membership lets peers discover one another. The receiver decides which actions it permits. [Read the setup and trust model](../../apps/workspace/docs/machines.md).

Create a client with `machineNetwork(readGrant(file))`. Each member returned by `list()` has an `id`, `online` and an opaque `accessId` specific to the two enrollments in this direction. Use `call(id, body, accessId)` to reject a destination that changed since discovery. The third argument is optional.

On `POST /api/network/incoming`, call `caller(request.headers.authorization)`. Reject an undefined result. Use the returned ID to look up local permissions, then validate and authorize the requested action. Store rules under this ID instead of a reusable hostname. `authorizes(header)` checks only the gateway proof. Update the gateway and hosts together. Ordinary host grants and host TLS invitations cannot enable discovery. The [network integration test](test/machine-routing.test.ts) shows a standalone receiver.

## Embed the gateway

Use `serveRelay()` for an in-process gateway. It returns the bound ports, `refresh()` to check revoked grants immediately and `close()` for shutdown. The grant functions use the same private directory as the CLI. [API reference](../../docs/api/tunnel/README.md)
