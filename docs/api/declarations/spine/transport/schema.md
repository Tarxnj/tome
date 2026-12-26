# packages/spine/src/transport/schema.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/schema.ts`](../../../../../packages/spine/src/transport/schema.ts).

## Symbol `SchemaResult`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/schema.ts#L46).

```ts
type SchemaResult<Value> = {
	success: true;
	data: Value;
} | {
	success: false;
	data?: never;
	error: Error;
};
```

## Symbol `readSchema`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/schema.ts#L62).

```ts
export declare function readSchema<S extends TSchema>(schema: TOptional<S>, input: unknown): Static<S> | undefined;

export declare function readSchema<S extends TSchema>(schema: S, input: unknown): Static<S>;
```

## Symbol `trySchema`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/schema.ts#L48).

```ts
export declare function trySchema<S extends TSchema>(schema: TOptional<S>, input: unknown): SchemaResult<Static<S> | undefined>;

export declare function trySchema<S extends TSchema>(schema: S, input: unknown): SchemaResult<Static<S>>;
```

Referenced declarations: [`SchemaResult`](schema.md#symbol-schemaresult).
