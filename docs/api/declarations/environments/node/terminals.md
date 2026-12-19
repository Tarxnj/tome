# packages/environments/src/node/terminals.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminals.ts`](../../../../../packages/environments/src/node/terminals.ts).

## Symbol `TerminalSessions`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/terminals.ts#L13).

```ts
export declare class TerminalSessions {
	constructor(options: {
		scope: string;
		cwd: string;
		env?: NodeJS.ProcessEnv;
	});
	list(): Promise<string[]>;
	open(name: string): Promise<void>;
	read(name: string, lines?: number): Promise<string>;
	send(name: string, text: string, key?: "Enter" | "C-c" | "C-d" | "Escape" | "Tab" | "Up" | "Down"): Promise<void>;
	attach(name: string): string[];
	close(name: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/environments/src/node/terminals.ts#L17) |
| `list` | [Source](../../../../../packages/environments/src/node/terminals.ts#L36) |
| `open` | [Source](../../../../../packages/environments/src/node/terminals.ts#L45) |
| `read` | [Source](../../../../../packages/environments/src/node/terminals.ts#L48) |
| `send` | [Source](../../../../../packages/environments/src/node/terminals.ts#L56) |
| `attach` | [Source](../../../../../packages/environments/src/node/terminals.ts#L61) |
| `close` | [Source](../../../../../packages/environments/src/node/terminals.ts#L64) |
