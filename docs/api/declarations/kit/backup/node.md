# packages/kit/src/backup/node.ts

[API index](../../../README.md)

Source: [`packages/kit/src/backup/node.ts`](../../../../../packages/kit/src/backup/node.ts).

## Symbol `RemoteReplicaWrite`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L529).

```ts
export interface RemoteReplicaWrite extends Omit<ReplicaWrite, "directory"> {
	readonly store: ReplicaObjectStore;
	/** Existing private local directory for temporary encrypted objects. */
	readonly stagingDirectory: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `store` | [Source](../../../../../packages/kit/src/backup/node.ts#L530) |
| `stagingDirectory` | [Source](../../../../../packages/kit/src/backup/node.ts#L532) |

Referenced declarations: [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore), [`ReplicaWrite`](node.md#symbol-replicawrite).

## Symbol `ReplicaFile`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L27).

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
| `path` | [Source](../../../../../packages/kit/src/backup/node.ts#L29) |
| `source` | [Source](../../../../../packages/kit/src/backup/node.ts#L31) |

## Symbol `ReplicaLocation`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L21).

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
| `directory` | [Source](../../../../../packages/kit/src/backup/node.ts#L23) |
| `key` | [Source](../../../../../packages/kit/src/backup/node.ts#L25) |

## Symbol `ReplicaRestore`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L343).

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
| `target` | [Source](../../../../../packages/kit/src/backup/node.ts#L344) |
| `revision` | [Source](../../../../../packages/kit/src/backup/node.ts#L345) |
| `signal` | [Source](../../../../../packages/kit/src/backup/node.ts#L346) |
| `expectedManifest` | [Source](../../../../../packages/kit/src/backup/node.ts#L348) |
| `filter` | [Source](../../../../../packages/kit/src/backup/node.ts#L350) |

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `ReplicaRevision`

Kind: type.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L41).

```ts
export type ReplicaRevision = Pick<ReplicaManifest, "origin" | "revision" | "writer" | "createdAt">;
```

Referenced declarations: [`ReplicaManifest`](manifest.md#symbol-replicamanifest).

## Symbol `ReplicaWrite`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L33).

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
| `writer` | [Source](../../../../../packages/kit/src/backup/node.ts#L34) |
| `origin` | [Source](../../../../../packages/kit/src/backup/node.ts#L35) |
| `files` | [Source](../../../../../packages/kit/src/backup/node.ts#L36) |
| `after` | [Source](../../../../../packages/kit/src/backup/node.ts#L38) |
| `signal` | [Source](../../../../../packages/kit/src/backup/node.ts#L39) |

Referenced declarations: [`ReplicaFile`](node.md#symbol-replicafile), [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `downloadRemoteReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L501).

```ts
export declare function downloadRemoteReplica(options: ReplicaLocation & {
	store: ReplicaObjectStore;
	revision?: number;
	signal?: AbortSignal;
}): Promise<ReplicaRevision>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation), [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `listRemoteReplicaRevisions`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L451).

```ts
export declare function listRemoteReplicaRevisions(store: ReplicaObjectStore, signal?: AbortSignal): Promise<number[]>;
```

Referenced declarations: [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore).

## Symbol `listReplicaRevisions`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L139).

```ts
export declare function listReplicaRevisions(directory: string): Promise<number[]>;
```

## Symbol `pruneRemoteReplicas`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L614).

```ts
export declare function pruneRemoteReplicas(options: {
	store: ReplicaObjectStore;
	key: Uint8Array;
	writer: string;
	keep: number;
	stagingDirectory: string;
	signal?: AbortSignal;
}): Promise<number[]>;
```

Referenced declarations: [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore).

## Symbol `pruneReplicas`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L397).

```ts
export declare function pruneReplicas(options: ReplicaLocation & {
	writer: string;
	keep: number;
}): Promise<number[]>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation).

## Symbol `readReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L159).

```ts
export declare function readReplica(location: ReplicaLocation): Promise<ReplicaRevision | undefined>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `remoteReplicaKey`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L466).

```ts
export declare function remoteReplicaKey(store: ReplicaObjectStore, passphrase: string, options?: {
	create?: boolean;
	signal?: AbortSignal;
}): Promise<Buffer>;
```

Referenced declarations: [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore).

## Symbol `restoreReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L354).

```ts
export declare function restoreReplica(options: ReplicaRestore): Promise<ReplicaRevision & {
	readonly manifestId: string;
}>;
```

Referenced declarations: [`ReplicaRestore`](node.md#symbol-replicarestore), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `verifyReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L324).

```ts
export declare function verifyReplica(options: ReplicaLocation & {
	revision?: number;
	signal?: AbortSignal;
}): Promise<ReplicaRevision>;
```

Referenced declarations: [`ReplicaLocation`](node.md#symbol-replicalocation), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `writeRemoteReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L536).

```ts
export declare function writeRemoteReplica(options: RemoteReplicaWrite): Promise<ReplicaRevision & {
	bytesSent: number;
}>;
```

Referenced declarations: [`RemoteReplicaWrite`](node.md#symbol-remotereplicawrite), [`ReplicaRevision`](node.md#symbol-replicarevision).

## Symbol `writeReplica`

Kind: function.

[Source declaration](../../../../../packages/kit/src/backup/node.ts#L265).

```ts
export declare function writeReplica(options: ReplicaWrite): Promise<ReplicaRevision & {
	bytesSent: number;
}>;
```

Referenced declarations: [`ReplicaRevision`](node.md#symbol-replicarevision), [`ReplicaWrite`](node.md#symbol-replicawrite).
