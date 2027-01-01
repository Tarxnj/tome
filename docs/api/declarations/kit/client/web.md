# packages/kit/src/client/web.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/web.ts`](../../../../../packages/kit/src/client/web.ts).

## Symbol `WebApplication`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L67).

```ts
export interface WebApplication<S extends TSchema> extends ObjectSocketOptions, LocaleOptions {
	schema: S;
	element?: {
		textContent: string | null;
	} | null;
	languages: readonly [string, ...string[]];
	scheme?: ColorPreference;
	build: string;
	account(page: Static<S>): string;
	/** Identify the signed-in account and the serving bundle on every attempt. */
	open(request: {
		refresh: boolean;
		signal: AbortSignal;
	}): WebHandshake | undefined | Promise<WebHandshake | undefined>;
	mount(session: WebSession<Static<S>>): () => void;
	onAccountChange?(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `schema` | [Source](../../../../../packages/kit/src/client/web.ts#L68) |
| `element` | [Source](../../../../../packages/kit/src/client/web.ts#L69) |
| `languages` | [Source](../../../../../packages/kit/src/client/web.ts#L70) |
| `scheme` | [Source](../../../../../packages/kit/src/client/web.ts#L71) |
| `build` | [Source](../../../../../packages/kit/src/client/web.ts#L72) |
| `account` | [Source](../../../../../packages/kit/src/client/web.ts#L73) |
| `open` | [Source](../../../../../packages/kit/src/client/web.ts#L75) |
| `mount` | [Source](../../../../../packages/kit/src/client/web.ts#L79) |
| `onAccountChange` | [Source](../../../../../packages/kit/src/client/web.ts#L80) |

Referenced declarations: [`ColorPreference`](preferences.md#symbol-colorpreference), [`LocaleOptions`](languages.md#symbol-localeoptions), [`ObjectSocketOptions`](../objects/socket.md#symbol-objectsocketoptions), [`WebHandshake`](web.md#symbol-webhandshake), [`WebSession`](web.md#symbol-websession).

## Symbol `WebConnection`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L54).

```ts
export type WebConnection = "connecting" | "online" | "offline" | "reconnecting" | "closed";
```

## Symbol `WebHandshake`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L83).

```ts
export interface WebHandshake {
	readonly account: string;
	readonly build: string;
	readonly socket: WebSocket;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `account` | [Source](../../../../../packages/kit/src/client/web.ts#L84) |
| `build` | [Source](../../../../../packages/kit/src/client/web.ts#L85) |
| `socket` | [Source](../../../../../packages/kit/src/client/web.ts#L86) |

## Symbol `WebSession`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L55).

```ts
export interface WebSession<T> {
	readonly page: T;
	readonly objects: ObjectClient;
	readonly connection: ReadableState<WebConnection>;
	readonly language: ReadableState<string>;
	readonly scheme: ReadableState<ColorScheme>;
	readonly update: ReadableState<string | null>;
	readonly signal: AbortSignal;
	/** Call only after the user has saved outstanding edits. */
	applyUpdate(): boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `page` | [Source](../../../../../packages/kit/src/client/web.ts#L56) |
| `objects` | [Source](../../../../../packages/kit/src/client/web.ts#L57) |
| `connection` | [Source](../../../../../packages/kit/src/client/web.ts#L58) |
| `language` | [Source](../../../../../packages/kit/src/client/web.ts#L59) |
| `scheme` | [Source](../../../../../packages/kit/src/client/web.ts#L60) |
| `update` | [Source](../../../../../packages/kit/src/client/web.ts#L61) |
| `signal` | [Source](../../../../../packages/kit/src/client/web.ts#L62) |
| `applyUpdate` | [Source](../../../../../packages/kit/src/client/web.ts#L64) |

Referenced declarations: [`ColorScheme`](preferences.md#symbol-colorscheme), [`ObjectClient`](../objects/reconnect.md#symbol-objectclient), [`ReadableState`](../state/derived.md#symbol-readablestate), [`WebConnection`](web.md#symbol-webconnection).

## Symbol `readPageData`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L22).

```ts
export declare function readPageData<S extends TSchema>(schema: S, element?: {
	textContent: string | null;
} | null): Static<S>;
```

## Symbol `startWebApplication`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L90).

```ts
export declare function startWebApplication<S extends TSchema>(app: WebApplication<S>): WebSession<Static<S>> & {
	close(): void;
};
```

Referenced declarations: [`WebApplication`](web.md#symbol-webapplication), [`WebSession`](web.md#symbol-websession).

## Symbol `webObjects`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L31).

```ts
export declare function webObjects(open: Parameters<typeof connectSocket>[0], input?: ObjectSocketOptions): ObjectClient;
```

Referenced declarations: [`ObjectClient`](../objects/reconnect.md#symbol-objectclient), [`ObjectSocketOptions`](../objects/socket.md#symbol-objectsocketoptions), [`connectSocket`](index.md#symbol-connectsocket).
