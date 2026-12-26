# packages/mcp/src/list-changes.ts

[API index](../../README.md)

Source: [`packages/mcp/src/list-changes.ts`](../../../../packages/mcp/src/list-changes.ts).

## Symbol `McpCatalog`

Kind: type.

[Source declaration](../../../../packages/mcp/src/list-changes.ts#L9).

```ts
export type McpCatalog = (typeof filters)[keyof typeof filters][1];
```

Referenced declarations: [`filters`](list-changes.md#symbol-filters).

## Symbol `filters`

Kind: value.

[Source declaration](../../../../packages/mcp/src/list-changes.ts#L4).

```ts
declare const filters: {
	readonly "notifications/tools/list_changed": readonly ["toolsListChanged", "tools"];
	readonly "notifications/prompts/list_changed": readonly ["promptsListChanged", "prompts"];
	readonly "notifications/resources/list_changed": readonly ["resourcesListChanged", "resources"];
};
```
