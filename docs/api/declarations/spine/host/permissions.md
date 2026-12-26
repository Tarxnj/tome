# packages/spine/src/host/permissions.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/permissions.ts`](../../../../../packages/spine/src/host/permissions.ts).

## Symbol `GrantKey`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L101).

```ts
export interface GrantKey {
	readonly channel: string;
	readonly member: string;
	readonly extension: string;
	readonly resource: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `channel` | [Source](../../../../../packages/spine/src/host/permissions.ts#L102) |
| `member` | [Source](../../../../../packages/spine/src/host/permissions.ts#L103) |
| `extension` | [Source](../../../../../packages/spine/src/host/permissions.ts#L104) |
| `resource` | [Source](../../../../../packages/spine/src/host/permissions.ts#L105) |

## Symbol `ResourceGrant`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L107).

```ts
export type ResourceGrant = {
	access: "read" | "blocked";
	actions?: never;
} | {
	access: "edit";
	actions?: readonly string[];
};
```

## Symbol `ResourceRegistry`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L28).

```ts
export type ResourceRegistry<Transaction> = ReadonlyMap<string, {
	api: SharedResources<Transaction>;
	instance: string;
}>;
```

Referenced declarations: [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `SharedItem`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L6).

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

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L21).

```ts
export interface SharedResources<Transaction> {
	list: (tx: Transaction, channel: string) => Promise<readonly SharedItem[]>;
	read: (tx: Transaction, channel: string, id: string) => Promise<string | Uint8Array>;
	write?: (tx: Transaction, channel: string, id: string, text: string) => Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `list` | [Source](../../../../../packages/spine/src/host/permissions.ts#L22) |
| `read` | [Source](../../../../../packages/spine/src/host/permissions.ts#L23) |
| `write` | [Source](../../../../../packages/spine/src/host/permissions.ts#L24) |

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).

## Symbol `canEditResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L71).

```ts
export declare function canEditResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `canGrantResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L76).

```ts
export declare function canGrantResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem, access: "read" | "edit" | "blocked", actions?: readonly string[]): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `grantActions`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L119).

```ts
export declare function grantActions(value: string | null): string[] | undefined;
```

## Symbol `listResources`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L38).

```ts
export declare function listResources<Transaction>(api: SharedResources<Transaction>, tx: Transaction, channel: string): Promise<readonly SharedItem[]>;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `resourceAccess`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L89).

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

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L66).

```ts
export declare function resourceActions(item: SharedItem): {
	id: string;
	label: string;
}[] | undefined;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).

## Symbol `resourceGrants`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/permissions.ts#L129).

```ts
export declare function resourceGrants(name: string): {
	schema: string;
	set(tx: SqliteExecutor, key: GrantKey, grant: ResourceGrant | undefined): Promise<void>;
	get(tx: SqliteExecutor, key: GrantKey): Promise<ResourceGrant | undefined>;
};
```

Referenced declarations: [`GrantKey`](permissions.md#symbol-grantkey), [`ResourceGrant`](permissions.md#symbol-resourcegrant), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
