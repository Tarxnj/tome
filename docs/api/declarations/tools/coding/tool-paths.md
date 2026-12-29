# packages/tools/src/coding/tool-paths.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/tool-paths.ts`](../../../../../packages/tools/src/coding/tool-paths.ts).

## Symbol `FileToolOptions`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/tool-paths.ts#L4).

```ts
export interface FileToolOptions {
	readonly resolvePath?: (path: string, env: ExecutionEnv, context: Context) => string | Promise<string>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `resolvePath` | [Source](../../../../../packages/tools/src/coding/tool-paths.ts#L5) |

Referenced declarations: [`Context`](../../kit/context/index.md#symbol-context), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv).
