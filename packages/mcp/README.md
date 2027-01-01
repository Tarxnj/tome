# `@tome/mcp`

First-class Model Context Protocol (MCP) client, transports, and hot-reloading tome `Extension` adapter.

The `callers` and `deferred` options apply to the server's tools and to the resource and prompt tools that tome adds. With `callers: ["tools"]`, only other tools can invoke them.

HTTP and stdio transports can reopen while the old session is closing. tome ignores late replies and disconnect events from the old session. Cancellation, timeouts and disconnects release pending JSON and event stream reads.

## Choose a connection

`protocol: "auto"` first tries the session handshake. A server that explicitly rejects the handshake can negotiate stateless calls through `server/discover`. Choose `"session"` or `"stateless"` on `McpClient` or a manager entry to fix the mode. Stateless requests carry the negotiated protocol and client information. The HTTP transport uses the method, tool name and supported parameter annotations for routing. Inspect a tool’s registered schema after refreshing its server.

Use `mcpEndpointProblem(new URL(address), authenticated)` from `@tome/mcp/config` to check a proposed endpoint. It returns an error message or `undefined`. Browser authorization and the HTTP transport’s `Authorization` header require HTTPS except on `localhost`, `127.0.0.1` and `[::1]`. Keep credentials out of the URL. Use the service's final address because the transport disables redirects and ambient cookies.

`mcpAuthorizationChallenge(response.headers)` reads the bearer challenge. Pass it as `challenge` to `discoverMcpAuthorization(url, options)`. This returns the resource, issuer, endpoints, supported registration method and requested scope. It sends no credentials. The host supplies its network policy through `checkEndpoint`, controls the callback and stores credentials. Use the [desktop connection guide](../../apps/workspace/docs/connections-and-skills.md#connect-an-app) for those controls.

If a server returns HTTP 404 for an established session, tome discards its session ID and negotiated version. Reconnect the client before sending another request. The failed call is never replayed automatically.

The client checks the server description, tool lists, resources, prompts and tool replies before returning them. A malformed result or a repeated pagination cursor raises `McpError` with the method name. After a failed `tools/call` reply, verify the remote action before retrying. For custom methods, `client.request()` returns unknown data by default. Validate that data in your application. Supplying a TypeScript type argument alone does not check the reply.

Opening a client, ordinary requests and HTTP transport calls each have a 60-second timeout. The connection deadline covers transport startup through the last handshake message. To cancel sooner, call `connect({ signal })` with your own abort signal. A custom transport should heed the signal during `start` and `send` and release pending work in `close`. Only one connection attempt can run per client. Calling `connect()` again ends outstanding requests, input prompts and subscriptions before the new handshake. A paginated list stops at a session change and discards earlier pages. HTTP drops the old routing headers and releases the previous session. Fetch the new tool list with `listTools()` before calling its tools. Server information, instructions, capabilities and the negotiated protocol are available after setup and clear on disconnect.

Ordinary requests start a new deadline for each call. A live subscription stays open until cancellation, a server response or a disconnect. Set `requestTimeoutMs` on the client, `timeoutMs` on an individual request, or `timeoutMs` on the HTTP transport. Each accepts whole milliseconds up to 2,147,483,647. Zero disables only that timer. An HTTP timeout while reading a response rejects the waiting request even when its client timer is off. A session deletion at disconnect waits at most five seconds. A timeout can occur after the server has acted. Check its state before repeating a write.

Use `client.callTool(name, args, { onProgress, idleTimeoutMs, timeoutMs })` to follow a slow operation. An update carries a `progress` number and optional `total` and `message`. Only increasing values for the pending request renew its idle timer. Each server round gets a new idle timer. The original deadline and the HTTP transport limit still apply. Connect `mcpProgressWriter(write)` for bounded one-line updates. The agent extension does this automatically. [Progress tests](test/progress.test.ts)

The HTTP, stream and stdio transports check the JSON-RPC version, message ID, and request or response fields. HTTP ignores invalid envelopes in a batch. Empty or invalid event envelopes leave the last valid event ID and retry budget intact. A session feed stops after four unsuccessful retries. A lost tool response can resume over GET from a saved event ID without repeating its POST. Stdio reports a malformed line through `onerror` and continues with the next line.

An HTTP request needs its own matching JSON-RPC response. A successful HTTP acknowledgement finishes a notification without waiting for a response body. It cannot complete a request. For concurrent calls, a response on one request’s stream cannot settle a different request. If a result is missing, verify the outcome with the service before repeating an action.

Tool arguments must be objects. If a custom caller supplies a different value, the extension rejects it before sending a request. The manager processes refreshes for each server in order, including requests made during discovery.

For a custom transport, import `isTransportMessage` from `@tome/mcp/client`. Pass it decoded JSON before calling `onmessage`. It checks the JSON-RPC envelope. The client validates the payload for the specific method.

Set `maxMessageBytes` on an HTTP, stream or stdio transport to bound a JSON reply, an individual server event or a process line. The default is 16 MiB. Partial messages count toward the limit.

If your application already has a pair of Web Streams, pass them to `new StreamMcpTransport({ readable, writable })` from `@tome/mcp/client`. It reads the server's output and writes to its input using the same line format as stdio. For Node streams, use `Readable.toWeb(child.stdout)` and `Writable.toWeb(child.stdin)`. Closing the transport cancels reading, closes the writer or aborts a blocked write, and releases both locks. Supply fresh streams for a new session. Your application owns process cleanup. [Stream examples and tests](test/stream-transport.test.ts)

When tome starts a child with `StdioMcpTransport`, closing the connection ends standard input and allows 500 ms for the server to save and exit. If the pipe is already broken, shutdown proceeds immediately. A process still running then gets a termination signal and up to 1.5 seconds to exit before a forced stop. A supplied process group handler controls escalation instead.

The stdio transport keeps the last 16,384 characters of server diagnostics by default. Set `stderrLimitChars` to zero to discard diagnostics. Set `inheritEnv: false` to pass `env` without merging the parent environment. On Windows an omitted search path is explicitly empty. Set `Path` or `PATH` to let the server find other programs. Windows can still add system variables such as `SystemRoot`. The host can set `stopProcessGroup` to launch a detached group and take responsibility for stopping its processes. On Unix this runs even if the group leader exits before helpers close their pipes. If the callback fails, the transport reports the error and tries to stop the child if it is still running. For servers that write non-protocol logs on stdout, `ignoreNonRpcOutput` skips unrelated lines and still reports invalid JSON-RPC envelopes.

## Review a server file

Import `readMcpFile` from `@tome/mcp/config` and pass JSON text. Use a single `mcpServers` or `servers` object. Each result includes its name and either an error or one connection to review. Parsing has no effect on the network, the filesystem or running processes.

- An HTTP entry has a `url`. An optional `oauth` object selects browser sign-in and can supply a public `clientId`. An HTTPS entry can instead include one bearer token in the `Authorization` header.
- A local entry has a `command` and optional `args`, `env` and absolute `cwd`. The caller must validate the folder on the host before starting the process.
- Values are literal. Disabled entries and unsupported options produce an error for that entry. Keep tokens and environment values private, including in logs. Approve the exact command, arguments and folder before passing any secrets to the program.

## Sign in with a browser

Run [`node examples/mcp-sign-in.ts`](../../examples/mcp-sign-in.ts) for a complete simulated round trip. It never sends a real login request.

Pass an `AbortSignal` as `signal` to discovery, sign-in and grant renewal. Cancelling while consent is pending prevents code exchange. The ten-second discovery deadline still applies with a caller signal. Registration and token requests each have their own ten-second deadline.

1. Call `discoverMcpAuthorization` with the service address and challenge. Pass the previous grant’s issuer as `preferredIssuer` to keep it selected when the service changes the list order. This is a preference. Compare the returned issuer with the one that issued your client ID before reusing a registration. If it changed, obtain a registration for the new issuer. Check the issuer and requested scopes with the user. Supply the same URL policy to discovery, sign-in and renewal.
2. Import `beginMcpSignIn` from `@tome/mcp/oauth`. Pass the validated settings and `{ redirect, client: { clientId } }`. For an issuer supporting dynamic registration, omit `client` to register a public application. Use a loopback or HTTPS callback controlled by your app. Registration requests identify loopback callbacks as `native` and other HTTPS callbacks as `web`. For a confidential client, set `client.secret` only on a trusted server and only with its own issuer. Set `client.authMethod` if the registration specifies `client_secret_basic` or `client_secret_post`. When no method is specified, the client prefers HTTP Basic and can use form authentication if the token endpoint advertises that method. Incompatible registrations fail before consent.
3. Check the returned `url` before opening it in a browser. A dynamic registration must allow a public client and the exact callback. The grant records the selected authentication method for renewal. Keep the attempt private. Pass the matching callback’s search parameters to `complete(query)` once. It validates the browser response and exchanges the code with PKCE. A returned `iss` must match the discovered issuer exactly. Discovery, registration and token responses each have a 1 MiB limit. To manage pending attempts on Node, use [`SignInAttempts`](../kit/README.md#authenticate-an-application).
4. Store the whole returned grant securely. Send its `access` token only to that service. When it expires call `refreshMcpGrant(grant, options)` once per account and atomically replace the stored grant. Keep transient errors separate from `McpSignInRequired`, which needs user action. If that error has `clientRejected` set, discard the rejected dynamic registration before beginning another sign-in. An operator who supplied a fixed client ID may need to check it with the service. Never log the grant, authorization code or callback URL.

## Answer a server request

A server can ask for roots, user input or a model response. By default the client supplies none of them. In a trusted connection, register only the handlers the user allowed. Each receives the request parameters and an abort signal. For example, a read-only documentation tool can discover one selected directory.

```ts
import { McpClient, HttpMcpTransport } from "@tome/mcp/client";

const client = new McpClient({
	transport: new HttpMcpTransport({ url: "https://docs.example.com/mcp" }),
	inputHandlers: {
		"roots/list": () => ({ roots: [{ uri: "file:///work/manuals", name: "Manuals" }] }),
	},
});
```

A root describes a location. Exposing its URI shares its name with the server and grants no filesystem access. Use `elicitation/create` to ask your user for input or `sampling/createMessage` to request generation. Enforce your own consent and data limits before answering. You can supply the same handlers on a manager entry. Set `logLevel` to request stateless log messages.

For a server-specific input method, set `inputHandlers.custom` on the client or manager entry. A handler receives the parameters and an abort signal. It must return an object. A direct function registers the method for that connection. To require both peers to advertise the same extension, register `{ extension, respond }` and include its name in `clientCapabilities.extensions`. Unknown methods fail before the client answers any question in that batch. A custom handler cannot override the three built-in methods.

For stateless connections, `callTool`, `getPrompt` and `readResource` keep the server's opaque state and your replies within the originating call. A call can take up to 16 rounds. If the sixteenth response requests more input, the exchange stops without sending another answer. The caller's timeout covers all rounds and the wait for local input. If a synchronous input handler runs past the deadline, the client stops before asking the next question or sending the answers. Closing the connection also stops the exchange. For a custom extension, advertise it in `clientCapabilities.extensions` and pass `extensionResults` keyed by result type on the individual call. Each entry names an `extension` both peers advertised and a `respond(result, signal)` function returning the next opaque state. The low-level `request` method returns the first result as received, for applications that store a pending decision themselves.

If the HTTP server explicitly rejects the routing headers for that call with a matching request ID, HTTP 400 and error code `-32020`, the client checks the catalog and tries the same tool once with refreshed headers. It stops if the tool disappeared. A connection failure, ordinary server error or timeout does not trigger this retry.

## Browse a resource catalog

Call `client.listResourceCatalog({ signal })` to get both `resources` with fixed addresses and `resourceTemplates` with parameters. A server can implement either list. A JSON-RPC "method not found" response makes that part empty. Other errors reach the caller. The extension’s `list_resources` tool includes both kinds. Pass a concrete URI to `readResource` or `read_resource` after filling in the template.

For an interface that loads one page at a time, call `listResourcesPage()` or `listResourceTemplatesPage()`. Each returns `{ items, nextCursor? }`. When `nextCursor !== undefined`, pass the exact string back with `{ cursor: nextCursor }`, including an empty string. The client treats a missing or null cursor as the end.

`listTools`, `listResources`, `listResourceTemplates` and `listPrompts` collect all pages. They reject repeated cursors, more than 1,024 pages or a total beyond the client’s `maxCatalogBytes` budget for that list (16 MiB by default, measured as UTF-8 JSON of the normalized pages). This keeps a peer from holding the caller in an open-ended loop. No partial list is returned.

## Read a result

`client.callTool()` returns the validated MCP result. For a specialized exchange using `client.request()`, validate a complete tool reply with `parseMcpToolResult`. `mcpToolOutput` maps text, images, resource references and structured replies for the agent. It never fetches a linked resource. Audio appears as a media type label. An empty content list falls back to the structured value when available. The extension binds a declared `outputSchema` as `structuredOutputSchema` for nested tool calls.

Use `createMcpOutput()` for the same delivery rules as the workspace and `createMcpExtension`. The returned async function takes a tool definition, a validated result and an optional `{ callId, signal }`. It retains the beginning and end when the combined text exceeds 50 KiB of UTF-8 or 2,000 lines. Supported image blocks stay visible. Embedded UTF-8 text, JSON and XML can be read even when encoded as bytes. A link names the reader when the extension exposes it.

To change the byte limit or store a complete result, pass `{ maxTextBytes, save }` to `createMcpOutput` or set `output` on the extension or manager entry. The optional async `save(file, signal)` receives a text copy when the excerpt is needed and a byte array for each non-image binary resource. It returns a reference the agent can read or `undefined` to decline. Choose an authorized destination yourself. Treat resource URIs as labels, never as local paths. Use the call ID, file kind and binary block index to deduplicate retries. A failed save adds a short notice without disclosing the storage error. Cancellation stops further saves. By default the adapter writes no files.

Set `nestedResults: "protocol"` on `createMcpExtension` or a manager entry when another tool needs the original content blocks. A script can then read `result.content`, `result.structuredContent` and `result.isError`. Binary blocks stay in memory as base64 and can be saved in the conversation’s tool results. This mode removes MCP `_meta` from the reply, content blocks and embedded resource records. It leaves application data inside `structuredContent` intact and checks that value against the server’s declared schema. Direct model calls still receive the usual rendered output. By default nested calls receive the declared structured value or the rendered output.

## Stable tool names

The framework and workspace await `mcpToolBindings(prefix, tools, policy)` from `@tome/mcp/client` for registration and grants. The prefix can use up to 45 characters. Registered names fit within 64 characters. Longer names keep a readable beginning and a stable digest. Duplicate remote or registered names fail discovery. Each binding pairs the remote tool with its registered name, input schema and retry policy. The default policy follows the tool’s read-only hint. Supply `"unsafe"` as the third argument to prevent automatic re-execution on recovery. The name depends on the raw name and prefix. Filtering or reordering tools does not change it. For example, `read.issue` becomes `read_x2e_issue`, while `read_issue` stays unchanged. The mapping also escapes literal `_x` sequences and reserves `list_resources`, `read_resource` and `get_prompt` for local helpers. The remote server still receives its original tool name. Use the current registered names when configuring tool lists.

## Entrypoints

- `@tome/mcp` (portable across Node, browsers, and Cloudflare Workers): `McpClient`, `HttpMcpTransport`, `InMemoryMcpTransport`, `createInMemoryMcpPair`, `createMcpExtension`, and `McpManager`.
- `@tome/mcp/client` exposes the transport-neutral client and discovery without agent extension registration.
- `@tome/mcp/config` reads server settings without starting a connection. For a manual callback form, `mcpSignInCode(query)` checks that the reply contains one code and one state, with no error, competing issuer fields or tokens. It returns the code or `undefined`. The host still needs to validate the return address, state and issuer using the original attempt.
- `@tome/mcp/oauth` handles browser sign-in, code exchange and grant renewal.
- `@tome/mcp/stdio` (Node.js): `StdioMcpTransport` for local child-process MCP servers over newline-delimited JSON-RPC 2.0.

## Example

Replace the example URL with your MCP endpoint. The second server runs through `npx` and can access the current directory. This example lists the registered tools and closes both connections. In a long-running application, close the manager at shutdown.

```ts
import { createRegistry } from "@tome/agent";
import { HttpMcpTransport, McpManager } from "@tome/mcp";
import { StdioMcpTransport } from "@tome/mcp/stdio";

const registry = createRegistry();
const mcp = new McpManager({ registry });

try {
	await mcp.addServer({
		id: "docs",
		transport: new HttpMcpTransport({ url: "https://mcp.example.com/mcp" }),
		deferred: true, // discover via @tome/tools tool_search (BM25)
	});

	await mcp.addServer({
		id: "fs",
		transport: new StdioMcpTransport({
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
		}),
	});
	console.log(
		registry
			.snapshot()
			.tools()
			.map(({ tool }) => tool.name),
	);
} finally {
	await mcp.close();
}
```

## Reloads and diagnostics

A notification listener opens a shared event stream when supported. The last listener to unsubscribe closes it. A dropped stream can reconnect up to four times with increasing delays. Pass a second callback to `client.onNotification` to refresh cached lists after a gap. The manager does this automatically. A session-based stream can resume an interrupted result over HTTP GET from the last complete event ID. A broken event cannot advance that ID. If the server clears it, the caller gets an interruption error and can check the service before retrying. Stateless subscriptions start again with a new ID. Neither action resubmits a tool. [Event stream tests](test/list-changes.test.ts)

Use `client.onListChange(async (changed) => { … })` to watch only catalog updates. The set contains `tools`, `resources` or `prompts`. Changes received during a refresh share one follow-up call. After a gap in the feed, check all three. Invoke the returned function to unsubscribe. `onNotification` still receives individual notifications.

When a server changes its tool list, `McpManager` reloads the extension in the registry. If discovery fails during a refresh, the manager keeps the last working tools and records `lastError`. The next successful refresh clears the error. Disconnecting or removing the server withdraws its tools even if closing the transport fails. Supply a transport factory to `addServer` so `reconnect(id)` can open a new connection.

`await manager.close()` waits for the current servers and any transports still shutting down after removal. If registry rules prevent removing some servers, the manager finishes closing the rest before reporting the error. The blocked servers stay reachable. Clear the rule and retry. Multiple blocked withdrawals produce one `AggregateError`.

Each manager owns the specific definition it installs under `mcp:<id>`. An existing registration from another loader blocks a connection with that name. Refresh and removal leave a replacement from another loader alone. If you unregister the current definition directly, use `reconnect(id)` to install it again. If a registry validator blocks removal, clear the conflict before retrying. Set `maxCatalogBytes` on the server entry to limit each automatically collected list, including all pages. The default is 16 MiB.

Await `client.close()` before discarding a client. Concurrent closes wait for the same transport shutdown, including cleanup after a failed handshake. On Unix, the stdio transport waits for your `stopProcessGroup` callback before reporting a disconnect, even if the server exits on its own.

Use `new McpClient({ transport, onError })` to observe background failures such as an undelivered cancellation, a failed reply or a throwing listener. `McpManager` sends these to `onError(id, error)` along with refresh, reload callback and cleanup failures. A failing reporter cannot disconnect a healthy server or change the error returned to the caller. A failed initialization closes the attempted transport once. [Connection tests](test/managed-connections.test.ts)
