# packages/environments/src/line-scanner.ts

[API index](../../README.md)

Source: [`packages/environments/src/line-scanner.ts`](../../../../packages/environments/src/line-scanner.ts).

## Symbol `LineScanner`

Kind: class.

[Source declaration](../../../../packages/environments/src/line-scanner.ts#L5).

```ts
export declare class LineScanner {
	constructor(startLine: number, endLine?: number);
	push(bytes: Uint8Array): void;
	finish(): LineScan;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/environments/src/line-scanner.ts#L21) |
| `push` | [Source](../../../../packages/environments/src/line-scanner.ts#L33) |
| `finish` | [Source](../../../../packages/environments/src/line-scanner.ts#L63) |

Referenced declarations: [`LineScan`](filesystem.md#symbol-linescan).
