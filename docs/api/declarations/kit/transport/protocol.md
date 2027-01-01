# packages/kit/src/transport/protocol.ts

[API index](../../../README.md)

Source: [`packages/kit/src/transport/protocol.ts`](../../../../../packages/kit/src/transport/protocol.ts).

## Symbol `LoadedModule`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L8).

```ts
declare const LoadedModule: Type.TObject<{
	id: Type.TString;
	revision: Type.TString;
}>;

export type LoadedModule = Static<typeof LoadedModule>;
```

## Symbol `ModuleAction`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L4).

```ts
declare const ModuleAction: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;

export type ModuleAction = Static<typeof ModuleAction>;
```

## Symbol `ModuleChange`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L25).

```ts
declare const ModuleChange: Type.TObject<{
	number: Type.TInteger;
	at: Type.TInteger;
	action: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;
	outcome: Type.TEnum<["applied", "failed"]>;
	revision: Type.TOptional<Type.TString>;
	version: Type.TOptional<Type.TString>;
	failure: Type.TOptional<Type.TEnum<["source", "stale", "validation", "activation", "save"]>>;
	reason: Type.TOptional<Type.TString>;
}>;

export type ModuleChange = Static<typeof ModuleChange>;
```

## Symbol `ModuleFailure`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L23).

```ts
declare const ModuleFailure: Type.TEnum<["source", "stale", "validation", "activation", "save"]>;

export type ModuleFailure = Static<typeof ModuleFailure>;
```

## Symbol `ModuleRequest`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L13).

```ts
declare const ModuleRequest: Type.TObject<{
	id: Type.TString;
	action: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;
	sourceRevision: Type.TOptional<Type.TString>;
	lastChange: Type.TOptional<Type.TInteger>;
}>;

export type ModuleRequest = Static<typeof ModuleRequest>;
```

## Symbol `ModuleRevision`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L6).

```ts
declare const ModuleRevision: Type.TString;
```

## Symbol `ProcessSample`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L45).

```ts
declare const ProcessSample: Type.TObject<{
	pid: Type.TInteger;
	rss: Type.TInteger;
	heap: Type.TInteger;
	cpuMs: Type.TInteger;
	uptimeMs: Type.TInteger;
	heapTotal: Type.TOptional<Type.TInteger>;
	external: Type.TOptional<Type.TInteger>;
	node: Type.TOptional<Type.TString>;
	platform: Type.TOptional<Type.TString>;
	arch: Type.TOptional<Type.TString>;
}>;

export type ProcessSample = Static<typeof ProcessSample>;
```

## Symbol `ProcessTotals`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L40).

```ts
declare const ProcessTotals: Type.TObject<{
	pid: Type.TInteger;
	rss: Type.TInteger;
	heap: Type.TInteger;
	cpuMs: Type.TInteger;
	uptimeMs: Type.TInteger;
}>;
```

## Symbol `SessionInfo`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L57).

```ts
declare const SessionInfo: Type.TObject<{
	id: Type.TInteger;
	phase: Type.TEnum<["queued", "starting", "running", "idle", "stopping", "recovering"]>;
	since: Type.TInteger;
	sample: Type.TOptional<Type.TObject<{
		pid: Type.TInteger;
		rss: Type.TInteger;
		heap: Type.TInteger;
		cpuMs: Type.TInteger;
		uptimeMs: Type.TInteger;
		heapTotal: Type.TOptional<Type.TInteger>;
		external: Type.TOptional<Type.TInteger>;
		node: Type.TOptional<Type.TString>;
		platform: Type.TOptional<Type.TString>;
		arch: Type.TOptional<Type.TString>;
	}>>;
}>;
```

## Symbol `SessionReport`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L66).

```ts
declare const SessionReport: Type.TObject<{
	capacity: Type.TInteger;
	updating: Type.TBoolean;
	workers: Type.TArray<Type.TObject<{
		id: Type.TInteger;
		phase: Type.TEnum<["queued", "starting", "running", "idle", "stopping", "recovering"]>;
		since: Type.TInteger;
		sample: Type.TOptional<Type.TObject<{
			pid: Type.TInteger;
			rss: Type.TInteger;
			heap: Type.TInteger;
			cpuMs: Type.TInteger;
			uptimeMs: Type.TInteger;
			heapTotal: Type.TOptional<Type.TInteger>;
			external: Type.TOptional<Type.TInteger>;
			node: Type.TOptional<Type.TString>;
			platform: Type.TOptional<Type.TString>;
			arch: Type.TOptional<Type.TString>;
		}>>;
	}>>;
}>;

export type SessionReport = Static<typeof SessionReport>;
```

## Symbol `successResponse`

Kind: value.

[Source declaration](../../../../../packages/kit/src/transport/protocol.ts#L37).

```ts
declare const successResponse: Type.TObject<{
	ok: Type.TLiteral<true>;
}>;
```
