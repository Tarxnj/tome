# packages/environments/src/file-ignore.ts

[API index](../../README.md)

Source: [`packages/environments/src/file-ignore.ts`](../../../../packages/environments/src/file-ignore.ts).

## Symbol `FileIgnoreRules`

Kind: class.

[Source declaration](../../../../packages/environments/src/file-ignore.ts#L4).

```ts
export declare class FileIgnoreRules {
	/** Match the environment's path case policy. Paths are case-sensitive by default. */
	constructor(options?: {
		caseSensitive?: boolean;
	});
	/** Return an independent child filter. Paths use forward slashes relative to the same root. */
	extend(patterns: string, folder?: string): FileIgnoreRules;
	ignores(path: string, directory?: boolean): boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/environments/src/file-ignore.ts#L9) |
| `extend` | [Source](../../../../packages/environments/src/file-ignore.ts#L14) |
| `ignores` | [Source](../../../../packages/environments/src/file-ignore.ts#L24) |
