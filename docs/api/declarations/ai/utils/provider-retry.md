# packages/ai/src/utils/provider-retry.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/provider-retry.ts`](../../../../../packages/ai/src/utils/provider-retry.ts).

## Symbol `ProviderRetryOptions`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/provider-retry.ts#L6).

```ts
interface ProviderRetryOptions {
	maxRetries?: number | undefined;
	maxRetryDelayMs?: number | undefined;
	signal?: AbortSignal | undefined;
	noRetryStatuses?: readonly number[];
	onErrorResponse?: ((response: ProviderResponse) => void | Promise<void>) | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxRetries` | [Source](../../../../../packages/ai/src/utils/provider-retry.ts#L7) |
| `maxRetryDelayMs` | [Source](../../../../../packages/ai/src/utils/provider-retry.ts#L8) |
| `signal` | [Source](../../../../../packages/ai/src/utils/provider-retry.ts#L9) |
| `noRetryStatuses` | [Source](../../../../../packages/ai/src/utils/provider-retry.ts#L10) |
| `onErrorResponse` | [Source](../../../../../packages/ai/src/utils/provider-retry.ts#L11) |

Referenced declarations: [`ProviderResponse`](../provider-options.md#symbol-providerresponse).

## Symbol `retryProviderRequest`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/provider-retry.ts#L67).

```ts
export declare function retryProviderRequest<T>(request: () => Promise<T>, options?: ProviderRetryOptions): Promise<T>;
```

Referenced declarations: [`ProviderRetryOptions`](provider-retry.md#symbol-providerretryoptions).
