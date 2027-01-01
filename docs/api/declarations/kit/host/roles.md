# packages/kit/src/host/roles.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/roles.ts`](../../../../../packages/kit/src/host/roles.ts).

## Symbol `RoleAssignment`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L84).

```ts
export type RoleAssignment = {
	readonly id: string;
	readonly workspace: string;
	readonly resource: string;
	readonly subject: RoleSubject;
	/** Track the invitation, policy or manual operation that introduced this assignment. */
	readonly source: string;
} & ({
	readonly kind: "role";
	readonly role: string;
} | {
	readonly kind: "block";
});
```

Referenced declarations: [`RoleSubject`](roles.md#symbol-rolesubject).

## Symbol `RoleDefinition`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L6).

```ts
export interface RoleDefinition {
	readonly id: string;
	readonly label: string;
	readonly inherits?: readonly string[];
	readonly permissions?: readonly string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/host/roles.ts#L7) |
| `label` | [Source](../../../../../packages/kit/src/host/roles.ts#L8) |
| `inherits` | [Source](../../../../../packages/kit/src/host/roles.ts#L9) |
| `permissions` | [Source](../../../../../packages/kit/src/host/roles.ts#L10) |

## Symbol `RolePolicy`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L60).

```ts
export type RolePolicy = ReturnType<typeof rolePolicy>;
```

Referenced declarations: [`rolePolicy`](roles.md#symbol-rolepolicy-1).

## Symbol `RoleRequest`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L94).

```ts
export interface RoleRequest {
	readonly policy: RolePolicy;
	readonly workspace: string;
	readonly member: string;
	readonly groups?: readonly string[];
	readonly resource: string;
	readonly resources: readonly RoleResource[];
	readonly assignments: readonly RoleAssignment[];
	/** Intersect this decision with these permissions. Roles and sources still describe the original grants. */
	readonly permissionLimit?: readonly string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `policy` | [Source](../../../../../packages/kit/src/host/roles.ts#L95) |
| `workspace` | [Source](../../../../../packages/kit/src/host/roles.ts#L96) |
| `member` | [Source](../../../../../packages/kit/src/host/roles.ts#L97) |
| `groups` | [Source](../../../../../packages/kit/src/host/roles.ts#L98) |
| `resource` | [Source](../../../../../packages/kit/src/host/roles.ts#L99) |
| `resources` | [Source](../../../../../packages/kit/src/host/roles.ts#L100) |
| `assignments` | [Source](../../../../../packages/kit/src/host/roles.ts#L101) |
| `permissionLimit` | [Source](../../../../../packages/kit/src/host/roles.ts#L103) |

Referenced declarations: [`RoleAssignment`](roles.md#symbol-roleassignment), [`RolePolicy`](roles.md#symbol-rolepolicy), [`RoleResource`](roles.md#symbol-roleresource).

## Symbol `RoleResource`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L77).

```ts
export interface RoleResource {
	readonly workspace: string;
	readonly id: string;
	readonly parent?: string;
	readonly private?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `workspace` | [Source](../../../../../packages/kit/src/host/roles.ts#L78) |
| `id` | [Source](../../../../../packages/kit/src/host/roles.ts#L79) |
| `parent` | [Source](../../../../../packages/kit/src/host/roles.ts#L80) |
| `private` | [Source](../../../../../packages/kit/src/host/roles.ts#L81) |

## Symbol `RoleSubject`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L83).

```ts
export type RoleSubject = {
	readonly kind: "member" | "group";
	readonly id: string;
};
```

## Symbol `explainRoles`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L134).

```ts
export declare function explainRoles(options: RoleRequest): {
	access: {
		roles: string[];
		permissions: string[];
		sources: string[];
		blocked: boolean;
	};
	matched: RoleAssignment[];
};
```

Referenced declarations: [`RoleAssignment`](roles.md#symbol-roleassignment), [`RoleRequest`](roles.md#symbol-rolerequest).

## Symbol `pluginRoles`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L63).

```ts
export declare function pluginRoles(plugins: readonly {
	readonly name: string;
	readonly roles?: readonly RoleDefinition[];
}[]): RoleDefinition[];
```

Referenced declarations: [`RoleDefinition`](roles.md#symbol-roledefinition).

## Symbol `resolveRoles`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L129).

```ts
export declare function resolveRoles(options: RoleRequest): {
	roles: string[];
	permissions: string[];
	sources: string[];
	blocked: boolean;
};
```

Referenced declarations: [`RoleRequest`](roles.md#symbol-rolerequest).

## Symbol `roleAssignments`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L195).

```ts
export declare function roleAssignments(prefix: string): {
	schema: string;
	set(tx: SqliteExecutor, assignment: RoleAssignment): Promise<void>;
	list(tx: SqliteExecutor, workspace: string, subjects?: readonly RoleSubject[]): Promise<RoleAssignment[]>;
	remove(tx: SqliteExecutor, workspace: string, id: string): Promise<void>;
	revokeSource(tx: SqliteExecutor, workspace: string, source: string): Promise<void>;
};
```

Referenced declarations: [`RoleAssignment`](roles.md#symbol-roleassignment), [`RoleSubject`](roles.md#symbol-rolesubject), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `rolePolicy`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/roles.ts#L25).

```ts
export declare function rolePolicy(definitions: readonly RoleDefinition[], options?: {
	readonly inheritance: "nearest";
	readonly priorityRoles?: readonly string[];
}): {
	inheritance?: "nearest";
	priorityRoles?: readonly string[];
	has: (id: string) => boolean;
	allows: (id: string, permission: string) => boolean;
	permissions: (id: string) => readonly string[];
	definitions: () => readonly RoleDefinition[];
};
```

Referenced declarations: [`RoleDefinition`](roles.md#symbol-roledefinition).
