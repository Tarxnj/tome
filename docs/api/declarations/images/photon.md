# packages/images/src/photon.ts

[API index](../../README.md)

Source: [`packages/images/src/photon.ts`](../../../../packages/images/src/photon.ts).

## Symbol `CompiledWasmModule`

Kind: type.

[Source declaration](../../../../packages/images/src/photon.ts#L102).

```ts
type CompiledWasmModule = typeof globalThis extends {
	WebAssembly: {
		Module: {
			prototype: infer Module;
		};
	};
} ? Module : never;
```

## Symbol `createPhotonImages`

Kind: function.

[Source declaration](../../../../packages/images/src/photon.ts#L106).

```ts
export declare function createPhotonImages(wasm: ArrayBuffer | ArrayBufferView<ArrayBuffer> | CompiledWasmModule): ImageProcessor;
```

Referenced declarations: [`CompiledWasmModule`](photon.md#symbol-compiledwasmmodule), [`ImageProcessor`](processor.md#symbol-imageprocessor).
