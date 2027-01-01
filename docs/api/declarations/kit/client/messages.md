# packages/kit/src/client/messages.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/messages.ts`](../../../../../packages/kit/src/client/messages.ts).

## Symbol `ArgumentsFor`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L9).

```ts
type ArgumentsFor<T extends MessagePattern> = string extends T ? [values?: Readonly<Record<string, string | number>>] : T extends string ? [Names<T>] extends [never] ? [] : [values: Readonly<Record<Names<T>, string | number>>] : [values: {
	readonly count: number;
} & Readonly<Record<Exclude<Names<T[keyof T]>, "count">, string | number>>];
```

Referenced declarations: [`MessagePattern`](messages.md#symbol-messagepattern), [`Names`](messages.md#symbol-names).

## Symbol `FormattedMessage`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L22).

```ts
export type FormattedMessage<P extends MessagePattern = MessagePattern> = {
	readonly pattern: P;
	(values: MessageValues, format: MessageFormat, key: string): string;
};
```

Referenced declarations: [`MessageFormat`](messages.md#symbol-messageformat), [`MessagePattern`](messages.md#symbol-messagepattern), [`MessageValues`](messages.md#symbol-messagevalues).

## Symbol `LocalMessage`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L26).

```ts
export type LocalMessage = MessagePattern | FormattedMessage;
```

Referenced declarations: [`FormattedMessage`](messages.md#symbol-formattedmessage), [`MessagePattern`](messages.md#symbol-messagepattern).

## Symbol `MessageArguments`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L27).

```ts
export type MessageArguments<T extends LocalMessage> = string extends T ? [values?: MessageValues] : T extends FormattedMessage<infer P> ? ArgumentsFor<P> : T extends MessagePattern ? ArgumentsFor<T> : never;
```

Referenced declarations: [`ArgumentsFor`](messages.md#symbol-argumentsfor), [`FormattedMessage`](messages.md#symbol-formattedmessage), [`LocalMessage`](messages.md#symbol-localmessage), [`MessagePattern`](messages.md#symbol-messagepattern), [`MessageValues`](messages.md#symbol-messagevalues).

## Symbol `MessageBook`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L34).

```ts
export type MessageBook = Readonly<Record<string, LocalMessage>>;
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage).

## Symbol `MessageFormat`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L16).

```ts
export type MessageFormat = {
	readonly locale: string;
	readonly number: Intl.NumberFormat;
	readonly plural: Intl.PluralRules;
};
```

## Symbol `MessagePattern`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L3).

```ts
export type MessagePattern = string | ({
	readonly other: string;
} & Partial<Record<Intl.LDMLPluralRule, string>>);
```

## Symbol `MessageValues`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L21).

```ts
type MessageValues = Readonly<Record<string, string | number>>;
```

## Symbol `Names`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L4).

```ts
type Names<S> = S extends string ? S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never : never;
```

## Symbol `TranslationCatalog`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L35).

```ts
export interface TranslationCatalog<M extends MessageBook> extends LocaleOptions {
	readonly language: string;
	readonly messages: M;
	readonly translations?: Readonly<Record<string, Partial<Record<keyof M, LocalMessage>>>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `language` | [Source](../../../../../packages/kit/src/client/messages.ts#L36) |
| `messages` | [Source](../../../../../packages/kit/src/client/messages.ts#L37) |
| `translations` | [Source](../../../../../packages/kit/src/client/messages.ts#L38) |

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage), [`LocaleOptions`](languages.md#symbol-localeoptions), [`MessageBook`](messages.md#symbol-messagebook).

## Symbol `TranslationFinding`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L202).

```ts
export type TranslationFinding = {
	readonly key: string;
	readonly issue: "missing" | "obsolete" | "stale" | "placeholders";
};
```

## Symbol `Translator`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L40).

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
| `locale` | [Source](../../../../../packages/kit/src/client/messages.ts#L41) |
| `formatLocale` | [Source](../../../../../packages/kit/src/client/messages.ts#L42) |
| `direction` | [Source](../../../../../packages/kit/src/client/messages.ts#L43) |
| `text` | [Source](../../../../../packages/kit/src/client/messages.ts#L44) |

Referenced declarations: [`MessageArguments`](messages.md#symbol-messagearguments), [`MessageBook`](messages.md#symbol-messagebook), [`TextDirection`](languages.md#symbol-textdirection).

## Symbol `createLabels`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L104).

```ts
export declare function createLabels<K extends string>(locale: string, translations?: Readonly<Partial<Record<K, string>>>): <const L extends K>(key: L, ...args: MessageArguments<L>) => string;
```

Referenced declarations: [`MessageArguments`](messages.md#symbol-messagearguments).

## Symbol `createTranslator`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L118).

```ts
export declare function createTranslator<const M extends MessageBook>(catalog: TranslationCatalog<M>, preferred?: string | readonly string[]): Translator<M>;
```

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationCatalog`](messages.md#symbol-translationcatalog), [`Translator`](messages.md#symbol-translator).

## Symbol `formatMessage`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L62).

```ts
export declare function formatMessage<const P extends MessagePattern>(pattern: P, format: (values: NonNullable<ArgumentsFor<P>[0]>, context: MessageFormat) => string): FormattedMessage<P>;
```

Referenced declarations: [`ArgumentsFor`](messages.md#symbol-argumentsfor), [`FormattedMessage`](messages.md#symbol-formattedmessage), [`MessageFormat`](messages.md#symbol-messageformat), [`MessagePattern`](messages.md#symbol-messagepattern).

## Symbol `inspectTranslations`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L222).

```ts
export declare function inspectTranslations(source: MessageBook, translated: MessageBook, reviewed?: {
	readonly source: MessageBook;
	readonly translated: MessageBook;
}): TranslationFinding[];
```

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationFinding`](messages.md#symbol-translationfinding).

## Symbol `messageSignature`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/messages.ts#L57).

```ts
export declare function messageSignature(message: LocalMessage): string;
```

Referenced declarations: [`LocalMessage`](messages.md#symbol-localmessage).
