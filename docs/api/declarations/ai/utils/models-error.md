# packages/ai/src/utils/models-error.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/models-error.ts`](../../../../../packages/ai/src/utils/models-error.ts).

## Symbol `ModelsError`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/models-error.ts#L3).

```ts
export declare class ModelsError extends Error {
	readonly code: ModelsErrorCode;
	constructor(code: ModelsErrorCode, message: string, options?: {
		cause?: unknown;
	});
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../../packages/ai/src/utils/models-error.ts#L4) |
| `constructor` | [Source](../../../../../packages/ai/src/utils/models-error.ts#L5) |

Referenced declarations: [`ModelsErrorCode`](models-error.md#symbol-modelserrorcode).

## Symbol `ModelsErrorCode`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/models-error.ts#L2).

```ts
export type ModelsErrorCode = "model_source" | "model_validation" | "provider" | "stream" | "auth" | "oauth";
```
