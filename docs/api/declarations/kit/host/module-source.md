# packages/kit/src/host/module-source.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/module-source.ts`](../../../../../packages/kit/src/host/module-source.ts).

## Symbol `ModuleSource`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/module-source.ts#L166).

```ts
export declare class ModuleSource {
	readonly path: string;
	readonly bundled: boolean;
	constructor(path: string, options?: {
		imports?: Readonly<Record<string, string>>;
		/** Exact static ES imports that the host supplies when loading the module. */
		hostImports?: readonly string[];
		/** Bundle every staged entry and confine its inputs to this directory, including .mjs files. */
		root?: string;
	});
	restore(path: string, build: BuildInputs): void;
	inspect(): Promise<{
		sourceRevision?: string;
		buildError?: string;
	}>;
	/** Verify that the prepared bytes match the revision the caller reviewed. */
	read(expectedRevision?: string): Promise<{
		source: string;
		build: undefined;
	} | {
		source: string;
		build: {
			hash: string;
			files: {
				path: string;
				hash: string;
			}[];
			context: string;
			directFiles: boolean;
		};
	}>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../../packages/kit/src/host/module-source.ts#L167) |
| `bundled` | [Source](../../../../../packages/kit/src/host/module-source.ts#L168) |
| `constructor` | [Source](../../../../../packages/kit/src/host/module-source.ts#L177) |
| `restore` | [Source](../../../../../packages/kit/src/host/module-source.ts#L195) |
| `inspect` | [Source](../../../../../packages/kit/src/host/module-source.ts#L243) |
| `read` | [Source](../../../../../packages/kit/src/host/module-source.ts#L263) |

Referenced declarations: [`BuildInputs`](revision-store.md#symbol-buildinputs).

## Symbol `ModuleSourceChanged`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/module-source.ts#L7).

```ts
export declare class ModuleSourceChanged extends Error {
}
```
