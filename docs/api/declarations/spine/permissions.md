# packages/spine/src/permissions.ts

[API index](../../README.md)

Source: [`packages/spine/src/permissions.ts`](../../../../packages/spine/src/permissions.ts).

## Symbol `ResourceRegistry`

Kind: type.

[Source declaration](../../../../packages/spine/src/permissions.ts#L26).

```ts
export type ResourceRegistry<Transaction> = ReadonlyMap<string, {
	api: SharedResources<Transaction>;
	instance: string;
}>;
```

Referenced declarations: [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `SharedItem`

Kind: type.

[Source declaration](../../../../packages/spine/src/permissions.ts#L4).

```ts
export type SharedItem = {
	id: string;
	title: string;
	actions?: readonly {
		id: string;
		label: string;
		apply(text: string, actor: {
			member: string;
			channel: string;
			id: string;
		}): string;
	}[];
} & ({
	kind?: "text";
	readOnly?: boolean;
} | {
	kind: "json";
	schema: TSchema;
	readOnly?: boolean;
} | {
	kind: "download";
	filename: string;
});
```

## Symbol `SharedResources`

Kind: interface.

[Source declaration](../../../../packages/spine/src/permissions.ts#L19).

```ts
export interface SharedResources<Transaction> {
	list(tx: Transaction, channel: string): Promise<readonly SharedItem[]>;
	read(tx: Transaction, channel: string, id: string): Promise<string | Uint8Array>;
	write?(tx: Transaction, channel: string, id: string, text: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `list` | [Source](../../../../packages/spine/src/permissions.ts#L20) |
| `read` | [Source](../../../../packages/spine/src/permissions.ts#L21) |
| `write` | [Source](../../../../packages/spine/src/permissions.ts#L22) |

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).

## Symbol `canEditResource`

Kind: function.

[Source declaration](../../../../packages/spine/src/permissions.ts#L60).

```ts
export declare function canEditResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `canGrantResource`

Kind: function.

[Source declaration](../../../../packages/spine/src/permissions.ts#L65).

```ts
export declare function canGrantResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem, access: "read" | "edit" | "blocked", actions?: readonly string[]): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `listResources`

Kind: function.

[Source declaration](../../../../packages/spine/src/permissions.ts#L34).

```ts
export declare function listResources<Transaction>(api: SharedResources<Transaction>, tx: Transaction, channel: string): Promise<readonly SharedItem[]>;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `resourceAccess`

Kind: function.

[Source declaration](../../../../packages/spine/src/permissions.ts#L78).

```ts
export declare function resourceAccess<Transaction>(api: SharedResources<Transaction>, item: SharedItem, grant: "read" | "edit", allowed?: readonly string[]): {
	access: "read" | "edit";
	actions?: {
		id: string;
		label: string;
	}[];
};
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `resourceActions`

Kind: function.

[Source declaration](../../../../packages/spine/src/permissions.ts#L55).

```ts
export declare function resourceActions(item: SharedItem): {
	id: string;
	label: string;
}[] | undefined;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).
