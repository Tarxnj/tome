# packages/spine/src/protocol.ts

[API index](../../README.md)

Source: [`packages/spine/src/protocol.ts`](../../../../packages/spine/src/protocol.ts).

## Symbol `ModuleAction`

Kind: value.

[Source declaration](../../../../packages/spine/src/protocol.ts#L4).

```ts
declare const ModuleAction: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;

export type ModuleAction = Static<typeof ModuleAction>;
```

## Symbol `ModuleChange`

Kind: value.

[Source declaration](../../../../packages/spine/src/protocol.ts#L7).

```ts
declare const ModuleChange: Type.TObject<{
	number: Type.TInteger;
	at: Type.TInteger;
	action: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;
	outcome: Type.TEnum<["applied", "failed"]>;
	revision: Type.TOptional<Type.TString>;
	version: Type.TOptional<Type.TString>;
	reason: Type.TOptional<Type.TString>;
}>;

export type ModuleChange = Static<typeof ModuleChange>;
```

## Symbol `ModuleRevision`

Kind: value.

[Source declaration](../../../../packages/spine/src/protocol.ts#L6).

```ts
declare const ModuleRevision: Type.TString;
```

## Symbol `decodeEvent`

Kind: function.

[Source declaration](../../../../packages/spine/src/protocol.ts#L19).

```ts
export declare function decodeEvent<S extends TSchema>(schema: S, data: unknown): Static<S> | undefined;
```

## Symbol `successResponse`

Kind: value.

[Source declaration](../../../../packages/spine/src/protocol.ts#L30).

```ts
declare const successResponse: Type.TObject<{
	ok: Type.TLiteral<true>;
}>;
```
