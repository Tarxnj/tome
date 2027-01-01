# packages/kit/src/objects/service.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/service.ts`](../../../../../packages/kit/src/objects/service.ts).

## Symbol `Answer`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L30).

```ts
type Answer<T> = T | Promise<T>;
```

## Symbol `BoundObject`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L76).

```ts
export interface BoundObject {
	read(signal: AbortSignal): Promise<unknown>;
	change(input: unknown, signal: AbortSignal): Promise<unknown>;
	readMember?(member: ObjectMember, signal: AbortSignal, lifetime?: AbortSignal): Promise<unknown>;
	listen?(member: ObjectMember, emit: (value: unknown) => void, signal: AbortSignal): Promise<() => void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/kit/src/objects/service.ts#L77) |
| `change` | [Source](../../../../../packages/kit/src/objects/service.ts#L78) |
| `readMember` | [Source](../../../../../packages/kit/src/objects/service.ts#L79) |
| `listen` | [Source](../../../../../packages/kit/src/objects/service.ts#L80) |
| `close` | [Source](../../../../../packages/kit/src/objects/service.ts#L81) |

Referenced declarations: [`ObjectMember`](contract.md#symbol-objectmember).

## Symbol `ObjectContext`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L31).

```ts
export type ObjectContext<C extends ObjectContract, Principal> = {
	readonly principal: Principal;
	readonly key: Static<C["key"]>;
	readonly signal: AbortSignal;
};
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectInstance`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L37).

```ts
export interface ObjectInstance<C extends ObjectContract> {
	read(signal: AbortSignal): Answer<Static<C["view"]>>;
	readonly methods: {
		[M in MethodName<C>]: (input: MethodInput<C, M>, signal: AbortSignal) => Answer<MethodResult<C, M>>;
	};
	readonly fields?: {
		[N in MemberName<C, "fields">]: (signal: AbortSignal) => Answer<MemberValue<C, "fields", N>>;
	};
	readonly keyed?: {
		[N in MemberName<C, "keyed">]: (key: MemberInput<C, "keyed", N>, signal: AbortSignal) => Answer<MemberValue<C, "keyed", N>>;
	};
	readonly queries?: {
		[N in MemberName<C, "queries">]: (input: MemberInput<C, "queries", N>, signal: AbortSignal) => Answer<MemberValue<C, "queries", N>>;
	};
	readonly events?: {
		[N in MemberName<C, "events">]: (emit: (value: MemberValue<C, "events", N>) => void, signal: AbortSignal) => Answer<() => void>;
	};
	close?(): Answer<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/kit/src/objects/service.ts#L38) |
| `methods` | [Source](../../../../../packages/kit/src/objects/service.ts#L39) |
| `fields` | [Source](../../../../../packages/kit/src/objects/service.ts#L42) |
| `keyed` | [Source](../../../../../packages/kit/src/objects/service.ts#L45) |
| `queries` | [Source](../../../../../packages/kit/src/objects/service.ts#L51) |
| `events` | [Source](../../../../../packages/kit/src/objects/service.ts#L57) |
| `close` | [Source](../../../../../packages/kit/src/objects/service.ts#L63) |

Referenced declarations: [`Answer`](service.md#symbol-answer), [`MemberInput`](contract.md#symbol-memberinput), [`MemberName`](contract.md#symbol-membername), [`MemberValue`](contract.md#symbol-membervalue), [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectProvider`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L66).

```ts
export interface ObjectProvider<C extends ObjectContract, Principal> {
	/** Check the current principal before opening and before and after each read or call. */
	allow(access: ObjectContext<C, Principal> & {
		readonly action: "read" | MethodName<C>;
		readonly member?: ObjectMember;
	}): Answer<boolean>;
	readonly permissions?: ObjectPermissions<C, Principal>;
	/** One activation per key on an authenticated connection. Store persistent data outside the activation. */
	open(context: ObjectContext<C, Principal> & {
		invalidate(member?: ObjectMember): void;
	}): Answer<ObjectInstance<C>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `allow` | [Source](../../../../../packages/kit/src/objects/service.ts#L68) |
| `permissions` | [Source](../../../../../packages/kit/src/objects/service.ts#L71) |
| `open` | [Source](../../../../../packages/kit/src/objects/service.ts#L73) |

Referenced declarations: [`Answer`](service.md#symbol-answer), [`MethodName`](contract.md#symbol-methodname), [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectInstance`](service.md#symbol-objectinstance), [`ObjectMember`](contract.md#symbol-objectmember), [`ObjectPermissions`](permissions.md#symbol-objectpermissions).

## Symbol `ObjectReaders`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L408).

```ts
export type ObjectReaders<C extends ObjectContract> = Pick<ObjectInstance<C>, "fields" | "keyed" | "queries">;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectInstance`](service.md#symbol-objectinstance).

## Symbol `ObjectService`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L87).

```ts
export interface ObjectService<Principal, C extends ObjectContract = ObjectContract> {
	readonly contract: C;
	/** Accepted older contracts use the same domain service and current authorization. */
	readonly versions?: readonly ObjectService<Principal>[];
	/** Project the current authorized binding for transports that already resolved the object's key. */
	adaptBinding?(current: BoundObject): BoundObject;
	identify?(key: unknown): string;
	canRead(principal: Principal, key: unknown, signal: AbortSignal): Promise<boolean>;
	canMember?(principal: Principal, key: unknown, member: ObjectMember, signal: AbortSignal): Promise<boolean>;
	bind(principal: Principal, key: unknown, invalidate: (member?: ObjectMember) => void, revoke?: () => void, suspend?: SuspendObject): BoundObject;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `contract` | [Source](../../../../../packages/kit/src/objects/service.ts#L88) |
| `versions` | [Source](../../../../../packages/kit/src/objects/service.ts#L90) |
| `adaptBinding` | [Source](../../../../../packages/kit/src/objects/service.ts#L92) |
| `identify` | [Source](../../../../../packages/kit/src/objects/service.ts#L93) |
| `canRead` | [Source](../../../../../packages/kit/src/objects/service.ts#L94) |
| `canMember` | [Source](../../../../../packages/kit/src/objects/service.ts#L95) |
| `bind` | [Source](../../../../../packages/kit/src/objects/service.ts#L96) |

Referenced declarations: [`BoundObject`](service.md#symbol-boundobject), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectMember`](contract.md#symbol-objectmember), [`SuspendObject`](service.md#symbol-suspendobject).

## Symbol `ObjectUnavailable`

Kind: class.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L105).

```ts
export declare class ObjectUnavailable extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/objects/service.ts#L106) |

## Symbol `SuspendObject`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L85).

```ts
export type SuspendObject = (wait: (settle: (available: boolean) => void) => () => void) => void;
```

## Symbol `provideObject`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/service.ts#L172).

```ts
export declare function provideObject<C extends ObjectContract, Principal>(contract: C, provider: ObjectProvider<C, Principal>): ObjectService<Principal, C>;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectProvider`](service.md#symbol-objectprovider), [`ObjectService`](service.md#symbol-objectservice).
