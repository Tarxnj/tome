# packages/environments/src/node/ssh-options.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/ssh-options.ts`](../../../../../packages/environments/src/node/ssh-options.ts).

## Symbol `NativeWorkerOptions`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L17).

```ts
export type NativeWorkerOptions = {
	directory?: string;
};
```

## Symbol `RemoteWorker`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L19).

```ts
export type RemoteWorker = "auto" | "node" | "native";
```

## Symbol `SshAddress`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L10).

```ts
export type SshAddress = {
	hostname: string;
	port: number;
};
```

## Symbol `SshAuthentication`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L1).

```ts
export type SshAuthentication = {
	kind: "system";
} | {
	kind: "password";
	password: string;
} | {
	kind: "identity";
	privateKey: string;
	passphrase?: string;
};
```

## Symbol `SshMachineOptions`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L20).

```ts
export type SshMachineOptions = SshTarget & {
	worker?: RemoteWorker;
	native?: NativeWorkerOptions;
	signal?: AbortSignal;
};
```

Referenced declarations: [`NativeWorkerOptions`](ssh-options.md#symbol-nativeworkeroptions), [`RemoteWorker`](ssh-options.md#symbol-remoteworker), [`SshTarget`](ssh-options.md#symbol-sshtarget).

## Symbol `SshTarget`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L6).

```ts
export type SshTarget = {
	host: string;
	config?: string;
	connection?: never;
} | {
	host: string;
	connection: TrustedSshConnection;
	config?: never;
};
```

Referenced declarations: [`TrustedSshConnection`](ssh-options.md#symbol-trustedsshconnection).

## Symbol `TrustedSshConnection`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh-options.ts#L11).

```ts
export type TrustedSshConnection = SshAddress & {
	user: string;
	hostKey: string;
	authentication: SshAuthentication;
};
```

Referenced declarations: [`SshAddress`](ssh-options.md#symbol-sshaddress), [`SshAuthentication`](ssh-options.md#symbol-sshauthentication).
