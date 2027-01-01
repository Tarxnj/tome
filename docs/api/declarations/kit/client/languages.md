# packages/kit/src/client/languages.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/languages.ts`](../../../../../packages/kit/src/client/languages.ts).

## Symbol `LocaleMatch`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/languages.ts#L34).

```ts
export interface LocaleMatch<T extends string = string> {
	/** The supported catalog selected for messages. */
	readonly language: T;
	/** A compatible device locale for dates and numbers. */
	readonly locale: string;
	readonly direction: TextDirection;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `language` | [Source](../../../../../packages/kit/src/client/languages.ts#L36) |
| `locale` | [Source](../../../../../packages/kit/src/client/languages.ts#L38) |
| `direction` | [Source](../../../../../packages/kit/src/client/languages.ts#L39) |

Referenced declarations: [`TextDirection`](languages.md#symbol-textdirection).

## Symbol `LocaleOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/languages.ts#L42).

```ts
export interface LocaleOptions {
	/** When no script matches, try an unqualified language catalog before the next preference. */
	readonly allowBaseLanguage?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `allowBaseLanguage` | [Source](../../../../../packages/kit/src/client/languages.ts#L44) |

## Symbol `TextDirection`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/languages.ts#L1).

```ts
export type TextDirection = "ltr" | "rtl";
```

## Symbol `matchLocale`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/languages.ts#L48).

```ts
export declare function matchLocale<const T extends string>(supported: readonly [T, ...T[]], requested: readonly string[], options?: LocaleOptions): LocaleMatch<T>;
```

Referenced declarations: [`LocaleMatch`](languages.md#symbol-localematch), [`LocaleOptions`](languages.md#symbol-localeoptions).

## Symbol `textDirection`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/languages.ts#L6).

```ts
export declare function textDirection(locale: string): TextDirection;
```

Referenced declarations: [`TextDirection`](languages.md#symbol-textdirection).
