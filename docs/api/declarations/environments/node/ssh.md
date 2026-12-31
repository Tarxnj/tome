# packages/environments/src/node/ssh.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/ssh.ts`](../../../../../packages/environments/src/node/ssh.ts).

## Symbol `SshMachine`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/ssh.ts#L39).

```ts
export declare class SshMachine {
	constructor(options: SshMachineOptions);
	/** The owner may revoke a machine, including open terminal sessions. */
	get signal(): AbortSignal | undefined;
	/** Start on first use. The default selects a native worker for Windows and Unix hosts without a supported Node runtime. */
	environment(cwd: string): import("../execution-env.ts").ExecutionEnv;
	/** Create an immutable store in an existing private folder on this machine. */
	backupStore(directory: string): {
		list(signal?: AbortSignal): Promise<readonly string[]>;
		read(name: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array | undefined>;
		create(name: string, body: Uint8Array, signal?: AbortSignal): Promise<boolean>;
		copy?(from: string, to: string, signal?: AbortSignal): Promise<boolean>;
		remove(name: string, signal?: AbortSignal): Promise<void>;
		close: () => Promise<void>;
	};
	/** Remove only the current, verified build. This does not delete workspaces or backups. */
	removeWorker(signal?: AbortSignal): Promise<boolean>;
	/** Argument vector for an alias configured by the owner in OpenSSH. */
	terminal(cwd: string, options?: TerminalOptions): string[];
	/** Apply the returned environment to this terminal only, then call close when it exits. */
	prepareTerminal(cwd: string, options?: TerminalOptions): Promise<{
		argv: string[];
		environment: Record<string, string>;
		close: () => Promise<void>;
		signal: AbortSignal | undefined;
	}>;
	/** Run an explicitly authorized command under the remote account. */
	exec(command: string, signal?: AbortSignal): Promise<{
		stdout: string;
		stderr: string;
	}>;
	/** Allocate a loopback port for a service on the target's loopback interface. */
	forward(port: number): Promise<{
		port: number;
		close: () => void;
	}>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/environments/src/node/ssh.ts#L41) |
| `signal` | [Source](../../../../../packages/environments/src/node/ssh.ts#L48) |
| `environment` | [Source](../../../../../packages/environments/src/node/ssh.ts#L131) |
| `backupStore` | [Source](../../../../../packages/environments/src/node/ssh.ts#L135) |
| `removeWorker` | [Source](../../../../../packages/environments/src/node/ssh.ts#L139) |
| `terminal` | [Source](../../../../../packages/environments/src/node/ssh.ts#L143) |
| `prepareTerminal` | [Source](../../../../../packages/environments/src/node/ssh.ts#L148) |
| `exec` | [Source](../../../../../packages/environments/src/node/ssh.ts#L158) |
| `forward` | [Source](../../../../../packages/environments/src/node/ssh.ts#L181) |

Referenced declarations: [`ExecutionEnv`](../execution-env.md#symbol-executionenv), [`SshMachineOptions`](ssh-options.md#symbol-sshmachineoptions), [`TerminalOptions`](ssh.md#symbol-terminaloptions).

## Symbol `TerminalOptions`

Kind: type.

[Source declaration](../../../../../packages/environments/src/node/ssh.ts#L12).

```ts
type TerminalOptions = {
	tmuxSession: string;
	attachOnly?: string;
};
```
