# packages/kit/src/client/messages.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/messages.ts`](../../../../../packages/kit/src/client/messages.ts).

## Symbol `LocalMessage`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L3).

```ts
export type LocalMessage = string | ({
	readonly other: string;
} & Partial<Record<Intl.LDMLPluralRule, string>>);
```

## Symbol `MessageArguments`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L9).

```ts
export type MessageArguments<T extends LocalMessage> = string extends T ? [values?: Readonly<Record<string, string | number>>] : T extends string ? [Names<T>] extends [never] ? [] : [values: Readonly<Record<Names<T>, string | number>>] : [values: {
	readonly count: number;
} & Readonly<Record<Exclude<Names<T[keyof T]>, "count">, string | number>>];
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage), [`Names`](messages.md#symbol-names).

## Symbol `MessageBook`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L16).

```ts
export type MessageBook = Readonly<Record<string, LocalMessage>>;
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage).

## Symbol `Names`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L4).

```ts
type Names<S> = S extends string ? S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never : never;
```

## Symbol `TranslationCatalog`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L17).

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
| `language` | [Source](../../../../../packages/kit/src/client/messages.ts#L18) |
| `messages` | [Source](../../../../../packages/kit/src/client/messages.ts#L19) |
| `translations` | [Source](../../../../../packages/kit/src/client/messages.ts#L20) |

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage), [`MessageBook`](messages.md#symbol-messagebook).

## Symbol `TranslationFinding`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L148).

```ts
export type TranslationFinding = {
	readonly key: string;
	readonly issue: "missing" | "obsolete" | "stale" | "placeholders";
};
```

## Symbol `Translator`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L22).

```ts
export interface Translator<M extends MessageBook> {
	readonly locale: string;
	readonly formatLocale: string;
	readonly direction: TextDirection;
	text<K extends keyof M & string>(key: K, ...args: MessageArguments<M[K]>): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `locale` | [Source](../../../../../packages/kit/src/client/messages.ts#L23) |
| `formatLocale` | [Source](../../../../../packages/kit/src/client/messages.ts#L24) |
| `direction` | [Source](../../../../../packages/kit/src/client/messages.ts#L25) |
| `text` | [Source](../../../../../packages/kit/src/client/messages.ts#L26) |

Referenced declarations: [`MessageArguments`](messages.md#symbol-messagearguments), [`MessageBook`](messages.md#symbol-messagebook), [`TextDirection`](languages.md#symbol-textdirection).

## Symbol `createLabels`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L52).

```ts
export declare function createLabels<K extends string>(locale: string, translations?: Readonly<Partial<Record<K, string>>>): <const L extends K>(key: L, ...args: MessageArguments<L>) => string;
```

Referenced declarations: [`MessageArguments`](messages.md#symbol-messagearguments).

## Symbol `createTranslator`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L66).

```ts
export declare function createTranslator<const M extends MessageBook>(catalog: TranslationCatalog<M>, preferred?: string | readonly string[]): Translator<M>;
```

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationCatalog`](messages.md#symbol-translationcatalog), [`Translator`](messages.md#symbol-translator).

## Symbol `inspectTranslations`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L163).

```ts
export declare function inspectTranslations(source: MessageBook, translated: MessageBook, reviewed?: {
	readonly source: MessageBook;
	readonly translated: MessageBook;
}): TranslationFinding[];
```

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationFinding`](messages.md#symbol-translationfinding).

## Symbol `messageSignature`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L29).

```ts
export declare function messageSignature(message: LocalMessage): string;
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage).
