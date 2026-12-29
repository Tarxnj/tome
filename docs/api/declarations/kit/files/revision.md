# packages/kit/src/files/revision.ts

[API index](../../../README.md)

Source: [`packages/kit/src/files/revision.ts`](../../../../../packages/kit/src/files/revision.ts).

## Symbol `fileRevision`

Kind: function.

[Source declaration](../../../../../packages/kit/src/files/revision.ts#L3).

```ts
export declare function fileRevision(file: {
	ino: bigint;
	size: bigint;
	mtimeNs: bigint;
	ctimeNs: bigint;
}): string;
```
