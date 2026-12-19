# packages/codemode/src/worker-messages.ts

[API index](../../README.md)

Source: [`packages/codemode/src/worker-messages.ts`](../../../../packages/codemode/src/worker-messages.ts).

## Symbol `HostToWorkerMessage`

Kind: type.

[Source declaration](../../../../packages/codemode/src/worker-messages.ts#L27).

```ts
export type HostToWorkerMessage = {
	type: "result";
	id: number;
	ok: boolean;
	payload: string | undefined;
	seq?: number;
	now?: number;
	properties?: string;
};
```

## Symbol `ScriptErrorJson`

Kind: type.

[Source declaration](../../../../packages/codemode/src/worker-messages.ts#L18).

```ts
type ScriptErrorJson = string;
```

## Symbol `VmStartData`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/worker-messages.ts#L5).

```ts
export interface VmStartData {
	code: string;
	pendingNamespaces?: readonly string[];
	tools: {
		name: string;
		jsName: string;
		description: string;
	}[];
	globals: {
		name: string;
		spread: boolean;
	}[];
	memoryLimitBytes: number | undefined;
	store: Record<string, string>;
	deterministic?: {
		startedAt: number;
		seed: number;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/codemode/src/worker-messages.ts#L6) |
| `pendingNamespaces` | [Source](../../../../packages/codemode/src/worker-messages.ts#L7) |
| `tools` | [Source](../../../../packages/codemode/src/worker-messages.ts#L8) |
| `globals` | [Source](../../../../packages/codemode/src/worker-messages.ts#L9) |
| `memoryLimitBytes` | [Source](../../../../packages/codemode/src/worker-messages.ts#L10) |
| `store` | [Source](../../../../packages/codemode/src/worker-messages.ts#L11) |
| `deterministic` | [Source](../../../../packages/codemode/src/worker-messages.ts#L12) |

## Symbol `WorkerToHostMessage`

Kind: type.

[Source declaration](../../../../packages/codemode/src/worker-messages.ts#L19).

```ts
export type WorkerToHostMessage = {
	type: "call";
	id: number;
	target: "tool" | "global";
	name: string;
	args: string | undefined;
} | {
	type: "output";
	item: CodemodeOutputItem;
} | {
	type: "done";
	ok: true;
	value: string | undefined;
	writes: string;
	during?: CodemodeDuring;
} | {
	type: "done";
	ok: false;
	error: ScriptErrorJson;
	during?: CodemodeDuring;
} | {
	type: "crash";
	message: string;
} | {
	type: "started";
	fingerprint: string;
} | {
	type: "idle";
	seq: number;
	issued: number;
};
```

Referenced declarations: [`CodemodeDuring`](sandbox/sandbox-types.md#symbol-codemodeduring), [`CodemodeOutputItem`](sandbox/sandbox-types.md#symbol-codemodeoutputitem), [`ScriptErrorJson`](worker-messages.md#symbol-scripterrorjson).
