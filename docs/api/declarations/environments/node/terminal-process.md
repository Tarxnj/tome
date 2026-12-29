# packages/environments/src/node/terminal-process.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminal-process.ts`](../../../../../packages/environments/src/node/terminal-process.ts).

## Symbol `terminalCommand`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/terminal-process.ts#L189).

```ts
export declare function terminalCommand(attach?: readonly string[]): readonly string[];
```

## Symbol `terminalInput`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/terminal-process.ts#L180).

```ts
export declare function terminalInput(platform: NodeJS.Platform, kind: 0 | 1, payload: Buffer): string | Buffer<ArrayBuffer> | undefined;
```

## Symbol `terminalResize`

Kind: function.

[Source declaration](../../../../../packages/environments/src/node/terminal-process.ts#L209).

```ts
export declare function terminalResize(columns: number, rows: number): Buffer<ArrayBuffer>;
```
