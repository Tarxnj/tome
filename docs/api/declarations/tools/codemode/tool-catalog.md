# packages/tools/src/codemode/tool-catalog.ts

[API index](../../../README.md)

Source: [`packages/tools/src/codemode/tool-catalog.ts`](../../../../../packages/tools/src/codemode/tool-catalog.ts).

## Symbol `ApiCatalog`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L128).

```ts
type ApiCatalog = {
	readonly tools: readonly {
		readonly name: string;
		readonly jsName: string;
		readonly description: string;
		readonly hidden?: boolean;
	}[];
	readonly namespaces: readonly {
		readonly name: string;
		readonly tools: readonly string[];
		readonly description?: string;
		readonly instructions?: string;
		readonly pending?: boolean;
	}[];
};
```

## Symbol `DEFAULT_CODEMODE_INLINE_BUDGET`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L14).

```ts
declare const DEFAULT_CODEMODE_INLINE_BUDGET = 3000;
```

## Symbol `DiscoverySelector`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L123).

```ts
export type DiscoverySelector = string | {
	readonly namespace: string;
} | {
	readonly query: string;
	readonly namespace?: string;
	readonly limit?: number;
};
```

## Symbol `describeApi`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L174).

```ts
export declare function describeApi(catalog: ApiCatalog, ...selectors: readonly DiscoverySelector[]): string;
```

Referenced declarations: [`ApiCatalog`](tool-catalog.md#symbol-apicatalog), [`DiscoverySelector`](tool-catalog.md#symbol-discoveryselector).

## Symbol `discoveryCatalog`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L101).

```ts
export declare function discoveryCatalog(agent: Pick<ResolvedAgent, "callable" | "extensions">): {
	tools: {
		name: string;
		jsName: string;
		description: string;
		structured?: true;
		hidden?: true;
	}[];
	namespaces: {
		pending?: boolean;
		name: string;
		description: string;
		instructions?: string;
		tools: string[];
	}[];
};
```

Referenced declarations: [`ResolvedAgent`](../../agent/extensions/agent-extension.md#symbol-resolvedagent).

## Symbol `namespacesOf`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/tool-catalog.ts#L42).

```ts
export declare function namespacesOf(extensions: readonly Extension[]): ReadonlyMap<string, ToolNamespace>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ToolNamespace`](../../agent/tools/tool-execution.md#symbol-toolnamespace).
