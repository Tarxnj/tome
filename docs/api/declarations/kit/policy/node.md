# packages/kit/src/policy/node.ts

[API index](../../../README.md)

Source: [`packages/kit/src/policy/node.ts`](../../../../../packages/kit/src/policy/node.ts).

## Symbol `PolicyFile`

Kind: class.

[Source declaration](../../../../../packages/kit/src/policy/node.ts#L8).

```ts
export declare class PolicyFile<T> {
	readonly path: string;
	readonly parse: (input: unknown) => T;
	readonly pollMs: number;
	constructor(path: string, parse: (input: unknown) => T, pollMs?: number);
	/** The last accepted document. A missing or damaged replacement never removes its locks. */
	read(): T;
	get state(): PolicyFileState;
	/** Accept a complete replacement or retain the last accepted document and report the failure. */
	reload(): PolicyFileState;
	/** Observe accepted documents and reload failures. The caller owns polling and cleanup. */
	subscribe(listener: () => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../../packages/kit/src/policy/node.ts#L15) |
| `parse` | [Source](../../../../../packages/kit/src/policy/node.ts#L16) |
| `pollMs` | [Source](../../../../../packages/kit/src/policy/node.ts#L17) |
| `constructor` | [Source](../../../../../packages/kit/src/policy/node.ts#L18) |
| `read` | [Source](../../../../../packages/kit/src/policy/node.ts#L45) |
| `state` | [Source](../../../../../packages/kit/src/policy/node.ts#L50) |
| `reload` | [Source](../../../../../packages/kit/src/policy/node.ts#L55) |
| `subscribe` | [Source](../../../../../packages/kit/src/policy/node.ts#L76) |

Referenced declarations: [`PolicyFileState`](node.md#symbol-policyfilestate).

## Symbol `PolicyFileState`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/node.ts#L5).

```ts
export type PolicyFileState = {
	readonly status: "current";
} | {
	readonly status: "stale";
	readonly error: string;
};
```
