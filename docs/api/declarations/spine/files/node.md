# packages/spine/src/files/node.ts

[API index](../../../README.md)

Source: [`packages/spine/src/files/node.ts`](../../../../../packages/spine/src/files/node.ts).

## Symbol `fileRevision`

Kind: function.

[Source declaration](../../../../../packages/spine/src/files/node.ts#L7).

```ts
export declare function fileRevision(file: {
	ino: bigint;
	size: bigint;
	mtimeNs: bigint;
	ctimeNs: bigint;
}): string;
```

## Symbol `readStableFile`

Kind: function.

[Source declaration](../../../../../packages/spine/src/files/node.ts#L13).

```ts
export declare function readStableFile(path: string, limitMiB: number, expectedRevision?: string): Promise<Buffer<ArrayBuffer>>;
```
