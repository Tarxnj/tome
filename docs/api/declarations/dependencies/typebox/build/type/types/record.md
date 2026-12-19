# typebox/build/type/types/record.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/record.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsRecord`

Kind: function.

```ts
export declare function IsRecord(value: unknown): value is TRecord;
```

## Symbol `Record`

Kind: function.

```ts
export declare function Record<Key extends TSchema, Value extends TSchema>(key: Key, value: Value, options?: TObjectOptions): TRecordAction<Key, Value>;
```

## Symbol `RecordKey`

Kind: function.

```ts
export declare function RecordKey<Type extends TRecord>(type: Type): TRecordKey<Type>;
```

## Symbol `RecordPattern`

Kind: function.

```ts
export declare function RecordPattern<Type extends TRecord>(type: Type): TRecordPattern<Type>;
```

## Symbol `RecordValue`

Kind: function.

```ts
export declare function RecordValue<Type extends TRecord>(type: Type): TRecordValue<Type>;
```

## Symbol `TRecord`

Kind: interface.

```ts
export interface TRecord<Key extends string = string, Value extends TSchema = TSchema> extends TSchema {
	'~kind': 'Record';
	type: 'object';
	patternProperties: {
		[_ in Key]: Value;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `patternProperties` | Included above |

## Symbol `TRecordKey`

Kind: type.

```ts
export type TRecordKey<Type extends TRecord, Pattern extends string = TRecordPattern<Type>, Result extends TSchema = TRecordPatternToType<Pattern>> = Result;
```

## Symbol `TRecordPattern`

Kind: type.

```ts
export type TRecordPattern<Type extends TRecord, Result extends string = Extract<keyof Type['patternProperties'], string>> = Result;
```

## Symbol `TRecordValue`

Kind: type.

```ts
export type TRecordValue<Type extends TRecord, Result extends TSchema = Type['patternProperties'][TRecordPattern<Type>]> = Result;
```
