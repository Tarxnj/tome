# packages/kit/src/client/terminal-catalog.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-catalog.ts`](../../../../../packages/kit/src/client/terminal-catalog.ts).

## Symbol `PublishedTerminal`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L12).

```ts
export interface PublishedTerminal {
	readonly name: string;
	readonly source: string;
	readonly actions?: readonly string[];
	readonly submit?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L13) |
| `source` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L14) |
| `actions` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L15) |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L16) |

## Symbol `RemoteTerminal`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L21).

```ts
export interface RemoteTerminal {
	readonly name: string;
	readonly digest: string;
	readonly actions: readonly string[];
	readonly submit: boolean;
	launch(grants: TerminalGrants, options?: TerminalOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L22) |
| `digest` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L23) |
| `actions` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L24) |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L25) |
| `launch` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L26) |

Referenced declarations: [`TerminalGrants`](terminal-catalog.md#symbol-terminalgrants), [`TerminalOptions`](terminal-runner.md#symbol-terminaloptions).

## Symbol `TerminalDiscovery`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L93).

```ts
export interface TerminalDiscovery {
	/** Full catalog URL, including the terminal route. Only HTTPS or local loopback HTTP is allowed. */
	readonly url: string;
	readonly headers?: HeadersInit;
	readonly signal?: AbortSignal;
	readonly send?: (request: Request) => Promise<Response>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `url` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L95) |
| `headers` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L96) |
| `signal` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L97) |
| `send` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L98) |

## Symbol `TerminalGrants`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L18).

```ts
export interface TerminalGrants extends Pick<TerminalExtension, "Sandbox" | "read" | "actions" | "subscribe"> {
	readonly submit?: TerminalExtension["submit"];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-catalog.ts#L19) |

Referenced declarations: [`TerminalExtension`](terminal-extension.md#symbol-terminalextension).

## Symbol `discoverTerminals`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L102).

```ts
export declare function discoverTerminals({ url, headers, signal, send, }: TerminalDiscovery): Promise<readonly RemoteTerminal[]>;
```

Referenced declarations: [`RemoteTerminal`](terminal-catalog.md#symbol-remoteterminal), [`TerminalDiscovery`](terminal-catalog.md#symbol-terminaldiscovery).

## Symbol `terminalCatalog`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-catalog.ts#L54).

```ts
export declare function terminalCatalog<P>(extensions: readonly PublishedTerminal[], allow: (principal: P, name: string) => boolean): PluginHttpRoutes<P>;
```

Referenced declarations: [`PluginHttpRoutes`](../http/plugins.md#symbol-pluginhttproutes), [`PublishedTerminal`](terminal-catalog.md#symbol-publishedterminal).
