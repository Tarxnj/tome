# packages/codemode/src/cloudflare.ts

[API index](../../README.md)

Source: [`packages/codemode/src/cloudflare.ts`](../../../../packages/codemode/src/cloudflare.ts).

## Symbol `CodemodeSandboxDurableObject`

Kind: class.

[Source declaration](../../../../packages/codemode/src/cloudflare.ts#L18).

```ts
export declare class CodemodeSandboxDurableObject<Env = unknown> extends DurableObject<Env> {
	protected maxInterruptBudget: number;
	protected maxMemoryLimitBytes: number;
	execute(request: CodemodeRemoteRequest, exchange: CodemodeRemoteExchange): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxInterruptBudget` | [Source](../../../../packages/codemode/src/cloudflare.ts#L19) |
| `maxMemoryLimitBytes` | [Source](../../../../packages/codemode/src/cloudflare.ts#L20) |
| `execute` | [Source](../../../../packages/codemode/src/cloudflare.ts#L21) |

Referenced declarations: [`CodemodeRemoteExchange`](executors/remote.md#symbol-codemoderemoteexchange), [`CodemodeRemoteRequest`](executors/remote.md#symbol-codemoderemoterequest).

## Symbol `DEFAULT_REMOTE_MEMORY_LIMIT_BYTES`

Kind: value.

[Source declaration](../../../../packages/codemode/src/cloudflare.ts#L11).

```ts
declare const DEFAULT_REMOTE_MEMORY_LIMIT_BYTES: number;
```

## Symbol `cloudflareQuickJSWasm`

Kind: value.

[Source declaration](../../../../packages/codemode/src/cloudflare.ts#L12).

```ts
declare const cloudflareQuickJSWasm: CodemodeWasmModule;
```

Referenced declarations: [`CodemodeWasmModule`](sandbox/load-wasm.md#symbol-codemodewasmmodule).

## Symbol `createInlineCodemodeSandbox`

Kind: function.

[Source declaration](../../../../packages/codemode/src/cloudflare.ts#L13).

```ts
export declare function createInlineCodemodeSandbox(options?: Omit<InlineCodemodeSandboxOptions, "wasm">): InlineCodemodeSandbox;
```

Referenced declarations: [`InlineCodemodeSandbox`](executors/inline.md#symbol-inlinecodemodesandbox), [`InlineCodemodeSandboxOptions`](executors/inline.md#symbol-inlinecodemodesandboxoptions).
