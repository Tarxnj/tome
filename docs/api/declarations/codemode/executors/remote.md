# packages/codemode/src/executors/remote.ts

[API index](../../../README.md)

Source: [`packages/codemode/src/executors/remote.ts`](../../../../../packages/codemode/src/executors/remote.ts).

## Symbol `CodemodeRemote`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L20).

```ts
export interface CodemodeRemote {
	execute(request: CodemodeRemoteRequest, exchange: CodemodeRemoteExchange): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `execute` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L21) |

Referenced declarations: [`CodemodeRemoteExchange`](remote.md#symbol-codemoderemoteexchange), [`CodemodeRemoteRequest`](remote.md#symbol-codemoderemoterequest).

## Symbol `CodemodeRemoteExchange`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L19).

```ts
export type CodemodeRemoteExchange = (messages: CodemodeRemoteMessage[]) => Promise<CodemodeRemoteReply>;
```

Referenced declarations: [`CodemodeRemoteMessage`](remote.md#symbol-codemoderemotemessage), [`CodemodeRemoteReply`](remote.md#symbol-codemoderemotereply).

## Symbol `CodemodeRemoteMessage`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L17).

```ts
export type CodemodeRemoteMessage = WorkerToHostMessage | {
	type: "failure";
	error: CodemodeError;
};
```

Referenced declarations: [`CodemodeError`](../sandbox/sandbox-types.md#symbol-codemodeerror), [`WorkerToHostMessage`](../worker-messages.md#symbol-workertohostmessage).

## Symbol `CodemodeRemoteReply`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L18).

```ts
export type CodemodeRemoteReply = HostToWorkerMessage | {
	type: "stop";
} | null;
```

Referenced declarations: [`HostToWorkerMessage`](../worker-messages.md#symbol-hosttoworkermessage).

## Symbol `CodemodeRemoteRequest`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L13).

```ts
export interface CodemodeRemoteRequest {
	data: VmStartData;
	interruptBudget?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `data` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L14) |
| `interruptBudget` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L15) |

Referenced declarations: [`VmStartData`](../worker-messages.md#symbol-vmstartdata).

## Symbol `CodemodeServeOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L27).

```ts
export interface CodemodeServeOptions {
	wasm: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	maxInterruptBudget?: number;
	maxMemoryLimitBytes?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `wasm` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L28) |
| `maxInterruptBudget` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L29) |
| `maxMemoryLimitBytes` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L30) |

Referenced declarations: [`CodemodeWasmModule`](../sandbox/load-wasm.md#symbol-codemodewasmmodule).

## Symbol `RemoteCodemodeSandbox`

Kind: class.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L258).

```ts
export declare class RemoteCodemodeSandbox extends CodemodeSandboxBase {
	constructor(options: RemoteCodemodeSandboxOptions);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L259) |

Referenced declarations: [`CodemodeSandboxBase`](../vm-execution.md#symbol-codemodesandboxbase), [`RemoteCodemodeSandboxOptions`](remote.md#symbol-remotecodemodesandboxoptions).

## Symbol `RemoteCodemodeSandboxOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L23).

```ts
export interface RemoteCodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	remote: () => CodemodeRemote;
	interruptBudget?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `remote` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L24) |
| `interruptBudget` | [Source](../../../../../packages/codemode/src/executors/remote.ts#L25) |

Referenced declarations: [`CodemodeRemote`](remote.md#symbol-codemoderemote), [`CodemodeSandboxBaseOptions`](../sandbox/sandbox-types.md#symbol-codemodesandboxbaseoptions).

## Symbol `serveCodemodeRemote`

Kind: function.

[Source declaration](../../../../../packages/codemode/src/executors/remote.ts#L32).

```ts
export declare function serveCodemodeRemote(request: CodemodeRemoteRequest, exchange: CodemodeRemoteExchange, options: CodemodeServeOptions): Promise<void>;
```

Referenced declarations: [`CodemodeRemoteExchange`](remote.md#symbol-codemoderemoteexchange), [`CodemodeRemoteRequest`](remote.md#symbol-codemoderemoterequest), [`CodemodeServeOptions`](remote.md#symbol-codemodeserveoptions).
