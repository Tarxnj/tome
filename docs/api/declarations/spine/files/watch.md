# packages/spine/src/files/watch.ts

[API index](../../../README.md)

Source: [`packages/spine/src/files/watch.ts`](../../../../../packages/spine/src/files/watch.ts).

## Symbol `FileWatch`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/files/watch.ts#L13).

```ts
export interface FileWatch extends Disposable {
	/** Capture before a read. Clearing or closing the view aborts this signal. */
	readonly signal: AbortSignal;
	track(path: string): void;
	clear(): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/spine/src/files/watch.ts#L15) |
| `track` | [Source](../../../../../packages/spine/src/files/watch.ts#L16) |
| `clear` | [Source](../../../../../packages/spine/src/files/watch.ts#L17) |
| `close` | [Source](../../../../../packages/spine/src/files/watch.ts#L18) |

## Symbol `FileWatchOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/files/watch.ts#L5).

```ts
export interface FileWatchOptions {
	onChange(): void;
	onError(error: unknown): void;
	readonly maxPaths?: number;
	readonly maxDirectories?: number;
	readonly delayMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onChange` | [Source](../../../../../packages/spine/src/files/watch.ts#L6) |
| `onError` | [Source](../../../../../packages/spine/src/files/watch.ts#L7) |
| `maxPaths` | [Source](../../../../../packages/spine/src/files/watch.ts#L8) |
| `maxDirectories` | [Source](../../../../../packages/spine/src/files/watch.ts#L9) |
| `delayMs` | [Source](../../../../../packages/spine/src/files/watch.ts#L10) |

## Symbol `watchFiles`

Kind: function.

[Source declaration](../../../../../packages/spine/src/files/watch.ts#L27).

```ts
export declare function watchFiles(root: string, options: FileWatchOptions): FileWatch;
```

Referenced declarations: [`FileWatch`](watch.md#symbol-filewatch), [`FileWatchOptions`](watch.md#symbol-filewatchoptions).
