# packages/mcp/src/authorization.ts

[API index](../../README.md)

Source: [`packages/mcp/src/authorization.ts`](../../../../packages/mcp/src/authorization.ts).

## Symbol `McpAuthorization`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/authorization.ts#L13).

```ts
export interface McpAuthorization {
	readonly issuer: string;
	readonly authorizationEndpoint: string;
	readonly tokenEndpoint: string;
	readonly registrationEndpoint?: string;
	readonly tokenEndpointAuthMethods?: readonly string[];
	readonly issuerRequired: boolean;
	readonly supportsClientMetadata: boolean;
	readonly resource: string;
	readonly scope?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `issuer` | [Source](../../../../packages/mcp/src/authorization.ts#L14) |
| `authorizationEndpoint` | [Source](../../../../packages/mcp/src/authorization.ts#L15) |
| `tokenEndpoint` | [Source](../../../../packages/mcp/src/authorization.ts#L16) |
| `registrationEndpoint` | [Source](../../../../packages/mcp/src/authorization.ts#L17) |
| `tokenEndpointAuthMethods` | [Source](../../../../packages/mcp/src/authorization.ts#L18) |
| `issuerRequired` | [Source](../../../../packages/mcp/src/authorization.ts#L19) |
| `supportsClientMetadata` | [Source](../../../../packages/mcp/src/authorization.ts#L20) |
| `resource` | [Source](../../../../packages/mcp/src/authorization.ts#L21) |
| `scope` | [Source](../../../../packages/mcp/src/authorization.ts#L22) |

## Symbol `McpAuthorizationChallenge`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/authorization.ts#L7).

```ts
export interface McpAuthorizationChallenge {
	readonly resourceMetadata?: string;
	readonly scope?: string;
	readonly error?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `resourceMetadata` | [Source](../../../../packages/mcp/src/authorization.ts#L8) |
| `scope` | [Source](../../../../packages/mcp/src/authorization.ts#L9) |
| `error` | [Source](../../../../packages/mcp/src/authorization.ts#L10) |

## Symbol `McpDiscoveryOptions`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/authorization.ts#L25).

```ts
export interface McpDiscoveryOptions {
	readonly challenge?: McpAuthorizationChallenge;
	/** Reuse this issuer when advertised. Check the returned issuer before supplying a registered client. */
	readonly preferredIssuer?: string;
	readonly fetch?: typeof globalThis.fetch;
	/** Apply host-specific network policy to each discovered address, including browser and token endpoints. */
	readonly checkEndpoint?: (url: URL) => void | Promise<void>;
	readonly signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `challenge` | [Source](../../../../packages/mcp/src/authorization.ts#L26) |
| `preferredIssuer` | [Source](../../../../packages/mcp/src/authorization.ts#L28) |
| `fetch` | [Source](../../../../packages/mcp/src/authorization.ts#L29) |
| `checkEndpoint` | [Source](../../../../packages/mcp/src/authorization.ts#L31) |
| `signal` | [Source](../../../../packages/mcp/src/authorization.ts#L32) |

Referenced declarations: [`McpAuthorizationChallenge`](authorization.md#symbol-mcpauthorizationchallenge).

## Symbol `discoverMcpAuthorization`

Kind: function.

[Source declaration](../../../../packages/mcp/src/authorization.ts#L144).

```ts
export declare function discoverMcpAuthorization(address: string | URL, options?: McpDiscoveryOptions): Promise<McpAuthorization>;
```

Referenced declarations: [`McpAuthorization`](authorization.md#symbol-mcpauthorization), [`McpDiscoveryOptions`](authorization.md#symbol-mcpdiscoveryoptions).

## Symbol `mcpAuthorizationChallenge`

Kind: function.

[Source declaration](../../../../packages/mcp/src/authorization.ts#L52).

```ts
export declare function mcpAuthorizationChallenge(headers: Headers): McpAuthorizationChallenge | undefined;
```

Referenced declarations: [`McpAuthorizationChallenge`](authorization.md#symbol-mcpauthorizationchallenge).
