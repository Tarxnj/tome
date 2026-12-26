# packages/spine/src/client/messages.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/messages.ts`](../../../../../packages/spine/src/client/messages.ts).

## Symbol `LocalMessage`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L2).

```ts
export type LocalMessage = string | ({
	readonly other: string;
} & Partial<Record<Intl.LDMLPluralRule, string>>);
```

## Symbol `MessageBook`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L13).

```ts
export type MessageBook = Readonly<Record<string, LocalMessage>>;
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage).

## Symbol `Names`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L3).

```ts
type Names<S> = S extends string ? S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never : never;
```

## Symbol `ParametersFor`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L8).

```ts
type ParametersFor<T extends LocalMessage> = T extends string ? [Names<T>] extends [never] ? [] : [values: Readonly<Record<Names<T>, string | number>>] : [values: {
	readonly count: number;
} & Readonly<Record<Exclude<Names<T[keyof T]>, "count">, string | number>>];
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage), [`Names`](messages.md#symbol-names).

## Symbol `TranslationCatalog`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L14).

```ts
export interface TranslationCatalog<M extends MessageBook> {
	readonly language: string;
	readonly messages: M;
	readonly translations?: Readonly<Record<string, Partial<Record<keyof M, LocalMessage>>>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `language` | [Source](../../../../../packages/spine/src/client/messages.ts#L15) |
| `messages` | [Source](../../../../../packages/spine/src/client/messages.ts#L16) |
| `translations` | [Source](../../../../../packages/spine/src/client/messages.ts#L17) |

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage), [`MessageBook`](messages.md#symbol-messagebook).

## Symbol `Translator`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L19).

```ts
export interface Translator<M extends MessageBook> {
	readonly locale: string;
	text<K extends keyof M & string>(key: K, ...args: ParametersFor<M[K]>): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `locale` | [Source](../../../../../packages/spine/src/client/messages.ts#L20) |
| `text` | [Source](../../../../../packages/spine/src/client/messages.ts#L21) |

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`ParametersFor`](messages.md#symbol-parametersfor).

## Symbol `createLabels`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L47).

```ts
export declare function createLabels<K extends string>(locale: string, translations?: Readonly<Partial<Record<K, string>>>): <const L extends K>(key: L, ...args: ParametersFor<L>) => string;
```

Referenced declarations: [`ParametersFor`](messages.md#symbol-parametersfor).

## Symbol `createTranslator`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/messages.ts#L76).

```ts
export declare function createTranslator<const M extends MessageBook>(catalog: TranslationCatalog<M>, preferred?: string | readonly string[]): Translator<M>;
```

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationCatalog`](messages.md#symbol-translationcatalog), [`Translator`](messages.md#symbol-translator).
