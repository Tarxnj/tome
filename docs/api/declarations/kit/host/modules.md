# packages/kit/src/host/modules.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/modules.ts`](../../../../../packages/kit/src/host/modules.ts).

## Symbol `ModuleRollout`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/modules.ts#L11).

```ts
export interface ModuleRollout<T extends ModuleSelection> {
	readonly store: RevisionStore;
	readonly source: ModuleSource;
	readonly current: T;
	/** Recheck authority immediately before staging, validating and persisting. */
	check?(): void;
	/** Prepare the new service using the selected bytes. Never edit the current service. */
	prepare?(candidate: T): Promise<void>;
	/** Call publish once, synchronously with the handoff to the new service. */
	activate(candidate: T, publish: () => void): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `store` | [Source](../../../../../packages/kit/src/host/modules.ts#L12) |
| `source` | [Source](../../../../../packages/kit/src/host/modules.ts#L13) |
| `current` | [Source](../../../../../packages/kit/src/host/modules.ts#L14) |
| `check` | [Source](../../../../../packages/kit/src/host/modules.ts#L16) |
| `prepare` | [Source](../../../../../packages/kit/src/host/modules.ts#L18) |
| `activate` | [Source](../../../../../packages/kit/src/host/modules.ts#L20) |

Referenced declarations: [`ModuleSelection`](revision-store.md#symbol-moduleselection), [`ModuleSource`](module-source.md#symbol-modulesource), [`RevisionStore`](revision-store.md#symbol-revisionstore).

## Symbol `applyModule`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/modules.ts#L100).

```ts
export declare function applyModule<T extends ModuleSelection>(change: ModuleRequest, rollout: ModuleRollout<T>): Promise<T>;
```

Referenced declarations: [`ModuleRequest`](../transport/protocol.md#symbol-modulerequest), [`ModuleRollout`](modules.md#symbol-modulerollout), [`ModuleSelection`](revision-store.md#symbol-moduleselection).

## Symbol `restoreModule`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/modules.ts#L26).

```ts
export declare function restoreModule(store: RevisionStore, id: string, source: ModuleSource): ModuleSelection;
```

Referenced declarations: [`ModuleSelection`](revision-store.md#symbol-moduleselection), [`ModuleSource`](module-source.md#symbol-modulesource), [`RevisionStore`](revision-store.md#symbol-revisionstore).
