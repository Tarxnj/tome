# packages/environments/src/node/ssh.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/ssh.ts`](../../../../../packages/environments/src/node/ssh.ts).

## Symbol `SshMachine`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/ssh.ts#L16).

```ts
export declare class SshMachine {
	constructor({ host, config }: {
		host: string;
		config?: string;
	});
	/** Open a file and shell environment on a trusted POSIX host with Node.js 22. */
	environment(cwd: string): import("../execution-env.ts").ExecutionEnv;
	/** Argument vector for an owner-controlled interactive terminal on this machine. */
	terminal(cwd: string, options?: {
		tmuxSession: string;
	}): string[];
	/** Runs an explicitly authorized command in the remote account's shell. */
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
| `constructor` | [Source](../../../../../packages/environments/src/node/ssh.ts#L19) |
| `environment` | [Source](../../../../../packages/environments/src/node/ssh.ts#L37) |
| `terminal` | [Source](../../../../../packages/environments/src/node/ssh.ts#L51) |
| `exec` | [Source](../../../../../packages/environments/src/node/ssh.ts#L61) |
| `forward` | [Source](../../../../../packages/environments/src/node/ssh.ts#L71) |

Referenced declarations: [`ExecutionEnv`](../execution-env.md#symbol-executionenv).
