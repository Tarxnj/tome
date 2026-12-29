# packages/kit/src/files/watch.ts

[API index](../../../README.md)

Source: [`packages/kit/src/files/watch.ts`](../../../../../packages/kit/src/files/watch.ts).

## Symbol `FileWatch`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/watch.ts#L13).

```ts
export interface FileWatch extends Disposable {
	/** Capture before a read. Clearing or closing the view aborts this signal. */
	readonly signal: AbortSignal;
	track(path: string): void;
	/** Include all immediate children, even names created after the watch starts. */
	trackDirectory(path: string): void;
	clear(): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/kit/src/files/watch.ts#L15) |
| `track` | [Source](../../../../../packages/kit/src/files/watch.ts#L16) |
| `trackDirectory` | [Source](../../../../../packages/kit/src/files/watch.ts#L18) |
| `clear` | [Source](../../../../../packages/kit/src/files/watch.ts#L19) |
| `close` | [Source](../../../../../packages/kit/src/files/watch.ts#L20) |

## Symbol `FileWatchOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/files/watch.ts#L5).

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
| `onChange` | [Source](../../../../../packages/kit/src/files/watch.ts#L6) |
| `onError` | [Source](../../../../../packages/kit/src/files/watch.ts#L7) |
| `maxPaths` | [Source](../../../../../packages/kit/src/files/watch.ts#L8) |
| `maxDirectories` | [Source](../../../../../packages/kit/src/files/watch.ts#L9) |
| `delayMs` | [Source](../../../../../packages/kit/src/files/watch.ts#L10) |

## Symbol `watchFiles`

Kind: function.

[Source declaration](../../../../../packages/kit/src/files/watch.ts#L29).

```ts
export declare function watchFiles(root: string, options: FileWatchOptions): FileWatch;
```

Referenced declarations: [`FileWatch`](watch.md#symbol-filewatch), [`FileWatchOptions`](watch.md#symbol-filewatchoptions).
