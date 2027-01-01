# packages/kit/src/host/dependency-order.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/dependency-order.ts`](../../../../../packages/kit/src/host/dependency-order.ts).

## Symbol `dependencyOrder`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/dependency-order.ts#L2).

```ts
export declare function dependencyOrder<T extends object>(items: ReadonlyMap<string, T>, requires: (item: T) => readonly string[] | undefined, kind: string): T[];
```
