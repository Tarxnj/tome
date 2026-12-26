# packages/ai/src/utils/retry.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/retry.ts`](../../../../../packages/ai/src/utils/retry.ts).

## Symbol `DEFAULT_MAX_AGENT_RETRY_DELAY_MS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L88).

```ts
declare const DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 60000;
```

## Symbol `RetryCallbacks`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L106).

```ts
export interface RetryCallbacks {
	onRetryScheduled?: (attempt: number, maxAttempts: number, delayMs: number, errorMessage: string) => void | Promise<void>;
	onRetryAttemptStart?: () => void | Promise<void>;
	onRetryFinished?: (success: boolean, attempt: number, finalError?: string) => void | Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onRetryScheduled` | [Source](../../../../../packages/ai/src/utils/retry.ts#L107) |
| `onRetryAttemptStart` | [Source](../../../../../packages/ai/src/utils/retry.ts#L113) |
| `onRetryFinished` | [Source](../../../../../packages/ai/src/utils/retry.ts#L114) |

## Symbol `RetryPolicy`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L82).

```ts
export interface RetryPolicy {
	enabled: boolean;
	maxRetries: number;
	baseDelayMs: number;
	maxAgentDelayMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `enabled` | [Source](../../../../../packages/ai/src/utils/retry.ts#L83) |
| `maxRetries` | [Source](../../../../../packages/ai/src/utils/retry.ts#L84) |
| `baseDelayMs` | [Source](../../../../../packages/ai/src/utils/retry.ts#L85) |
| `maxAgentDelayMs` | [Source](../../../../../packages/ai/src/utils/retry.ts#L86) |

## Symbol `isRetryableAssistantError`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L116).

```ts
export declare function isRetryableAssistantError(message: AssistantMessage): boolean;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).

## Symbol `retryAssistantCall`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L126).

```ts
export declare function retryAssistantCall(produce: () => Promise<AssistantMessage>, policy: RetryPolicy | undefined, signal: AbortSignal | undefined, callbacks?: RetryCallbacks): Promise<AssistantMessage>;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`RetryCallbacks`](retry.md#symbol-retrycallbacks), [`RetryPolicy`](retry.md#symbol-retrypolicy).

## Symbol `retryDelayMs`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L95).

```ts
export declare function retryDelayMs(policy: Pick<RetryPolicy, "baseDelayMs" | "maxAgentDelayMs">, attempt: number): number;
```

Referenced declarations: [`RetryPolicy`](retry.md#symbol-retrypolicy).

## Symbol `retryLimit`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L90).

```ts
export declare function retryLimit(maxRetries: number): number;
```
