# packages/spine/src/client/web.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/web.ts`](../../../../../packages/spine/src/client/web.ts).

## Symbol `ColorScheme`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L49).

```ts
export type ColorScheme = "light" | "dark";
```

## Symbol `Preference`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L50).

```ts
type Preference = ColorScheme | "system";
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme).

## Symbol `preferredColorScheme`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L52).

```ts
export declare function preferredColorScheme(mode: Preference): ColorScheme;
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme), [`Preference`](web.md#symbol-preference).

## Symbol `preferredLanguage`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L38).

```ts
export declare function preferredLanguage<const T extends string>(supported: readonly [T, ...T[]], requested?: readonly string[]): T;
```

## Symbol `readPageData`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L11).

```ts
export declare function readPageData<S extends TSchema>(schema: S, element?: {
	textContent: string | null;
} | null): Static<S>;
```

## Symbol `watchColorScheme`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L58).

```ts
export declare function watchColorScheme(mode: Preference, apply: (scheme: ColorScheme) => void): () => void;
```

Referenced declarations: [`ColorScheme`](web.md#symbol-colorscheme), [`Preference`](web.md#symbol-preference).

## Symbol `webObjects`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/web.ts#L20).

```ts
export declare function webObjects(open: Parameters<typeof connectSocket>[0], options?: {
	heartbeat?: boolean;
}): ObjectClient;
```

Referenced declarations: [`ObjectClient`](../objects/reconnect.md#symbol-objectclient), [`connectSocket`](index.md#symbol-connectsocket).
