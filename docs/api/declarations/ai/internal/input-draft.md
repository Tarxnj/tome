# packages/ai/src/internal/input-draft.ts

[API index](../../../README.md)

Source: [`packages/ai/src/internal/input-draft.ts`](../../../../../packages/ai/src/internal/input-draft.ts).

## Symbol `InputValidationOptions`

Kind: type.

[Source declaration](../../../../../packages/ai/src/internal/input-draft.ts#L15).

```ts
export type InputValidationOptions = {
	draft?: SchemaDraft;
	coerce?: boolean;
	/** Resolve external references from these local schemas, keyed by absolute URI. */
	documents?: Readonly<Record<string, object | boolean>>;
	/** Enforce recognized string formats. A local dialect can require them too. */
	assertFormats?: boolean;
	/** Also evaluate the older dependencies keyword in newer drafts. */
	legacyDependencies?: boolean;
};
```

Referenced declarations: [`SchemaDraft`](input-draft.md#symbol-schemadraft).

## Symbol `SchemaDraft`

Kind: type.

[Source declaration](../../../../../packages/ai/src/internal/input-draft.ts#L14).

```ts
export type SchemaDraft = keyof typeof dialects;
```

Referenced declarations: [`dialects`](input-draft.md#symbol-dialects).

## Symbol `dialects`

Kind: value.

[Source declaration](../../../../../packages/ai/src/internal/input-draft.ts#L9).

```ts
declare const dialects: {
	readonly "7": "http://json-schema.org/draft-07/schema#";
	readonly "2019-09": "https://json-schema.org/draft/2019-09/schema";
	readonly "2020-12": "https://json-schema.org/draft/2020-12/schema";
};
```
