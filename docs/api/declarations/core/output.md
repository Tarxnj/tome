# packages/core/src/output.ts

[API index](../../README.md)

Source: [`packages/core/src/output.ts`](../../../../packages/core/src/output.ts).

## Symbol `BoundedOutput`

Kind: type.

[Source declaration](../../../../packages/core/src/output.ts#L3).

```ts
export type BoundedOutput = {
	readonly text: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
};
```

## Symbol `DEFAULT_MAX_BYTES`

Kind: value.

[Source declaration](../../../../packages/core/src/output.ts#L393).

```ts
declare const DEFAULT_MAX_BYTES: number;
```

## Symbol `DEFAULT_MAX_LINES`

Kind: value.

[Source declaration](../../../../packages/core/src/output.ts#L392).

```ts
declare const DEFAULT_MAX_LINES = 2000;
```

## Symbol `OutputBuffer`

Kind: class.

[Source declaration](../../../../packages/core/src/output.ts#L163).

```ts
export declare class OutputBuffer {
	constructor(limits: OutputLimits);
	get storedBytes(): number;
	push(chunk: string | Uint8Array, skipped?: OutputSkip): boolean;
	end(): void;
	snapshot(): BoundedOutput;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/core/src/output.ts#L176) |
| `storedBytes` | [Source](../../../../packages/core/src/output.ts#L180) |
| `push` | [Source](../../../../packages/core/src/output.ts#L184) |
| `end` | [Source](../../../../packages/core/src/output.ts#L207) |
| `snapshot` | [Source](../../../../packages/core/src/output.ts#L253) |

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput), [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSkip`](output.md#symbol-outputskip).

## Symbol `OutputLimits`

Kind: type.

[Source declaration](../../../../packages/core/src/output.ts#L2).

```ts
export type OutputLimits = {
	readonly maxBytes: number;
	readonly maxLines: number;
	readonly retain: "head" | "tail";
};
```

## Symbol `OutputSkip`

Kind: interface.

[Source declaration](../../../../packages/core/src/output.ts#L5).

```ts
export interface OutputSkip {
	readonly bytes: number;
	readonly newlines: number;
	readonly endsWithNewline: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `bytes` | [Source](../../../../packages/core/src/output.ts#L6) |
| `newlines` | [Source](../../../../packages/core/src/output.ts#L7) |
| `endsWithNewline` | [Source](../../../../packages/core/src/output.ts#L8) |

## Symbol `OutputSlice`

Kind: type.

[Source declaration](../../../../packages/core/src/output.ts#L4).

```ts
export type OutputSlice = BoundedOutput & {
	readonly bytes: number;
};
```

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput).

## Symbol `PROGRESS_BYTES_PER_SECOND`

Kind: value.

[Source declaration](../../../../packages/core/src/output.ts#L277).

```ts
declare const PROGRESS_BYTES_PER_SECOND: number;
```

## Symbol `Progress`

Kind: class.

[Source declaration](../../../../packages/core/src/output.ts#L297).

```ts
export declare class Progress {
	constructor(write: () => Promise<number>, onError: (error: unknown) => void, minIntervalMs: number, clock?: ProgressClock);
	mark(): void;
	markAndWait(): Promise<void>;
	stop(): Promise<ProgressWaiter[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/core/src/output.ts#L309) |
| `mark` | [Source](../../../../packages/core/src/output.ts#L321) |
| `markAndWait` | [Source](../../../../packages/core/src/output.ts#L326) |
| `stop` | [Source](../../../../packages/core/src/output.ts#L334) |

Referenced declarations: [`ProgressClock`](output.md#symbol-progressclock), [`ProgressWaiter`](output.md#symbol-progresswaiter).

## Symbol `ProgressClock`

Kind: type.

[Source declaration](../../../../packages/core/src/output.ts#L279).

```ts
export type ProgressClock = {
	readonly now: () => number;
	readonly setTimer: (callback: () => void, delayMs: number) => () => void;
};
```

## Symbol `ProgressWaiter`

Kind: type.

[Source declaration](../../../../packages/core/src/output.ts#L291).

```ts
type ProgressWaiter = {
	promise: Promise<void>;
	resolve(value: void | PromiseLike<void>): void;
	reject(reason?: unknown): void;
};
```

## Symbol `TruncationOptions`

Kind: interface.

[Source declaration](../../../../packages/core/src/output.ts#L395).

```ts
export interface TruncationOptions {
	maxLines?: number;
	maxBytes?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxLines` | [Source](../../../../packages/core/src/output.ts#L396) |
| `maxBytes` | [Source](../../../../packages/core/src/output.ts#L397) |

## Symbol `TruncationResult`

Kind: interface.

[Source declaration](../../../../packages/core/src/output.ts#L400).

```ts
export interface TruncationResult {
	content: string;
	truncated: boolean;
	truncatedBy: "lines" | "bytes" | null;
	totalLines: number;
	totalBytes: number;
	outputLines: number;
	outputBytes: number;
	firstLineExceedsLimit: boolean;
	maxLines: number;
	maxBytes: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `content` | [Source](../../../../packages/core/src/output.ts#L401) |
| `truncated` | [Source](../../../../packages/core/src/output.ts#L402) |
| `truncatedBy` | [Source](../../../../packages/core/src/output.ts#L403) |
| `totalLines` | [Source](../../../../packages/core/src/output.ts#L404) |
| `totalBytes` | [Source](../../../../packages/core/src/output.ts#L405) |
| `outputLines` | [Source](../../../../packages/core/src/output.ts#L406) |
| `outputBytes` | [Source](../../../../packages/core/src/output.ts#L407) |
| `firstLineExceedsLimit` | [Source](../../../../packages/core/src/output.ts#L408) |
| `maxLines` | [Source](../../../../packages/core/src/output.ts#L409) |
| `maxBytes` | [Source](../../../../packages/core/src/output.ts#L410) |

## Symbol `boundOutput`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L131).

```ts
export declare function boundOutput(text: string, limits: OutputLimits): OutputSlice;
```

Referenced declarations: [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSlice`](output.md#symbol-outputslice).

## Symbol `characterEnd`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L83).

```ts
export declare function characterEnd(bytes: Uint8Array, offset: number): number;
```

## Symbol `formatSize`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L420).

```ts
export declare function formatSize(bytes: number): string;
```

## Symbol `ownedSlice`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L387).

```ts
export declare function ownedSlice(text: string, start: number, end?: number): string;
```

## Symbol `sanitizeOutput`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L38).

```ts
export declare function sanitizeOutput(text: string): string;
```

## Symbol `truncateHead`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L428).

```ts
export declare function truncateHead(text: string, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `truncateHeadOf`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L432).

```ts
export declare function truncateHeadOf(prefix: string, totals: {
	readonly lines: number;
	readonly bytes: number;
}, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `utf8ByteLength`

Kind: function.

[Source declaration](../../../../packages/core/src/output.ts#L18).

```ts
export declare function utf8ByteLength(text: string): number;
```
