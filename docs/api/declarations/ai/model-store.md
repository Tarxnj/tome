# packages/ai/src/model-store.ts

[API index](../../README.md)

Source: [`packages/ai/src/model-store.ts`](../../../../packages/ai/src/model-store.ts).

## Symbol `InMemoryModelsStore`

Kind: class.

[Source declaration](../../../../packages/ai/src/model-store.ts#L16).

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
| `read` | [Source](../../../../packages/ai/src/model-store.ts#L18) |
| `write` | [Source](../../../../packages/ai/src/model-store.ts#L23) |
| `delete` | [Source](../../../../packages/ai/src/model-store.ts#L27) |

Referenced declarations: [`ModelsStore`](model-store.md#symbol-modelsstore), [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry), [`ModelsStoreOperationOptions`](model-store.md#symbol-modelsstoreoperationoptions).

## Symbol `ModelsStore`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L11).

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
| `read` | [Source](../../../../packages/ai/src/model-store.ts#L12) |
| `write` | [Source](../../../../packages/ai/src/model-store.ts#L13) |
| `delete` | [Source](../../../../packages/ai/src/model-store.ts#L14) |

Referenced declarations: [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry), [`ModelsStoreOperationOptions`](model-store.md#symbol-modelsstoreoperationoptions).

## Symbol `ModelsStoreEntry`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L2).

```ts
export interface ModelsStoreEntry {
	models: readonly AnyModel[];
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
| `lastModified` | [Source](../../../../packages/ai/src/model-store.ts#L4) |
| `checkedAt` | [Source](../../../../packages/ai/src/model-store.ts#L5) |
| `etag` | [Source](../../../../packages/ai/src/model-store.ts#L6) |

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel).

## Symbol `ModelsStoreOperationOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-store.ts#L8).

```ts
export interface ModelsStoreOperationOptions {
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../packages/ai/src/model-store.ts#L9) |
