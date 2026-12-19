# typebox/build/type/types/template_literal.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/template_literal.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsTemplateLiteral`

Kind: function.

```ts
export declare function IsTemplateLiteral(value: unknown): value is TTemplateLiteral;
```

## Symbol `TTemplateLiteral`

Kind: interface.

```ts
export interface TTemplateLiteral<Pattern extends string = string> extends TSchema {
	'~kind': 'TemplateLiteral';
	type: 'string';
	pattern: Pattern;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `pattern` | Included above |

## Symbol `TemplateLiteral`

Kind: function.

```ts
export declare function TemplateLiteral<Template extends string>(template: Template, options?: TSchemaOptions): TTemplateLiteralFromString<Template>;

export declare function TemplateLiteral<Types extends TSchema[]>(types: [...Types], options?: TSchemaOptions): TTemplateLiteralFromTypes<Types>;
```
