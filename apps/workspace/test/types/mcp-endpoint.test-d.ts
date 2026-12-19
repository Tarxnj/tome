import type { CreateMcpServerInput, McpEndpoint, McpServerConfig } from "@tome/shared";

declare function connect(endpoint: McpEndpoint): void;
declare const request: CreateMcpServerInput;
declare const connection: McpServerConfig;
connect(request);
connect(connection);
connect({ transport: "stdio", command: "node", url: null });
connect({ transport: "http", url: "https://example.org", command: null });

// @ts-expect-error A local command cannot also set a remote destination.
connect({ transport: "stdio", command: "node", url: "https://example.org" });
// @ts-expect-error A remote transport needs a URL.
connect({ transport: "http", command: null, url: null });
