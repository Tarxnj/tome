# packages/kit/src/files/directory.ts

[API index](../../../README.md)

Source: [`packages/kit/src/files/directory.ts`](../../../../../packages/kit/src/files/directory.ts).

## Symbol `DirectoryEntry`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L10).

```ts
export interface DirectoryEntry {
	/** Relative path with forward slashes. Symbolic links are listed without reading the target. */
	readonly path: string;
	readonly kind: "directory" | "file" | "link" | "other";
	readonly revision: string;
	readonly bytes: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../../packages/kit/src/files/directory.ts#L12) |
| `kind` | [Source](../../../../../packages/kit/src/files/directory.ts#L13) |
| `revision` | [Source](../../../../../packages/kit/src/files/directory.ts#L14) |
| `bytes` | [Source](../../../../../packages/kit/src/files/directory.ts#L15) |

## Symbol `DirectoryScanOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L24).

```ts
export interface DirectoryScanOptions {
	readonly recursive?: boolean;
	readonly maxEntries?: number;
	readonly signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `recursive` | [Source](../../../../../packages/kit/src/files/directory.ts#L25) |
| `maxEntries` | [Source](../../../../../packages/kit/src/files/directory.ts#L26) |
| `signal` | [Source](../../../../../packages/kit/src/files/directory.ts#L27) |

## Symbol `DirectorySnapshot`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L18).

```ts
export interface DirectorySnapshot {
	readonly recursive: boolean;
	readonly revision: string;
	readonly entries: readonly DirectoryEntry[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `recursive` | [Source](../../../../../packages/kit/src/files/directory.ts#L19) |
| `revision` | [Source](../../../../../packages/kit/src/files/directory.ts#L20) |
| `entries` | [Source](../../../../../packages/kit/src/files/directory.ts#L21) |

Referenced declarations: [`DirectoryEntry`](directory.md#symbol-directoryentry).

## Symbol `DirectoryWatchOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L29).

```ts
export interface DirectoryWatchOptions extends Omit<DirectoryScanOptions, "signal">, Omit<FileWatchOptions, "onChange" | "maxPaths"> {
	/** Periodic reconciliation still runs without native watches. Defaults to 15 seconds. */
	readonly pollIntervalMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `pollIntervalMs` | [Source](../../../../../packages/kit/src/files/directory.ts#L33) |

Referenced declarations: [`DirectoryScanOptions`](directory.md#symbol-directoryscanoptions), [`FileWatchOptions`](watch.md#symbol-filewatchoptions).

## Symbol `scanDirectory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L102).

```ts
export declare function scanDirectory(root: string, options?: DirectoryScanOptions): Promise<DirectorySnapshot>;
```

Referenced declarations: [`DirectoryScanOptions`](directory.md#symbol-directoryscanoptions), [`DirectorySnapshot`](directory.md#symbol-directorysnapshot).

## Symbol `verifyDirectory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L107).

```ts
export declare function verifyDirectory(root: string, snapshot: DirectorySnapshot, options?: Omit<DirectoryScanOptions, "recursive">): Promise<boolean>;
```

Referenced declarations: [`DirectoryScanOptions`](directory.md#symbol-directoryscanoptions), [`DirectorySnapshot`](directory.md#symbol-directorysnapshot).

## Symbol `watchDirectory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/files/directory.ts#L116).

```ts
export declare function watchDirectory(root: string, options: DirectoryWatchOptions): ResourceView<DirectorySnapshot>;
```

Referenced declarations: [`DirectorySnapshot`](directory.md#symbol-directorysnapshot), [`DirectoryWatchOptions`](directory.md#symbol-directorywatchoptions), [`ResourceView`](../client/resource-view.md#symbol-resourceview).
