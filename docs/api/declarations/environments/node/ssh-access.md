# packages/environments/src/node/ssh-access.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/ssh-access.ts`](../../../../../packages/environments/src/node/ssh-access.ts).

## Symbol `SshLaunch`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-access.ts#L14).

```ts
export type SshLaunch = {
	argv: string[];
	environment: Record<string, string>;
	close: () => Promise<void>;
};
```
