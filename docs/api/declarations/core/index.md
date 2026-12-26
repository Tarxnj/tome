# packages/core/src/index.ts

[API index](../../README.md)

Source: [`packages/core/src/index.ts`](../../../../packages/core/src/index.ts).

## Symbol `watchActivityDeadlines`

Kind: function.

[Source declaration](../../../../packages/core/src/index.ts#L6).

```ts
export declare function watchActivityDeadlines(controller: AbortController, stepKey: string, timeoutMs: number, heartbeatMs?: number, waiter?: AbortController): {
	heartbeat: () => void;
	close(): void;
};
```
