# packages/environments/src/node/ssh-trust.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/ssh-trust.ts`](../../../../../packages/environments/src/node/ssh-trust.ts).

## Symbol `generateSshIdentity`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/ssh-trust.ts#L73).

```ts
export declare function generateSshIdentity(): Promise<{
	publicKey: string;
	privateKey: string;
}>;
```

## Symbol `identifySshHost`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/ssh-trust.ts#L48).

```ts
export declare function identifySshHost(address: SshAddress, signal?: AbortSignal): Promise<{
	hostKey: string;
	fingerprint: string;
}>;
```

Referenced declarations: [`SshAddress`](ssh-options.md#symbol-sshaddress).

## Symbol `sshFingerprint`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/ssh-trust.ts#L33).

```ts
export declare function sshFingerprint(hostKey: string): string;
```
