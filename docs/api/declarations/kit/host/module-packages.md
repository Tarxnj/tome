# packages/kit/src/host/module-packages.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/module-packages.ts`](../../../../../packages/kit/src/host/module-packages.ts).

## Symbol `ModulePackages`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/module-packages.ts#L70).

<details>
<summary>Declaration</summary>

```ts
export declare class ModulePackages {
	constructor(dataDir: string, options?: {
		imports?: Readonly<Record<string, string>>;
	});
	/** Resolve host imports only while loading a trusted, verified entry by its exact file URL. */
	load<T>(path: string, read: (file: string) => Promise<T>): Promise<T>;
	stage(input: unknown, options?: {
		signal?: AbortSignal;
	}): Promise<PluginPackageReview>;
	/** Read the exact executable for owner review without evaluating it. */
	read(stage: string, revision: string): string;
	/** Record trust in the complete reviewed package and return a standalone module offer. */
	accept(stage: string, revision: string): {
		review: {
			stage: string;
			id: string;
			revision: string;
			moduleRevision: string;
			lockRevision: string;
			filesRevision: string;
			source: {
				kind: "npm";
				name: string;
				version: string;
				plugin?: string;
				registry?: string;
			} | {
				kind: "git";
				repository: string;
				plugin?: string;
				commit: string;
			};
			ref?: {
				kind: "branch" | "tag";
				name: string;
			};
			name: string;
			version: string;
			entry: string;
			dependencies: {
				path: string;
				name: string;
				version: string;
				integrity: string;
				optional: boolean;
			}[];
			skippedScripts: {
				package: string;
				names: string[];
			}[];
		};
		path: string;
	};
	/** Reject a broken catalog. Hosts with independent installed copies can report and skip damaged package files. */
	list(onUnavailable?: (id: string, name: string, cause: unknown) => void): {
		review: {
			stage: string;
			id: string;
			revision: string;
			moduleRevision: string;
			lockRevision: string;
			filesRevision: string;
			source: {
				kind: "npm";
				name: string;
				version: string;
				plugin?: string;
				registry?: string;
			} | {
				kind: "git";
				repository: string;
				plugin?: string;
				commit: string;
			};
			ref?: {
				kind: "branch" | "tag";
				name: string;
			};
			name: string;
			version: string;
			entry: string;
			dependencies: {
				path: string;
				name: string;
				version: string;
				integrity: string;
				optional: boolean;
			}[];
			skippedScripts: {
				package: string;
				names: string[];
			}[];
		};
		path: string;
	}[];
	/** Stop offering a reviewed package. The caller owns the independent installed selection. */
	forget(id: string): void;
	/** Clear abandoned staging folders during startup under the host's exclusive directory lock. */
	clearPending(): void;
	discard(stage: string): void;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L73) |
| `load` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L87) |
| `stage` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L189) |
| `read` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L336) |
| `accept` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L343) |
| `list` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L360) |
| `forget` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L394) |
| `clearPending` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L400) |
| `discard` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L404) |

Referenced declarations: [`PluginPackageReview`](package-types.md#symbol-pluginpackagereview).
