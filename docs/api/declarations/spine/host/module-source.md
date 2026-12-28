# packages/spine/src/host/module-source.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/module-source.ts`](../../../../../packages/spine/src/host/module-source.ts).

## Symbol `ModuleSource`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/module-source.ts#L138).

```ts
export declare class ModuleSource {
	readonly path: string;
	readonly typescript: boolean;
	constructor(path: string, options?: {
		imports?: Readonly<Record<string, string>>;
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
| `path` | [Source](../../../../../packages/spine/src/host/module-source.ts#L139) |
| `typescript` | [Source](../../../../../packages/spine/src/host/module-source.ts#L140) |
| `constructor` | [Source](../../../../../packages/spine/src/host/module-source.ts#L147) |
| `restore` | [Source](../../../../../packages/spine/src/host/module-source.ts#L154) |
| `inspect` | [Source](../../../../../packages/spine/src/host/module-source.ts#L193) |
| `read` | [Source](../../../../../packages/spine/src/host/module-source.ts#L213) |

Referenced declarations: [`BuildInputs`](revision-store.md#symbol-buildinputs).

## Symbol `ModuleSourceChanged`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/module-source.ts#L7).

```ts
export declare class ModuleSourceChanged extends Error {
}
```
