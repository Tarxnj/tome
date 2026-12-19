# typebox/build/type/script/script.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/script/script.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Script`

Kind: function.

```ts
export declare function Script<Script extends string>(input: Script): TScript<{}, Script>;

export declare function Script<Context extends TProperties, Script extends string>(context: Context, input: Script): TScript<Context, Script>;

export declare function Script<Script extends string>(input: Script, options: TScriptOptions): TScript<{}, Script>;

export declare function Script<Context extends TProperties, Script extends string>(context: Context, input: Script, options: TScriptOptions): TScript<Context, Script>;
```

## Symbol `TScript`

Kind: type.

```ts
export type TScript<Context extends TProperties, Input extends string> = (Parser.TScript<Input> extends [infer Type extends TSchema, string] ? TInstantiateType<Context, TState<[], []>, Type> : TNever);
```
