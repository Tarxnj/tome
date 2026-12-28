# packages/spine/src/objects/client.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/client.ts`](../../../../../packages/spine/src/objects/client.ts).

## Symbol `LiveObject`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/client.ts#L23).

```ts
export interface LiveObject<C extends ObjectContract> extends ObjectView<C> {
	release(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `release` | [Source](../../../../../packages/spine/src/objects/client.ts#L24) |

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectView`](client.md#symbol-objectview).

## Symbol `ObjectView`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/client.ts#L19).

```ts
export interface ObjectView<C extends ObjectContract> extends ResourceView<Static<C["view"]>> {
	call<M extends MethodName<C>>(method: M, input: MethodInput<C, M>): Promise<MethodResult<C, M>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `call` | [Source](../../../../../packages/spine/src/objects/client.ts#L20) |

Referenced declarations: [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContract`](contract.md#symbol-objectcontract), [`ResourceView`](../client/resource-view.md#symbol-resourceview).

## Symbol `openHttpObject`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/client.ts#L143).

```ts
export declare function openHttpObject<C extends ObjectContract>(contract: C, request: (path: string, init?: RequestInit) => Promise<unknown>, path: string, options?: ResourceViewOptions): ObjectView<C>;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectView`](client.md#symbol-objectview), [`ResourceViewOptions`](../client/resource-view.md#symbol-resourceviewoptions).

## Symbol `openObject`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/client.ts#L93).

```ts
export declare function openObject<C extends ObjectContract>(link: ObjectLink, contract: C, key: Static<C["key"]>, options?: {
	signal?: AbortSignal;
}): Promise<LiveObject<C>>;
```

Referenced declarations: [`LiveObject`](client.md#symbol-liveobject), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink).
