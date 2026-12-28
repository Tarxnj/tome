# packages/spine/src/host/modules.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/modules.ts`](../../../../../packages/spine/src/host/modules.ts).

## Symbol `ModuleRollout`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/modules.ts#L8).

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
| `store` | [Source](../../../../../packages/spine/src/host/modules.ts#L9) |
| `source` | [Source](../../../../../packages/spine/src/host/modules.ts#L10) |
| `current` | [Source](../../../../../packages/spine/src/host/modules.ts#L11) |
| `check` | [Source](../../../../../packages/spine/src/host/modules.ts#L13) |
| `prepare` | [Source](../../../../../packages/spine/src/host/modules.ts#L15) |
| `activate` | [Source](../../../../../packages/spine/src/host/modules.ts#L17) |

Referenced declarations: [`ModuleSelection`](revision-store.md#symbol-moduleselection), [`ModuleSource`](module-source.md#symbol-modulesource), [`RevisionStore`](revision-store.md#symbol-revisionstore).

## Symbol `applyModule`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/modules.ts#L93).

```ts
export declare function applyModule<T extends ModuleSelection>(change: ModuleRequest, rollout: ModuleRollout<T>): Promise<T>;
```

Referenced declarations: [`ModuleRequest`](../transport/protocol.md#symbol-modulerequest), [`ModuleRollout`](modules.md#symbol-modulerollout), [`ModuleSelection`](revision-store.md#symbol-moduleselection).

## Symbol `restoreModule`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/modules.ts#L23).

```ts
export declare function restoreModule(store: RevisionStore, id: string, source: ModuleSource): ModuleSelection;
```

Referenced declarations: [`ModuleSelection`](revision-store.md#symbol-moduleselection), [`ModuleSource`](module-source.md#symbol-modulesource), [`RevisionStore`](revision-store.md#symbol-revisionstore).
