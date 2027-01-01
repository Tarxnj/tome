# packages/ai/src/utils/tool-validation.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/tool-validation.ts`](../../../../../packages/ai/src/utils/tool-validation.ts).

## Symbol `InputValidator`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/tool-validation.ts#L485).

```ts
export type InputValidator<T> = {
	/** Check the original input strictly, even when read allows conversion. */
	check(value: unknown): value is T;
	/** Return a detached, validated value, or throw a field-level error. */
	read(value: unknown): T;
};
```

## Symbol `createInputValidator`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/tool-validation.ts#L494).

```ts
export declare function createInputValidator<const S extends object>(schema: S, options?: InputValidationOptions): InputValidator<Static<S>>;

export declare function createInputValidator(schema: object | boolean, options?: InputValidationOptions): InputValidator<unknown>;
```

Referenced declarations: [`InputValidationOptions`](../internal/input-draft.md#symbol-inputvalidationoptions), [`InputValidator`](tool-validation.md#symbol-inputvalidator).

## Symbol `validateToolArguments`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/tool-validation.ts#L434).

```ts
export declare function validateToolArguments(tool: Tool, call: ToolCall): Record<string, unknown>;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`ToolCall`](../message-types.md#symbol-toolcall).

## Symbol `validateToolCall`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/tool-validation.ts#L429).

```ts
export declare function validateToolCall(tools: Tool[], call: ToolCall): Record<string, unknown>;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`ToolCall`](../message-types.md#symbol-toolcall).
