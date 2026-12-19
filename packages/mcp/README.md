# `@tome/mcp`

First-class Model Context Protocol (MCP) client, transports, and hot-reloading tome `Extension` adapter.

The `callers` and `deferred` options apply to the server's tools and to the resource and prompt tools that tome adds. With `callers: ["tools"]`, only other tools can invoke them.

HTTP and stdio transports can reopen while the old session is closing. tome ignores late replies and disconnect events from the old session. Each HTTP connection negotiates its own protocol version. Cancelling a request or closing the connection releases a pending event stream even when a custom fetch implementation ignores the abort signal.

The client checks the server description, tool lists, resources, prompts and tool replies before returning them. A malformed result raises `McpError` with the method name. After a failed `tools/call` reply, verify the remote action before retrying. For custom methods, `client.request()` returns unknown data by default. Validate that data in your application. Supplying a TypeScript type argument alone does not check the reply.

The HTTP and stdio transports check the JSON-RPC version, message ID, and request or response fields. HTTP ignores invalid envelopes in a batch. Stdio reports a malformed line through `onerror` and continues with the next line.

For a custom transport, import `isTransportMessage` from `@tome/mcp/client`. Pass it decoded JSON before calling `onmessage`. It checks the JSON-RPC envelope. The client validates the payload for the specific method.

The stdio transport keeps the last 16,384 characters of server diagnostics by default. Set `stderrLimitChars` to a nonnegative safe integer to change this limit. Set it to zero to discard stderr while continuing to read tool replies.

## Stable tool names

The framework and workspace await `mcpToolBindings(prefix, tools, policy)` from `@tome/mcp/client` for registration and grants. The prefix can use up to 45 characters. Registered names fit within 64 characters. Longer names keep a readable beginning and a stable digest. Duplicate remote or registered names fail discovery. Each binding pairs the remote tool with its registered name, input schema and retry policy. The default policy follows the tool’s read-only hint. Supply `"unsafe"` as the third argument to prevent automatic re-execution on recovery. The name depends on the raw name and prefix. Filtering or reordering tools does not change it. For example, `read.issue` becomes `read_x2e_issue`, while `read_issue` stays unchanged. The mapping also escapes literal `_x` sequences and reserves `list_resources`, `read_resource` and `get_prompt` for local helpers. The remote server still receives its original tool name. Use the current registered names when configuring tool lists.

## Entrypoints

- `@tome/mcp` (portable across Node, browsers, and Cloudflare Workers): `McpClient`, `HttpMcpTransport`, `InMemoryMcpTransport`, `createInMemoryMcpPair`, `createMcpExtension`, and `McpManager`.
- `@tome/mcp/stdio` (Node.js): `StdioMcpTransport` for local child-process MCP servers over newline-delimited JSON-RPC 2.0.

## Example

```ts
import { createRegistry, createRuntime } from "@tome/agent";
import { HttpMcpTransport, McpManager } from "@tome/mcp";
import { StdioMcpTransport } from "@tome/mcp/stdio";

const registry = createRegistry();
const mcp = new McpManager({ registry });

await mcp.addServer({
	id: "docs",
	transport: new HttpMcpTransport({ url: "https://mcp.example.com/mcp" }),
	deferred: true, // discover via @tome/tools tool_search (BM25)
});

await mcp.addServer({
	id: "fs",
	transport: new StdioMcpTransport({ command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] }),
});
```

## Reloads and diagnostics

When a server changes its tool list, `McpManager` reloads the extension in the registry. If discovery fails during a refresh, the manager keeps the last working tools and records `lastError`. The next successful refresh clears the error. Disconnecting or removing the server withdraws its tools even if closing the transport fails. Supply a transport factory to `addServer` so `reconnect(id)` can open a new connection.

Use `new McpClient({ transport, onError })` to observe background failures such as an undelivered cancellation, a failed reply or a throwing listener. `McpManager` sends these to `onError(id, error)` along with refresh, reload callback and cleanup failures. A failing reporter cannot disconnect a healthy server or change the error returned to the caller. A failed initialization closes the attempted transport once. [Connection tests](test/managed-connections.test.ts)
