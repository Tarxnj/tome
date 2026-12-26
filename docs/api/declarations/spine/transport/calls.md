# packages/spine/src/transport/calls.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/calls.ts`](../../../../../packages/spine/src/transport/calls.ts).

## Symbol `CallClient`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L19).

```ts
export interface CallClient<Request, Progress = never> {
	call(request: Request, signal?: AbortSignal, onProgress?: (value: Progress) => void): Promise<unknown>;
	receive(reply: CallReply<Progress>): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `call` | [Source](../../../../../packages/spine/src/transport/calls.ts#L20) |
| `receive` | [Source](../../../../../packages/spine/src/transport/calls.ts#L21) |
| `close` | [Source](../../../../../packages/spine/src/transport/calls.ts#L22) |

Referenced declarations: [`CallReply`](calls.md#symbol-callreply).

## Symbol `CallHandler`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L108).

```ts
export interface CallHandler<Request> {
	receive(message: CallRequest<Request>): Promise<void>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `receive` | [Source](../../../../../packages/spine/src/transport/calls.ts#L109) |
| `close` | [Source](../../../../../packages/spine/src/transport/calls.ts#L110) |

Referenced declarations: [`CallRequest`](calls.md#symbol-callrequest).

## Symbol `CallReply`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L17).

```ts
export type CallReply<Progress = never> = CallResult | ([Progress] extends [never] ? never : ProgressReport<Progress>);
```

Referenced declarations: [`CallResult`](calls.md#symbol-callresult), [`ProgressReport`](calls.md#symbol-progressreport).

## Symbol `CallRequest`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L10).

```ts
export type CallRequest<Request> = {
	kind: "call";
	seq: number;
	request: Request;
} | {
	kind: "abort";
	seq: number;
};
```

## Symbol `CallResult`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L12).

```ts
type CallResult = {
	kind: "result";
	seq: number;
	result: unknown;
	error?: never;
} | {
	kind: "result";
	seq: number;
	error: string;
};
```

## Symbol `ProgressReport`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L15).

```ts
type ProgressReport<Progress> = {
	kind: "progress";
	seq: number;
	progress: Progress;
};
```

## Symbol `RunCall`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L113).

```ts
type RunCall<Request, Progress> = (request: Request, signal: AbortSignal, report: (value: Progress) => void) => Promise<unknown>;
```

## Symbol `createCallClient`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L26).

```ts
export declare function createCallClient<Request, Progress = never>(send: (message: CallRequest<Request>) => unknown, { maxInFlight, maxQueued }?: {
	maxInFlight?: number | undefined;
	maxQueued?: number | undefined;
}): CallClient<Request, Progress>;
```

Referenced declarations: [`CallClient`](calls.md#symbol-callclient), [`CallRequest`](calls.md#symbol-callrequest).

## Symbol `createCallHandler`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/calls.ts#L120).

```ts
export declare function createCallHandler<Request, Progress = never>(run: RunCall<Request, Progress>, send: (reply: CallReply<Progress>) => unknown, options?: {
	maxInFlight?: number | undefined;
}): CallHandler<Request>;
```

Referenced declarations: [`CallHandler`](calls.md#symbol-callhandler), [`CallReply`](calls.md#symbol-callreply), [`RunCall`](calls.md#symbol-runcall).
