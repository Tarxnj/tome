# packages/kit/src/client/message-registry.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/message-registry.ts`](../../../../../packages/kit/src/client/message-registry.ts).

## Symbol `MessageDefinition`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L18).

```ts
export interface MessageDefinition<M extends MessageBook = MessageBook> {
	readonly namespace: string;
	readonly catalog: TranslationCatalog<M>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `namespace` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L19) |
| `catalog` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L20) |

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`TranslationCatalog`](messages.md#symbol-translationcatalog).

## Symbol `MessageReference`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L13).

```ts
export interface MessageReference {
	readonly namespace: string;
	readonly key: string;
	readonly values?: Readonly<Record<string, string | number>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `namespace` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L14) |
| `key` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L15) |
| `values` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L16) |

## Symbol `MessageRegistry`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L93).

```ts
export declare class MessageRegistry {
	snapshot: () => number;
	subscribe: (notify: () => void) => () => boolean;
	/** Register one source catalog. A namespace cannot replace another namespace's source messages. */
	register({ namespace, catalog }: MessageDefinition): () => void;
	/** Add translated keys after their source is registered. Dispose to restore the previous translations. */
	addTranslations({ namespace, language, messages, override }: TranslationContribution): () => void;
	translator(namespace: string, preferred: string | readonly string[]): Translator<MessageBook>;
	/** Return plain text only. Unknown references fail instead of displaying an unrelated label. */
	render(reference: MessageReference, preferred: string | readonly string[]): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `snapshot` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L98) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L99) |
| `register` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L107) |
| `addTranslations` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L143) |
| `translator` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L191) |
| `render` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L209) |

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook), [`MessageDefinition`](message-registry.md#symbol-messagedefinition), [`MessageReference`](message-registry.md#symbol-messagereference), [`TranslationContribution`](message-registry.md#symbol-translationcontribution), [`Translator`](messages.md#symbol-translator).

## Symbol `TranslationContribution`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L22).

```ts
export interface TranslationContribution {
	readonly namespace: string;
	readonly language: string;
	readonly messages: MessageBook;
	/** Replacing an existing translated key must be deliberate. */
	readonly override?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `namespace` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L23) |
| `language` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L24) |
| `messages` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L25) |
| `override` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L27) |

Referenced declarations: [`MessageBook`](messages.md#symbol-messagebook).

## Symbol `TranslationRegistrationError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L70).

```ts
export declare class TranslationRegistrationError extends Error {
	readonly namespace: string;
	constructor(namespace: string, message: string, options?: ErrorOptions);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `namespace` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L71) |
| `constructor` | [Source](../../../../../packages/kit/src/client/message-registry.ts#L72) |

## Symbol `defineMessages`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L37).

```ts
export declare function defineMessages<const M extends MessageBook>(namespace: string, catalog: TranslationCatalog<M>): {
	namespace: string;
	catalog: TranslationCatalog<M>;
	reference<K extends keyof M & string>(key: K, ...args: MessageArguments<M[K]>): MessageReference;
};
```

Referenced declarations: [`MessageArguments`](messages.md#symbol-messagearguments), [`MessageBook`](messages.md#symbol-messagebook), [`MessageReference`](message-registry.md#symbol-messagereference), [`TranslationCatalog`](messages.md#symbol-translationcatalog).

## Symbol `readMessageReference`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/message-registry.ts#L51).

```ts
export declare function readMessageReference(value: unknown): MessageReference;
```

Referenced declarations: [`MessageReference`](message-registry.md#symbol-messagereference).
