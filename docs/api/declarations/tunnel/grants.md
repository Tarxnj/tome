# packages/tunnel/src/grants.ts

[API index](../../README.md)

Source: [`packages/tunnel/src/grants.ts`](../../../../packages/tunnel/src/grants.ts).

## Symbol `grantHost`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/grants.ts#L20).

```ts
export declare function grantHost(dir: string, origin: string, file: string, control: number, membership?: {
	group: string;
	gateway: string;
}): void;
```

## Symbol `inviteHost`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/grants.ts#L54).

```ts
export declare function inviteHost(dir: string, origin: string, gateway: string, now?: number, group?: string): string;
```

## Symbol `registeredHosts`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/grants.ts#L92).

```ts
export declare function registeredHosts(dir: string): string[];
```

## Symbol `revokeHost`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/grants.ts#L86).

```ts
export declare function revokeHost(dir: string, origin: string): void;
```
