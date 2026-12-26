# packages/mcp/src/config.ts

[API index](../../README.md)

Source: [`packages/mcp/src/config.ts`](../../../../packages/mcp/src/config.ts).

## Symbol `Entry`

Kind: type.

[Source declaration](../../../../packages/mcp/src/config.ts#L37).

```ts
type Entry = McpFileServer | {
	name: string;
	error: string;
};
```

Referenced declarations: [`McpFileServer`](config.md#symbol-mcpfileserver).

## Symbol `McpAuthentication`

Kind: type.

[Source declaration](../../../../packages/mcp/src/config.ts#L19).

```ts
export type McpAuthentication = Static<typeof McpAuthenticationSchema>;
```

Referenced declarations: [`McpAuthenticationSchema`](config.md#symbol-mcpauthenticationschema).

## Symbol `McpAuthenticationSchema`

Kind: value.

[Source declaration](../../../../packages/mcp/src/config.ts#L11).

```ts
declare const McpAuthenticationSchema: Type.TUnion<[Type.TObject<{
	method: Type.TLiteral<"automatic">;
}>, Type.TObject<{
	method: Type.TLiteral<"browser">;
	clientId: Type.TOptional<Type.TString>;
}>, Type.TObject<{
	method: Type.TLiteral<"token">;
	bearerToken: Type.TString;
}>]>;
```

## Symbol `McpClientIdSchema`

Kind: value.

[Source declaration](../../../../packages/mcp/src/config.ts#L9).

```ts
declare const McpClientIdSchema: Type.TString;
```

## Symbol `McpFileServer`

Kind: type.

[Source declaration](../../../../packages/mcp/src/config.ts#L33).

```ts
export type McpFileServer = {
	name: string;
} & ({
	transport: "http";
	url: string;
	auth: McpAuthentication;
} | {
	transport: "stdio";
	command: string;
	cwd?: string;
	args: string[];
	env: Record<string, string>;
});
```

Referenced declarations: [`McpAuthentication`](config.md#symbol-mcpauthentication).

## Symbol `isMcpVariableName`

Kind: function.

[Source declaration](../../../../packages/mcp/src/config.ts#L22).

```ts
export declare function isMcpVariableName(key: string): boolean;
```

## Symbol `mcpCredentialFields`

Kind: value.

[Source declaration](../../../../packages/mcp/src/config.ts#L27).

```ts
declare const mcpCredentialFields: {
	bearerToken: Type.TOptional<Type.TString>;
	clientId: Type.TOptional<Type.TString>;
};
```

## Symbol `readMcpFile`

Kind: function.

[Source declaration](../../../../packages/mcp/src/config.ts#L105).

```ts
export declare function readMcpFile(text: string): Entry[];
```

Referenced declarations: [`Entry`](config.md#symbol-entry).
