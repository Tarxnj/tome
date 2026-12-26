# typebox/build/type/types/call.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/call.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Call`

Kind: function.

```ts
export declare function Call<Target extends TSchema, Arguments extends TSchema[]>(target: Target, arguments_: [...Arguments]): TCallInstantiate<{}, TState<[], []>, Target, Arguments>;
```

## Symbol `IsCall`

Kind: function.

```ts
export declare function IsCall(value: unknown): value is TCall;
```

## Symbol `TCall`

Kind: interface.

```ts
export interface TCall<Target extends TSchema = TSchema, Arguments extends TSchema[] = TSchema[]> extends TSchema {
	'~kind': 'Call';
	type: 'call';
	target: Target;
	arguments: Arguments;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `target` | Included above |
| `arguments` | Included above |
