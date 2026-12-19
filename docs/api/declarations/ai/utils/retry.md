# packages/ai/src/utils/retry.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/retry.ts`](../../../../../packages/ai/src/utils/retry.ts).

## Symbol `DEFAULT_MAX_AGENT_RETRY_DELAY_MS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L85).

```ts
declare const DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 60000;
```

## Symbol `RetryCallbacks`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L97).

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
| `onRetryScheduled` | [Source](../../../../../packages/ai/src/utils/retry.ts#L98) |
| `onRetryAttemptStart` | [Source](../../../../../packages/ai/src/utils/retry.ts#L104) |
| `onRetryFinished` | [Source](../../../../../packages/ai/src/utils/retry.ts#L105) |

## Symbol `RetryPolicy`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L79).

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
| `enabled` | [Source](../../../../../packages/ai/src/utils/retry.ts#L80) |
| `maxRetries` | [Source](../../../../../packages/ai/src/utils/retry.ts#L81) |
| `baseDelayMs` | [Source](../../../../../packages/ai/src/utils/retry.ts#L82) |
| `maxAgentDelayMs` | [Source](../../../../../packages/ai/src/utils/retry.ts#L83) |

## Symbol `isRetryableAssistantError`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L107).

```ts
export declare function isRetryableAssistantError(message: AssistantMessage): boolean;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).

## Symbol `retryAssistantCall`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L137).

```ts
export declare function retryAssistantCall(produce: () => Promise<AssistantMessage>, policy: RetryPolicy | undefined, signal: AbortSignal | undefined, callbacks?: RetryCallbacks): Promise<AssistantMessage>;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`RetryCallbacks`](retry.md#symbol-retrycallbacks), [`RetryPolicy`](retry.md#symbol-retrypolicy).

## Symbol `retryDelayMs`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/retry.ts#L86).

```ts
export declare function retryDelayMs(policy: Pick<RetryPolicy, "baseDelayMs" | "maxAgentDelayMs">, attempt: number): number;
```

Referenced declarations: [`RetryPolicy`](retry.md#symbol-retrypolicy).
