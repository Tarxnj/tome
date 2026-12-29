# packages/kit/src/sqlite/operation-queue.ts

[API index](../../../README.md)

Source: [`packages/kit/src/sqlite/operation-queue.ts`](../../../../../packages/kit/src/sqlite/operation-queue.ts).

## Symbol `OperationQueue`

Kind: class.

[Source declaration](../../../../../packages/kit/src/sqlite/operation-queue.ts#L1).

```ts
export declare class OperationQueue {
	run<T>(operation: () => T | Promise<T>): Promise<T>;
	hold<T>(operation: () => Promise<T>): Promise<T>;
	runAsync<T>(operation: () => Promise<T>): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `run` | [Source](../../../../../packages/kit/src/sqlite/operation-queue.ts#L5) |
| `hold` | [Source](../../../../../packages/kit/src/sqlite/operation-queue.ts#L26) |
| `runAsync` | [Source](../../../../../packages/kit/src/sqlite/operation-queue.ts#L30) |
