# packages/codemode/src/executors/inline.ts

[API index](../../../README.md)

Source: [`packages/codemode/src/executors/inline.ts`](../../../../../packages/codemode/src/executors/inline.ts).

## Symbol `DEFAULT_INTERRUPT_BUDGET`

Kind: value.

[Source declaration](../../../../../packages/codemode/src/executors/inline.ts#L6).

```ts
declare const DEFAULT_INTERRUPT_BUDGET = 100000;
```

## Symbol `InlineCodemodeSandbox`

Kind: class.

[Source declaration](../../../../../packages/codemode/src/executors/inline.ts#L72).

```ts
export declare class InlineCodemodeSandbox extends CodemodeSandboxBase {
	constructor(options: InlineCodemodeSandboxOptions);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/codemode/src/executors/inline.ts#L73) |

Referenced declarations: [`CodemodeSandboxBase`](../vm-execution.md#symbol-codemodesandboxbase), [`InlineCodemodeSandboxOptions`](inline.md#symbol-inlinecodemodesandboxoptions).

## Symbol `InlineCodemodeSandboxOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/executors/inline.ts#L8).

```ts
export interface InlineCodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	wasm: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	interruptBudget?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `wasm` | [Source](../../../../../packages/codemode/src/executors/inline.ts#L9) |
| `interruptBudget` | [Source](../../../../../packages/codemode/src/executors/inline.ts#L10) |

Referenced declarations: [`CodemodeSandboxBaseOptions`](../sandbox/sandbox-types.md#symbol-codemodesandboxbaseoptions), [`CodemodeWasmModule`](../sandbox/load-wasm.md#symbol-codemodewasmmodule).
