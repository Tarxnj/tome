# packages/kit/src/client/preferences.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/preferences.ts`](../../../../../packages/kit/src/client/preferences.ts).

## Symbol `ColorPreference`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/preferences.ts#L11).

```ts
export type ColorPreference = ColorScheme | "system";
```

Referenced declarations: [`ColorScheme`](preferences.md#symbol-colorscheme).

## Symbol `ColorScheme`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/preferences.ts#L10).

```ts
export type ColorScheme = "light" | "dark";
```

## Symbol `preferredColorScheme`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/preferences.ts#L13).

```ts
export declare function preferredColorScheme(mode: ColorPreference): ColorScheme;
```

Referenced declarations: [`ColorPreference`](preferences.md#symbol-colorpreference), [`ColorScheme`](preferences.md#symbol-colorscheme).

## Symbol `preferredLanguage`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/preferences.ts#L3).

```ts
export declare function preferredLanguage<const T extends string>(supported: readonly [T, ...T[]], requested?: readonly string[], options?: LocaleOptions): T;
```

Referenced declarations: [`LocaleOptions`](languages.md#symbol-localeoptions).

## Symbol `watchColorScheme`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/preferences.ts#L19).

```ts
export declare function watchColorScheme(mode: ColorPreference, apply: (scheme: ColorScheme) => void): () => void;
```

Referenced declarations: [`ColorPreference`](preferences.md#symbol-colorpreference), [`ColorScheme`](preferences.md#symbol-colorscheme).
