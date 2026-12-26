# packages/ai/src/utils/error-body.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/error-body.ts`](../../../../../packages/ai/src/utils/error-body.ts).

## Symbol `MAX_PROVIDER_ERROR_BODY_CHARS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L4).

```ts
declare const MAX_PROVIDER_ERROR_BODY_CHARS = 4000;
```

## Symbol `NormalizedProviderError`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L5).

```ts
export interface NormalizedProviderError {
	status?: number;
	body?: string | undefined;
	message: string;
	messageCarriesBody: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../../packages/ai/src/utils/error-body.ts#L6) |
| `body` | [Source](../../../../../packages/ai/src/utils/error-body.ts#L7) |
| `message` | [Source](../../../../../packages/ai/src/utils/error-body.ts#L8) |
| `messageCarriesBody` | [Source](../../../../../packages/ai/src/utils/error-body.ts#L9) |

## Symbol `formatProviderError`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L85).

```ts
export declare function formatProviderError(error: NormalizedProviderError, prefix?: string): string;
```

Referenced declarations: [`NormalizedProviderError`](error-body.md#symbol-normalizedprovidererror).

## Symbol `normalizeProviderError`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L46).

```ts
export declare function normalizeProviderError(error: unknown): NormalizedProviderError;
```

Referenced declarations: [`NormalizedProviderError`](error-body.md#symbol-normalizedprovidererror).

## Symbol `safeJsonStringify`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L19).

```ts
export declare function safeJsonStringify(value: unknown): string;
```

## Symbol `truncateErrorText`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L26).

```ts
export declare function truncateErrorText(text: string, maxChars: number): string;
```

## Symbol `withCauseDetail`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/error-body.ts#L31).

```ts
export declare function withCauseDetail(error: Error): string;
```
