# packages/kit/src/backup/store.ts

[API index](../../../README.md)

Source: [`packages/kit/src/backup/store.ts`](../../../../../packages/kit/src/backup/store.ts).

## Symbol `ReplicaObjectStore`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/backup/store.ts#L2).

```ts
export interface ReplicaObjectStore {
	/** Return immediate object names. Ignore objects outside this backup format. */
	list(signal?: AbortSignal): Promise<readonly string[]>;
	/** Return undefined only for a missing object. Enforce maxBytes before buffering its body. */
	read(name: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array | undefined>;
	/** Atomically create a complete object without replacing one. Return false if it already exists. */
	create(name: string, body: Uint8Array, signal?: AbortSignal): Promise<boolean>;
	/** Atomically copy a complete object without replacing one. Optional server-side optimization. */
	copy?(from: string, to: string, signal?: AbortSignal): Promise<boolean>;
	/** Remove one object. Removing a missing object succeeds. */
	remove(name: string, signal?: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `list` | [Source](../../../../../packages/kit/src/backup/store.ts#L4) |
| `read` | [Source](../../../../../packages/kit/src/backup/store.ts#L6) |
| `create` | [Source](../../../../../packages/kit/src/backup/store.ts#L8) |
| `copy` | [Source](../../../../../packages/kit/src/backup/store.ts#L10) |
| `remove` | [Source](../../../../../packages/kit/src/backup/store.ts#L12) |
