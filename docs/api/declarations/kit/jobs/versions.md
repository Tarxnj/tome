# packages/kit/src/jobs/versions.ts

[API index](../../../README.md)

Source: [`packages/kit/src/jobs/versions.ts`](../../../../../packages/kit/src/jobs/versions.ts).

## Symbol `JobUpgrade`

Kind: type.

[Source declaration](../../../../../packages/kit/src/jobs/versions.ts#L10).

```ts
export type JobUpgrade<Before extends JobContract, After extends JobContract> = {
	readonly [K in "request" | "result" | "progress" | "input"]?: (value: Static<Before[K]>) => Static<After[K]>;
};
```

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract).

## Symbol `JobVersionCount`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/jobs/versions.ts#L14).

```ts
export interface JobVersionCount {
	readonly version: number;
	readonly status: JobStatus;
	readonly count: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `version` | [Source](../../../../../packages/kit/src/jobs/versions.ts#L15) |
| `status` | [Source](../../../../../packages/kit/src/jobs/versions.ts#L16) |
| `count` | [Source](../../../../../packages/kit/src/jobs/versions.ts#L17) |

Referenced declarations: [`JobStatus`](store.md#symbol-jobstatus).
