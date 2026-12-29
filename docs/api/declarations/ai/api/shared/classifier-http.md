# packages/ai/src/api/shared/classifier-http.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/classifier-http.ts`](../../../../../../packages/ai/src/api/shared/classifier-http.ts).

## Symbol `ClassifierHttpError`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L5).

```ts
export interface ClassifierHttpError extends Error {
	status: number | undefined;
	headers: Headers | undefined;
	body: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L6) |
| `headers` | [Source](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L7) |
| `body` | [Source](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L8) |

## Symbol `parseClassifierUsage`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L35).

```ts
export declare function parseClassifierUsage(value: unknown, model: ClassifierModel<ClassifierApi>): Usage | undefined;
```

Referenced declarations: [`ClassifierApi`](../../model-types.md#symbol-classifierapi), [`ClassifierModel`](../../model-types.md#symbol-classifiermodel), [`Usage`](../../message-types.md#symbol-usage).

## Symbol `postClassifierRequest`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L15).

```ts
export declare function postClassifierRequest(label: string, url: URL, model: ClassifierModel<ClassifierApi>, body: unknown, options: ClassifierOptions | undefined, noRetryStatuses?: readonly number[]): Promise<unknown>;
```

Referenced declarations: [`ClassifierApi`](../../model-types.md#symbol-classifierapi), [`ClassifierModel`](../../model-types.md#symbol-classifiermodel), [`ClassifierOptions`](../../provider-options.md#symbol-classifieroptions).

## Symbol `requiredNumber`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/classifier-http.ts#L11).

```ts
export declare function requiredNumber(label: string, value: unknown, field: string): number;
```
