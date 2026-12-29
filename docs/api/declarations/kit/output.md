# packages/kit/src/output.ts

[API index](../../README.md)

Source: [`packages/kit/src/output.ts`](../../../../packages/kit/src/output.ts).

## Symbol `BoundedOutput`

Kind: type.

[Source declaration](../../../../packages/kit/src/output.ts#L3).

```ts
export type BoundedOutput = {
	readonly text: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
};
```

## Symbol `DEFAULT_MAX_BYTES`

Kind: value.

[Source declaration](../../../../packages/kit/src/output.ts#L406).

```ts
declare const DEFAULT_MAX_BYTES: number;
```

## Symbol `DEFAULT_MAX_LINES`

Kind: value.

[Source declaration](../../../../packages/kit/src/output.ts#L405).

```ts
declare const DEFAULT_MAX_LINES = 2000;
```

## Symbol `OutputBuffer`

Kind: class.

[Source declaration](../../../../packages/kit/src/output.ts#L182).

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
| `constructor` | [Source](../../../../packages/kit/src/output.ts#L197) |
| `storedBytes` | [Source](../../../../packages/kit/src/output.ts#L201) |
| `push` | [Source](../../../../packages/kit/src/output.ts#L205) |
| `end` | [Source](../../../../packages/kit/src/output.ts#L226) |
| `snapshot` | [Source](../../../../packages/kit/src/output.ts#L277) |

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput), [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSkip`](output.md#symbol-outputskip).

## Symbol `OutputLimits`

Kind: type.

[Source declaration](../../../../packages/kit/src/output.ts#L2).

```ts
export type OutputLimits = {
	readonly maxBytes: number;
	readonly maxLines: number;
	readonly retain: "head" | "tail";
};
```

## Symbol `OutputSkip`

Kind: interface.

[Source declaration](../../../../packages/kit/src/output.ts#L5).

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
| `bytes` | [Source](../../../../packages/kit/src/output.ts#L6) |
| `newlines` | [Source](../../../../packages/kit/src/output.ts#L7) |
| `endsWithNewline` | [Source](../../../../packages/kit/src/output.ts#L8) |

## Symbol `OutputSlice`

Kind: type.

[Source declaration](../../../../packages/kit/src/output.ts#L4).

```ts
export type OutputSlice = BoundedOutput & {
	readonly bytes: number;
};
```

Referenced declarations: [`BoundedOutput`](output.md#symbol-boundedoutput).

## Symbol `PROGRESS_BYTES_PER_SECOND`

Kind: value.

[Source declaration](../../../../packages/kit/src/output.ts#L290).

```ts
declare const PROGRESS_BYTES_PER_SECOND: number;
```

## Symbol `Progress`

Kind: class.

[Source declaration](../../../../packages/kit/src/output.ts#L310).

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
| `constructor` | [Source](../../../../packages/kit/src/output.ts#L322) |
| `mark` | [Source](../../../../packages/kit/src/output.ts#L334) |
| `markAndWait` | [Source](../../../../packages/kit/src/output.ts#L339) |
| `stop` | [Source](../../../../packages/kit/src/output.ts#L347) |

Referenced declarations: [`ProgressClock`](output.md#symbol-progressclock), [`ProgressWaiter`](output.md#symbol-progresswaiter).

## Symbol `ProgressClock`

Kind: type.

[Source declaration](../../../../packages/kit/src/output.ts#L292).

```ts
export type ProgressClock = {
	readonly now: () => number;
	readonly setTimer: (callback: () => void, delayMs: number) => () => void;
};
```

## Symbol `ProgressWaiter`

Kind: type.

[Source declaration](../../../../packages/kit/src/output.ts#L304).

```ts
type ProgressWaiter = {
	promise: Promise<void>;
	resolve(value: void | PromiseLike<void>): void;
	reject(reason?: unknown): void;
};
```

## Symbol `TruncationOptions`

Kind: interface.

[Source declaration](../../../../packages/kit/src/output.ts#L408).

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
| `maxLines` | [Source](../../../../packages/kit/src/output.ts#L409) |
| `maxBytes` | [Source](../../../../packages/kit/src/output.ts#L410) |

## Symbol `TruncationResult`

Kind: interface.

[Source declaration](../../../../packages/kit/src/output.ts#L413).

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
| `content` | [Source](../../../../packages/kit/src/output.ts#L414) |
| `truncated` | [Source](../../../../packages/kit/src/output.ts#L415) |
| `truncatedBy` | [Source](../../../../packages/kit/src/output.ts#L416) |
| `totalLines` | [Source](../../../../packages/kit/src/output.ts#L417) |
| `totalBytes` | [Source](../../../../packages/kit/src/output.ts#L418) |
| `outputLines` | [Source](../../../../packages/kit/src/output.ts#L419) |
| `outputBytes` | [Source](../../../../packages/kit/src/output.ts#L420) |
| `firstLineExceedsLimit` | [Source](../../../../packages/kit/src/output.ts#L421) |
| `maxLines` | [Source](../../../../packages/kit/src/output.ts#L422) |
| `maxBytes` | [Source](../../../../packages/kit/src/output.ts#L423) |

## Symbol `boundOutput`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L144).

```ts
export declare function boundOutput(text: string, requested: OutputLimits): OutputSlice;
```

Referenced declarations: [`OutputLimits`](output.md#symbol-outputlimits), [`OutputSlice`](output.md#symbol-outputslice).

## Symbol `characterEnd`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L88).

```ts
export declare function characterEnd(bytes: Uint8Array, offset: number): number;
```

## Symbol `countLines`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L77).

```ts
export declare function countLines(input: string | Uint8Array): number;
```

## Symbol `formatSize`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L433).

```ts
export declare function formatSize(bytes: number): string;
```

## Symbol `outputWindowStart`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L160).

```ts
export declare function outputWindowStart(bytes: Uint8Array, byteLimit: number, lineLimit: number): number;
```

## Symbol `ownedSlice`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L400).

```ts
export declare function ownedSlice(text: string, start: number, end?: number): string;
```

## Symbol `sanitizeOutput`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L38).

```ts
export declare function sanitizeOutput(text: string): string;
```

## Symbol `truncateHead`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L441).

```ts
export declare function truncateHead(text: string, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `truncateHeadOf`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L445).

```ts
export declare function truncateHeadOf(prefix: string, totals: {
	readonly lines: number;
	readonly bytes: number;
}, options?: TruncationOptions): TruncationResult;
```

Referenced declarations: [`TruncationOptions`](output.md#symbol-truncationoptions), [`TruncationResult`](output.md#symbol-truncationresult).

## Symbol `utf8ByteLength`

Kind: function.

[Source declaration](../../../../packages/kit/src/output.ts#L18).

```ts
export declare function utf8ByteLength(text: string): number;
```
