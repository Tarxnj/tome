# packages/kit/src/host/permissions.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/permissions.ts`](../../../../../packages/kit/src/host/permissions.ts).

## Symbol `GrantKey`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L117).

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
| `channel` | [Source](../../../../../packages/kit/src/host/permissions.ts#L118) |
| `member` | [Source](../../../../../packages/kit/src/host/permissions.ts#L119) |
| `extension` | [Source](../../../../../packages/kit/src/host/permissions.ts#L120) |
| `resource` | [Source](../../../../../packages/kit/src/host/permissions.ts#L121) |

## Symbol `ResourceGrant`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L123).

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

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L41).

```ts
export type ResourceRegistry<Transaction> = ReadonlyMap<string, {
	api: SharedResources<Transaction>;
	instance: string;
}>;
```

Referenced declarations: [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `SharedItem`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L19).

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

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L34).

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
| `list` | [Source](../../../../../packages/kit/src/host/permissions.ts#L35) |
| `read` | [Source](../../../../../packages/kit/src/host/permissions.ts#L36) |
| `write` | [Source](../../../../../packages/kit/src/host/permissions.ts#L37) |

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).

## Symbol `canEditResource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L84).

```ts
export declare function canEditResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `canGrantResource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L89).

```ts
export declare function canGrantResource<Transaction>(api: SharedResources<Transaction>, item: SharedItem, access: "read" | "edit" | "blocked", actions?: readonly string[]): boolean;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `grantActions`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L135).

```ts
export declare function grantActions(value: string | null): string[] | undefined;
```

## Symbol `listResources`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L51).

```ts
export declare function listResources<Transaction>(api: SharedResources<Transaction>, tx: Transaction, channel: string): Promise<readonly SharedItem[]>;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `resourceAccess`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L105).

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

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L79).

```ts
export declare function resourceActions(item: SharedItem): {
	id: string;
	label: string;
}[] | undefined;
```

Referenced declarations: [`SharedItem`](permissions.md#symbol-shareditem).

## Symbol `resourceGrants`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/permissions.ts#L145).

```ts
export declare function resourceGrants(name: string): {
	schema: string;
	set(tx: SqliteExecutor, key: GrantKey, grant: ResourceGrant | undefined): Promise<void>;
	get(tx: SqliteExecutor, key: GrantKey): Promise<ResourceGrant | undefined>;
};
```

Referenced declarations: [`GrantKey`](permissions.md#symbol-grantkey), [`ResourceGrant`](permissions.md#symbol-resourcegrant), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
