# packages/spine/src/output.ts

[API index](../../README.md)

Source: [`packages/spine/src/output.ts`](../../../../packages/spine/src/output.ts).

## Symbol `BoundedOutput`

Kind: type.

[Source declaration](../../../../packages/spine/src/output.ts#L3).

```ts
export type BoundedOutput = {
	readonly text: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
};
```

## Symbol `DEFAULT_MAX_BYTES`

Kind: value.

[Source declaration](../../../../packages/spine/src/output.ts#L401).

```ts
declare const DEFAULT_MAX_BYTES: number;
```

## Symbol `DEFAULT_MAX_LINES`

Kind: value.

[Source declaration](../../../../packages/spine/src/output.ts#L400).

```ts
declare const DEFAULT_MAX_LINES = 2000;
```

## Symbol `OutputBuffer`

Kind: class.

[Source declaration](../../../../packages/spine/src/output.ts#L177).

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
| `constructor` | [Source](../../../../packages/spine/src/output.ts#L192) |
| `storedBytes` | [Source](../../../../packages/spine/src/output.ts#L196) |
| `push` | [Source](../../../../packages/spine/src/output.ts#L200) |
| `end` | [Source](../../../../packages/spine/src/output.ts#L221) |
| `snapshot` | [Source](../../../../packages/spine/src/output.ts#L272) |

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput), [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSkip`](output.md#symbol-outputskip).

## Symbol `OutputLimits`

Kind: type.

[Source declaration](../../../../packages/spine/src/output.ts#L2).

```ts
export type OutputLimits = {
	readonly maxBytes: number;
	readonly maxLines: number;
	readonly retain: "head" | "tail";
};
```

## Symbol `OutputSkip`

Kind: interface.

[Source declaration](../../../../packages/spine/src/output.ts#L5).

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
| `bytes` | [Source](../../../../packages/spine/src/output.ts#L6) |
| `newlines` | [Source](../../../../packages/spine/src/output.ts#L7) |
| `endsWithNewline` | [Source](../../../../packages/spine/src/output.ts#L8) |

## Symbol `OutputSlice`

Kind: type.

[Source declaration](../../../../packages/spine/src/output.ts#L4).

```ts
export type OutputSlice = BoundedOutput & {
	readonly bytes: number;
};
```

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput).

## Symbol `PROGRESS_BYTES_PER_SECOND`

Kind: value.

[Source declaration](../../../../packages/spine/src/output.ts#L285).

```ts
declare const PROGRESS_BYTES_PER_SECOND: number;
```

## Symbol `Progress`

Kind: class.

[Source declaration](../../../../packages/spine/src/output.ts#L305).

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
| `constructor` | [Source](../../../../packages/spine/src/output.ts#L317) |
| `mark` | [Source](../../../../packages/spine/src/output.ts#L329) |
| `markAndWait` | [Source](../../../../packages/spine/src/output.ts#L334) |
| `stop` | [Source](../../../../packages/spine/src/output.ts#L342) |

Referenced declarations: [`ProgressClock`](output.md#symbol-progressclock), [`ProgressWaiter`](output.md#symbol-progresswaiter).

## Symbol `ProgressClock`

Kind: type.

[Source declaration](../../../../packages/spine/src/output.ts#L287).

```ts
export type ProgressClock = {
	readonly now: () => number;
	readonly setTimer: (callback: () => void, delayMs: number) => () => void;
};
```

## Symbol `ProgressWaiter`

Kind: type.

[Source declaration](../../../../packages/spine/src/output.ts#L299).

```ts
type ProgressWaiter = {
	promise: Promise<void>;
	resolve(value: void | PromiseLike<void>): void;
	reject(reason?: unknown): void;
};
```

## Symbol `TruncationOptions`

Kind: interface.

[Source declaration](../../../../packages/spine/src/output.ts#L403).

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
| `maxLines` | [Source](../../../../packages/spine/src/output.ts#L404) |
| `maxBytes` | [Source](../../../../packages/spine/src/output.ts#L405) |

## Symbol `TruncationResult`

Kind: interface.

[Source declaration](../../../../packages/spine/src/output.ts#L408).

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
| `content` | [Source](../../../../packages/spine/src/output.ts#L409) |
| `truncated` | [Source](../../../../packages/spine/src/output.ts#L410) |
| `truncatedBy` | [Source](../../../../packages/spine/src/output.ts#L411) |
| `totalLines` | [Source](../../../../packages/spine/src/output.ts#L412) |
| `totalBytes` | [Source](../../../../packages/spine/src/output.ts#L413) |
| `outputLines` | [Source](../../../../packages/spine/src/output.ts#L414) |
| `outputBytes` | [Source](../../../../packages/spine/src/output.ts#L415) |
| `firstLineExceedsLimit` | [Source](../../../../packages/spine/src/output.ts#L416) |
| `maxLines` | [Source](../../../../packages/spine/src/output.ts#L417) |
| `maxBytes` | [Source](../../../../packages/spine/src/output.ts#L418) |

## Symbol `boundOutput`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L139).

```ts
export declare function boundOutput(text: string, requested: OutputLimits): OutputSlice;
```

Referenced declarations: [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSlice`](output.md#symbol-outputslice).

## Symbol `characterEnd`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L83).

```ts
export declare function characterEnd(bytes: Uint8Array, offset: number): number;
```

## Symbol `formatSize`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L428).

```ts
export declare function formatSize(bytes: number): string;
```

## Symbol `outputWindowStart`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L155).

```ts
export declare function outputWindowStart(bytes: Uint8Array, byteLimit: number, lineLimit: number): number;
```

## Symbol `ownedSlice`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L395).

```ts
export declare function ownedSlice(text: string, start: number, end?: number): string;
```

## Symbol `sanitizeOutput`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L38).

```ts
export declare function sanitizeOutput(text: string): string;
```

## Symbol `truncateHead`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L436).

```ts
export declare function truncateHead(text: string, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `truncateHeadOf`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L440).

```ts
export declare function truncateHeadOf(prefix: string, totals: {
	readonly lines: number;
	readonly bytes: number;
}, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `utf8ByteLength`

Kind: function.

[Source declaration](../../../../packages/spine/src/output.ts#L18).

```ts
export declare function utf8ByteLength(text: string): number;
```
