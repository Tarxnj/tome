# packages/kit/src/backup/webdav.ts

[API index](../../../README.md)

Source: [`packages/kit/src/backup/webdav.ts`](../../../../../packages/kit/src/backup/webdav.ts).

## Symbol `WebDavReplicaStore`

Kind: class.

[Source declaration](../../../../../packages/kit/src/backup/webdav.ts#L32).

```ts
export declare class WebDavReplicaStore implements ReplicaObjectStore {
	constructor(options: {
		url: string;
		username: string;
		password: string;
		ca?: string;
		timeoutMs?: number;
	});
	list(signal?: AbortSignal): Promise<string[]>;
	read(name: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer<ArrayBufferLike> | undefined>;
	create(name: string, body: Uint8Array, signal?: AbortSignal): Promise<boolean>;
	copy(from: string, to: string, signal?: AbortSignal): Promise<boolean>;
	remove(name: string, signal?: AbortSignal): Promise<void>;
	/** Check create-only writes, server-side copies and cleanup in the configured collection. */
	check(signal?: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L37) |
| `list` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L118) |
| `read` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L145) |
| `create` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L152) |
| `copy` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L159) |
| `remove` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L168) |
| `check` | [Source](../../../../../packages/kit/src/backup/webdav.ts#L174) |

Referenced declarations: [`ReplicaObjectStore`](store.md#symbol-replicaobjectstore).
