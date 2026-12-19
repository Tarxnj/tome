# `@tome/spine`

Use this package when an application needs a plugin host, a browser client or workers. You supply authentication, routes, storage policy and the UI. The only package dependency is TypeBox. An agent can also run on its own with `@tome/agent`.

## Start a service

After building the repository, run `node examples/plugin-application.ts`. It sends real HTTP requests to a temporary local application. The same example runs with just the packed spine library installed.

```ts
import { definePlugin, PluginHost } from "@tome/spine";

const catalog = definePlugin<void, string>({
	name: "catalog",
	version: "1",
	start: () => ({ handle: (request) => request === "list" }),
});
const host = new PluginHost<void, string>([catalog]);
await host.start();
try {
	console.log(await host.handle("list")); // true
} finally {
	await host.close();
}
```

Use a request type that carries the authenticated caller and a way to reply. Authenticate before calling `handle`. The first handler to return `true` claims the request. A host with no matching handler returns `false`.

## Choose an entry point

| Import under `@tome/spine` | Responsibility                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `/plugins`                 | Define a plugin, select overrides by name and check dependencies.                           |
| `/host`                    | Start services, replace live handlers, drain pending work and persist revisions.            |
| `/protocol`                | Check event payloads and share schemas for module actions and revision history.             |
| `/client`                  | Send JSON requests, check responses and reconnect a browser socket.                         |
| `/sync`                    | Broadcast current events to authenticated peers and local observers.                        |
| `/permissions`             | Validate resource grants and limit edits to actions the service still allows.               |
| `/workers`                 | Launch sessions on demand, retire idle workers and stage module changes.                    |
| `/testing`                 | Use `createHostFixture` for an ephemeral loopback listener and a disposable data directory. |

## Add an agent or a client

A plugin can contribute an `agent` object. The host gives that contribution the plugin name. Supply your contribution type to `definePlugin` when you want the compiler to check its fields. With a tome agent, pass `host.extensions()` to `createRegistry` from `@tome/agent`. A tool-only service can use the agent registry directly. The application chooses its execution engine separately when it creates the runtime.

Browser code imports `/client` and `/protocol` directly. Give `createClient` an origin when calling from Node. Use an absolute path such as `/status` for each request. The client rejects other origins and redirects. A 401 invokes the application's `unauthorized` callback. The caller decides whether to retry. Return the disposer from `connectSocket` to the owner of the connection and call it when the view closes. Fetch current state on reconnect. Events can be missed during a disconnect or when a peer falls behind.

## Update and recover

Declare dependencies in `requires`. The host starts dependencies first. If startup fails, it closes the services that started in reverse order. A live replacement must keep the dependency list and use a version 1 service with `reload: "live"`. A failed start leaves the existing service active. After a swap the old service finishes in-flight requests before it closes.

`RevisionStore` stores files by content hash and publishes the selected revision through an atomic rename. Supply the SHA-256 digest of a stable source identity as the module ID. Serialize changes for each ID. Keep the selection returned by `read` when publishing the next decision. The store retains the last 50 numbered decisions. Verify a staged file with `isStaged` before loading it. A digest detects changed content. You must decide which code to trust.

`SessionPool.changeModules` stages a selection across participating workers. If the save fails, the pool rolls back staged code. If activation fails after the save, the pool retires the affected worker. The replacement loads the saved selection.
