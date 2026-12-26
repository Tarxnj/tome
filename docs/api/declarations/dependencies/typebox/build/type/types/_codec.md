# typebox/build/type/types/_codec.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/_codec.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Codec`

Kind: function.

```ts
export declare function Codec<Type extends TSchema>(type: Type): DecodeBuilder<Type, StaticDecode<Type>>;
```

## Symbol `Decode`

Kind: function.

```ts
export declare function Decode<Type extends TSchema, Callback extends TDecodeCallback<StaticDecode<Type>, unknown>>(type: Type, callback: Callback): TCodec<Type, ReturnType<Callback>>;
```

## Symbol `DecodeBuilder`

Kind: class.

```ts
export declare class DecodeBuilder<Type extends TSchema, Encoded extends unknown> {
	constructor(type: Type);
	Decode<Callback extends TDecodeCallback<Encoded, unknown>>(callback: Callback): EncodeBuilder<Type, Encoded, ReturnType<Callback>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | Included above |
| `Decode` | Included above |

## Symbol `Encode`

Kind: function.

```ts
export declare function Encode<Type extends TSchema>(type: Type, callback: TEncodeCallback<StaticDecode<Type>, unknown>): TCodec<Type, unknown>;
```

## Symbol `EncodeBuilder`

Kind: class.

```ts
export declare class EncodeBuilder<Type extends TSchema, Encoded extends unknown, Decoded extends unknown> {
	constructor(type: Type, decode: globalThis.Function);
	Encode(callback: TEncodeCallback<Encoded, Decoded>): TCodec<Type, Decoded>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | Included above |
| `Encode` | Included above |

## Symbol `IsCodec`

Kind: function.

```ts
export declare function IsCodec(value: unknown): value is TCodec;
```

## Symbol `TCodec`

Kind: type.

```ts
export type TCodec<Type extends TSchema = TSchema, Decoded extends unknown = unknown> = Type & {
	'~codec': {
		encode: TDecodeCallback<unknown, Decoded>;
		decode: TEncodeCallback<unknown, Decoded>;
	};
};
```
