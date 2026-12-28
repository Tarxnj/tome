# packages/spine/src/backup/node.ts

[API index](../../../README.md)

Source: [`packages/spine/src/backup/node.ts`](../../../../../packages/spine/src/backup/node.ts).

## Symbol `ReplicaFile`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L25).

```ts
export interface ReplicaFile {
	/** Relative path in the restored tree. Use forward slashes. */
	readonly path: string;
	/** Source file or directory. Directories are recorded without walking them. */
	readonly source: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../../packages/spine/src/backup/node.ts#L27) |
| `source` | [Source](../../../../../packages/spine/src/backup/node.ts#L29) |

## Symbol `ReplicaLocation`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L19).

```ts
export interface ReplicaLocation {
	/** An existing private directory on a filesystem with atomic directory rename. Hard links save space. */
	readonly directory: string;
	/** Keep this random secret (at least 32 bytes) separately. Losing it makes the files unreadable. */
	readonly key: Uint8Array;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `directory` | [Source](../../../../../packages/spine/src/backup/node.ts#L21) |
| `key` | [Source](../../../../../packages/spine/src/backup/node.ts#L23) |

## Symbol `ReplicaRestore`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L324).

```ts
export interface ReplicaRestore extends ReplicaLocation {
	readonly target: string;
	readonly revision?: number;
	readonly signal?: AbortSignal;
	/** Require the same authenticated manifest returned by a previous inspection. */
	readonly expectedManifest?: string;
	/** Select entries by their authenticated relative paths. Skipped blocks are not read or verified. */
	readonly filter?: (path: string, directory: boolean) => boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `target` | [Source](../../../../../packages/spine/src/backup/node.ts#L325) |
| `revision` | [Source](../../../../../packages/spine/src/backup/node.ts#L326) |
| `signal` | [Source](../../../../../packages/spine/src/backup/node.ts#L327) |
| `expectedManifest` | [Source](../../../../../packages/spine/src/backup/node.ts#L329) |
| `filter` | [Source](../../../../../packages/spine/src/backup/node.ts#L331) |

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `ReplicaRevision`

Kind: type.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L39).

```ts
export type ReplicaRevision = Pick<ReplicaManifest, "origin" | "revision" | "writer" | "createdAt">;
```

Referenced declarations: [`ReplicaManifest`](manifest.md#symbol-replicamanifest).

## Symbol `ReplicaWrite`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L31).

```ts
export interface ReplicaWrite extends ReplicaLocation {
	readonly writer: string;
	readonly origin: string;
	readonly files: Iterable<ReplicaFile> | AsyncIterable<ReplicaFile>;
	/** Require this parent revision, or zero for the first write. */
	readonly after?: number;
	readonly signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `writer` | [Source](../../../../../packages/spine/src/backup/node.ts#L32) |
| `origin` | [Source](../../../../../packages/spine/src/backup/node.ts#L33) |
| `files` | [Source](../../../../../packages/spine/src/backup/node.ts#L34) |
| `after` | [Source](../../../../../packages/spine/src/backup/node.ts#L36) |
| `signal` | [Source](../../../../../packages/spine/src/backup/node.ts#L37) |

Referenced declarations: [`ReplicaFile`](node.md#symbol-replicafile), [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `listReplicaRevisions`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L137).

```ts
export declare function listReplicaRevisions(directory: string): Promise<number[]>;
```

## Symbol `pruneReplicas`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L378).

```ts
export declare function pruneReplicas(options: ReplicaLocation & {
	writer: string;
	keep: number;
}): Promise<number[]>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `readReplica`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L157).

```ts
export declare function readReplica(location: ReplicaLocation): Promise<ReplicaRevision | undefined>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `restoreReplica`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L335).

```ts
export declare function restoreReplica(options: ReplicaRestore): Promise<ReplicaRevision & {
	readonly manifestId: string;
}>;
```

Referenced declarations: [`ReplicaRestore`](node.md#symbol-replicarestore), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `verifyReplica`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L305).

```ts
export declare function verifyReplica(options: ReplicaLocation & {
	revision?: number;
	signal?: AbortSignal;
}): Promise<ReplicaRevision>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `writeReplica`

Kind: function.

[Source declaration](../../../../../packages/spine/src/backup/node.ts#L220).

```ts
export declare function writeReplica(options: ReplicaWrite): Promise<ReplicaRevision & {
	bytesSent: number;
}>;
```

Referenced declarations: [`ReplicaRevision`](node.md#symbol-replicarevision), [`ReplicaWrite`](node.md#symbol-replicawrite).
