# packages/spine/src/transport/protocol.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/protocol.ts`](../../../../../packages/spine/src/transport/protocol.ts).

## Symbol `ModuleAction`

Kind: value.

[Source declaration](../../../../../packages/spine/src/transport/protocol.ts#L4).

```ts
declare const ModuleAction: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;

export type ModuleAction = Static<typeof ModuleAction>;
```

## Symbol `ModuleChange`

Kind: value.

[Source declaration](../../../../../packages/spine/src/transport/protocol.ts#L7).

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

[Source declaration](../../../../../packages/spine/src/transport/protocol.ts#L6).

```ts
declare const ModuleRevision: Type.TString;
```

## Symbol `successResponse`

Kind: value.

[Source declaration](../../../../../packages/spine/src/transport/protocol.ts#L18).

```ts
declare const successResponse: Type.TObject<{
	ok: Type.TLiteral<true>;
}>;
```
