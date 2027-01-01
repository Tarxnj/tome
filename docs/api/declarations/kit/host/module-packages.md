# packages/kit/src/host/module-packages.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/module-packages.ts`](../../../../../packages/kit/src/host/module-packages.ts).

## Symbol `ModulePackages`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/module-packages.ts#L68).

<details>
<summary>Declaration</summary>

```ts
export declare class ModulePackages {
	constructor(dataDir: string, options?: {
		imports?: Readonly<Record<string, string>>;
	});
	/** Resolve host imports only while loading a trusted, verified entry by its exact file URL. */
	load<T>(path: string, read: (file: string) => Promise<T>): Promise<T>;
	/** Resolve the pinned dependency graph without loading any of the staged modules. The requested plugin is last. */
	stageGroup(input: unknown, options?: {
		signal?: AbortSignal;
		installed?: (id: string, name: string) => string | undefined;
	}): Promise<{
		stage: string;
		id: string;
		revision: string;
		moduleRevision: string;
		requiredPlugins?: {
			name: string;
			minimumVersion?: string;
			id: string;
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
		}[];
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
	}[]>;
	stage(input: unknown, options?: {
		signal?: AbortSignal;
	}): Promise<PluginPackageReview>;
	/** Read the exact executable for owner review without evaluating it. */
	read(stage: string, revision: string): string;
	/** Commit offers and their installed selections together. The publish callback must run synchronously under the host lock. */
	acceptGroup(reviews: readonly PluginPackageReview[], publish: (offers: readonly {
		review: PluginPackageReview;
		path: string;
	}[]) => void): void;
	/** Record trust in one complete reviewed package and return a standalone module offer. */
	accept(stage: string, revision: string): {
		review: {
			stage: string;
			id: string;
			revision: string;
			moduleRevision: string;
			requiredPlugins?: {
				name: string;
				minimumVersion?: string;
				id: string;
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
			}[];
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
	/** Compare the complete pin and reviewed files, ignoring the fresh staging directory. */
	matchesOffer(review: PluginPackageReview): boolean;
	/** Reject a broken catalog. Hosts with independent installed copies can report and skip damaged package files. */
	list(onUnavailable?: (id: string, name: string, cause: unknown) => void): {
		review: {
			stage: string;
			id: string;
			revision: string;
			moduleRevision: string;
			requiredPlugins?: {
				name: string;
				minimumVersion?: string;
				id: string;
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
			}[];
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
	/** Try every removal and report cleanup errors without masking the failure that caused the rollback. */
	discardGroup(stages: readonly Pick<PluginPackageReview, "stage">[]): void;
	discard(stage: string): void;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L71) |
| `load` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L85) |
| `stageGroup` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L178) |
| `stage` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L195) |
| `read` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L343) |
| `acceptGroup` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L350) |
| `accept` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L376) |
| `matchesOffer` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L404) |
| `list` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L421) |
| `forget` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L453) |
| `clearPending` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L459) |
| `discardGroup` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L465) |
| `discard` | [Source](../../../../../packages/kit/src/host/module-packages.ts#L475) |

Referenced declarations: [`PluginPackageReview`](package-types.md#symbol-pluginpackagereview).
