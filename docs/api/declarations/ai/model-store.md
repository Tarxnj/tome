# packages/ai/src/model-store.ts

[API index](../../README.md)

Source: [`packages/ai/src/model-store.ts`](../../../../packages/ai/src/model-store.ts).

## Symbol `InMemoryModelsStore`

Kind: class.

[Source declaration](../../../../packages/ai/src/model-store.ts#L17).

```ts
export declare class InMemoryModelsStore implements ModelsStore {
	read(providerId: string, options?: ModelsStoreOperationOptions): Promise<ModelsStoreEntry | undefined>;
	write(providerId: string, entry: ModelsStoreEntry, options?: ModelsStoreOperationOptions): Promise<void>;
	delete(providerId: string, options?: ModelsStoreOperationOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../packages/ai/src/model-store.ts#L19) |
| `write` | [Source](../../../../packages/ai/src/model-store.ts#L24) |
| `delete` | [Source](../../../../packages/ai/src/model-store.ts#L28) |

Referenced declarations: [`ModelsStore`](model-store.md#symbol-modelsstore), [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry), [`ModelsStoreOperationOptions`](model-store.md#symbol-modelsstoreoperationoptions).

## Symbol `ModelsStore`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L12).

```ts
export interface ModelsStore {
	read(providerId: string, options?: ModelsStoreOperationOptions): Promise<ModelsStoreEntry | undefined>;
	write(providerId: string, entry: ModelsStoreEntry, options?: ModelsStoreOperationOptions): Promise<void>;
	delete(providerId: string, options?: ModelsStoreOperationOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../packages/ai/src/model-store.ts#L13) |
| `write` | [Source](../../../../packages/ai/src/model-store.ts#L14) |
| `delete` | [Source](../../../../packages/ai/src/model-store.ts#L15) |

Referenced declarations: [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry), [`ModelsStoreOperationOptions`](model-store.md#symbol-modelsstoreoperationoptions).

## Symbol `ModelsStoreEntry`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L2).

```ts
export interface ModelsStoreEntry {
	models: readonly AnyModel[];
	recommendedModel?: string | null;
	lastModified?: number;
	checkedAt?: number;
	etag?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `models` | [Source](../../../../packages/ai/src/model-store.ts#L3) |
| `recommendedModel` | [Source](../../../../packages/ai/src/model-store.ts#L4) |
| `lastModified` | [Source](../../../../packages/ai/src/model-store.ts#L5) |
| `checkedAt` | [Source](../../../../packages/ai/src/model-store.ts#L6) |
| `etag` | [Source](../../../../packages/ai/src/model-store.ts#L7) |

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel).

## Symbol `ModelsStoreOperationOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L9).

```ts
export interface ModelsStoreOperationOptions {
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../packages/ai/src/model-store.ts#L10) |
