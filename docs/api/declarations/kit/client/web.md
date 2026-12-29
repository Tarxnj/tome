# packages/kit/src/client/web.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/web.ts`](../../../../../packages/kit/src/client/web.ts).

## Symbol `ColorScheme`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L53).

```ts
export type ColorScheme = "light" | "dark";
```

## Symbol `Preference`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L54).

```ts
type Preference = ColorScheme | "system";
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme).

## Symbol `WebApplication`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L87).

```ts
export interface WebApplication<S extends TSchema> extends ObjectSocketOptions {
	schema: S;
	element?: {
		textContent: string | null;
	} | null;
	languages: readonly [string, ...string[]];
	scheme?: Preference;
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
| `schema` | [Source](../../../../../packages/kit/src/client/web.ts#L88) |
| `element` | [Source](../../../../../packages/kit/src/client/web.ts#L89) |
| `languages` | [Source](../../../../../packages/kit/src/client/web.ts#L90) |
| `scheme` | [Source](../../../../../packages/kit/src/client/web.ts#L91) |
| `build` | [Source](../../../../../packages/kit/src/client/web.ts#L92) |
| `account` | [Source](../../../../../packages/kit/src/client/web.ts#L93) |
| `open` | [Source](../../../../../packages/kit/src/client/web.ts#L95) |
| `mount` | [Source](../../../../../packages/kit/src/client/web.ts#L99) |
| `onAccountChange` | [Source](../../../../../packages/kit/src/client/web.ts#L100) |

Referenced declarations: [`ObjectSocketOptions`](../objects/socket.md#symbol-objectsocketoptions), [`Preference`](web.md#symbol-preference), [`WebHandshake`](web.md#symbol-webhandshake), [`WebSession`](web.md#symbol-websession).

## Symbol `WebConnection`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L74).

```ts
export type WebConnection = "connecting" | "online" | "offline" | "reconnecting" | "closed";
```

## Symbol `WebHandshake`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L103).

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
| `account` | [Source](../../../../../packages/kit/src/client/web.ts#L104) |
| `build` | [Source](../../../../../packages/kit/src/client/web.ts#L105) |
| `socket` | [Source](../../../../../packages/kit/src/client/web.ts#L106) |

## Symbol `WebSession`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L75).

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
| `page` | [Source](../../../../../packages/kit/src/client/web.ts#L76) |
| `objects` | [Source](../../../../../packages/kit/src/client/web.ts#L77) |
| `connection` | [Source](../../../../../packages/kit/src/client/web.ts#L78) |
| `language` | [Source](../../../../../packages/kit/src/client/web.ts#L79) |
| `scheme` | [Source](../../../../../packages/kit/src/client/web.ts#L80) |
| `update` | [Source](../../../../../packages/kit/src/client/web.ts#L81) |
| `signal` | [Source](../../../../../packages/kit/src/client/web.ts#L82) |
| `applyUpdate` | [Source](../../../../../packages/kit/src/client/web.ts#L84) |

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme), [`ObjectClient`](../objects/reconnect.md#symbol-objectclient), [`ReadableState`](../state/derived.md#symbol-readablestate), [`WebConnection`](web.md#symbol-webconnection).

## Symbol `preferredColorScheme`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L56).

```ts
export declare function preferredColorScheme(mode: Preference): ColorScheme;
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme), [`Preference`](web.md#symbol-preference).

## Symbol `preferredLanguage`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L47).

```ts
export declare function preferredLanguage<const T extends string>(supported: readonly [T, ...T[]], requested?: readonly string[]): T;
```

## Symbol `readPageData`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L14).

```ts
export declare function readPageData<S extends TSchema>(schema: S, element?: {
	textContent: string | null;
} | null): Static<S>;
```

## Symbol `startWebApplication`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L110).

```ts
export declare function startWebApplication<S extends TSchema>(app: WebApplication<S>): WebSession<Static<S>> & {
	close(): void;
};
```

Referenced declarations: [`WebApplication`](web.md#symbol-webapplication), [`WebSession`](web.md#symbol-websession).

## Symbol `watchColorScheme`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L62).

```ts
export declare function watchColorScheme(mode: Preference, apply: (scheme: ColorScheme) => void): () => void;
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme), [`Preference`](web.md#symbol-preference).

## Symbol `webObjects`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/web.ts#L23).

```ts
export declare function webObjects(open: Parameters<typeof connectSocket>[0], input?: ObjectSocketOptions): ObjectClient;
```

Referenced declarations: [`ObjectClient`](../objects/reconnect.md#symbol-objectclient), [`ObjectSocketOptions`](../objects/socket.md#symbol-objectsocketoptions), [`connectSocket`](index.md#symbol-connectsocket).
