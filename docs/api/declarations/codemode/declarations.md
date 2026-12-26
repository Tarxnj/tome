# packages/codemode/src/declarations.ts

[API index](../../README.md)

Source: [`packages/codemode/src/declarations.ts`](../../../../packages/codemode/src/declarations.ts).

## Symbol `DEFAULT_INPUT_SCHEMA_MAX_CHARS`

Kind: value.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L6).

```ts
declare const DEFAULT_INPUT_SCHEMA_MAX_CHARS = 16000;
```

## Symbol `RenderDeclarationsOptions`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L7).

```ts
export interface RenderDeclarationsOptions {
	tools?: readonly CodemodeTool[];
	globals?: readonly CodemodeTool[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `tools` | [Source](../../../../packages/codemode/src/declarations.ts#L8) |
| `globals` | [Source](../../../../packages/codemode/src/declarations.ts#L9) |

Referenced declarations: [`CodemodeTool`](sandbox/sandbox-types.md#symbol-codemodetool).

## Symbol `renderDeclarations`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L240).

```ts
export declare function renderDeclarations(options: RenderDeclarationsOptions): string;
```

Referenced declarations: [`RenderDeclarationsOptions`](declarations.md#symbol-renderdeclarationsoptions).

## Symbol `renderToolOutputType`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L206).

```ts
export declare function renderToolOutputType(schema: CodemodeJsonSchema | undefined): string;
```

Referenced declarations: [`CodemodeJsonSchema`](sandbox/sandbox-types.md#symbol-codemodejsonschema).

## Symbol `renderToolSample`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L226).

```ts
export declare function renderToolSample(tool: Pick<CodemodeTool, "name" | "description" | "inputSchema" | "outputSchema">, options?: {
	inputMaxChars?: number;
}): string;
```

Referenced declarations: [`CodemodeTool`](sandbox/sandbox-types.md#symbol-codemodetool).

## Symbol `renderToolSignature`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L220).

```ts
export declare function renderToolSignature(tool: Pick<CodemodeTool, "name" | "inputSchema" | "outputSchema">, options?: {
	inputMaxChars?: number;
}): string;
```

Referenced declarations: [`CodemodeTool`](sandbox/sandbox-types.md#symbol-codemodetool).

## Symbol `resolveSchemaRef`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L78).

```ts
export declare function resolveSchemaRef(pointer: string, root: unknown): CodemodeJsonSchema | undefined;
```

Referenced declarations: [`CodemodeJsonSchema`](sandbox/sandbox-types.md#symbol-codemodejsonschema).

## Symbol `schemaToType`

Kind: function.

[Source declaration](../../../../packages/codemode/src/declarations.ts#L199).

```ts
export declare function schemaToType(schema: CodemodeJsonSchema, options?: {
	maxChars?: number;
}): string;
```

Referenced declarations: [`CodemodeJsonSchema`](sandbox/sandbox-types.md#symbol-codemodejsonschema).
