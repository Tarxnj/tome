# packages/mcp/src/oauth.ts

[API index](../../README.md)

Source: [`packages/mcp/src/oauth.ts`](../../../../packages/mcp/src/oauth.ts).

## Symbol `Account`

Kind: type.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L20).

```ts
type Account = Registration & Pick<McpAuthorization, "issuer" | "resource" | "tokenEndpoint" | "scope"> & {
	readonly redirect: string;
};
```

Referenced declarations: [`McpAuthorization`](authorization.md#symbol-mcpauthorization), [`Registration`](oauth.md#symbol-registration).

## Symbol `McpGrant`

Kind: type.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L26).

```ts
export type McpGrant = Account & {
	readonly access: string;
	readonly refresh?: string;
	/** Absolute expiry in milliseconds, when provided by the issuer. */
	readonly expires?: number;
};
```

Referenced declarations: [`Account`](oauth.md#symbol-account).

## Symbol `McpSignIn`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L53).

```ts
export interface McpSignIn {
	/** Open only this URL in the user's browser. Keep the completion function on the host. */
	readonly url: string;
	complete(query: URLSearchParams): Promise<McpGrant>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `url` | [Source](../../../../packages/mcp/src/oauth.ts#L55) |
| `complete` | [Source](../../../../packages/mcp/src/oauth.ts#L56) |

Referenced declarations: [`McpGrant`](oauth.md#symbol-mcpgrant).

## Symbol `McpSignInOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L44).

```ts
export type McpSignInOptions = Network & {
	readonly redirect: string;
	/** Pre-registered client, or a client metadata URL accepted by this issuer. */
	readonly client?: Registration;
	/** Display name to send if the server supports dynamic registration. */
	readonly clientName?: string;
	/** Pass only if the host has already generated a fresh, unpredictable state for this attempt. */
	readonly state?: string;
};
```

Referenced declarations: [`Network`](oauth.md#symbol-network), [`Registration`](oauth.md#symbol-registration).

## Symbol `McpSignInRequired`

Kind: class.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L34).

```ts
export declare class McpSignInRequired extends Error {
	/** The issuer rejected the client itself. Do not reuse that dynamic registration. */
	get clientRejected(): boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `clientRejected` | [Source](../../../../packages/mcp/src/oauth.ts#L36) |

## Symbol `Network`

Kind: type.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L13).

```ts
type Network = Pick<McpDiscoveryOptions, "fetch" | "checkEndpoint" | "signal">;
```

Referenced declarations: [`McpDiscoveryOptions`](authorization.md#symbol-mcpdiscoveryoptions).

## Symbol `Registration`

Kind: type.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L14).

```ts
type Registration = {
	readonly clientId: string;
	readonly secret?: string;
	/** Set when the registration specifies how to send a secret. Public clients omit both fields. */
	readonly authMethod?: "client_secret_basic" | "client_secret_post";
};
```

## Symbol `beginMcpSignIn`

Kind: function.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L142).

```ts
export declare function beginMcpSignIn(settings: McpAuthorization, options: McpSignInOptions): Promise<McpSignIn>;
```

Referenced declarations: [`McpAuthorization`](authorization.md#symbol-mcpauthorization), [`McpSignIn`](oauth.md#symbol-mcpsignin), [`McpSignInOptions`](oauth.md#symbol-mcpsigninoptions).

## Symbol `refreshMcpGrant`

Kind: function.

[Source declaration](../../../../packages/mcp/src/oauth.ts#L199).

```ts
export declare function refreshMcpGrant(previous: McpGrant, options?: Network): Promise<McpGrant>;
```

Referenced declarations: [`McpGrant`](oauth.md#symbol-mcpgrant), [`Network`](oauth.md#symbol-network).
