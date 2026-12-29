# packages/browser/src/sqlite-connection.ts

[API index](../../README.md)

Source: [`packages/browser/src/sqlite-connection.ts`](../../../../packages/browser/src/sqlite-connection.ts).

## Symbol `BrowserDatabaseBusyError`

Kind: class.

[Source declaration](../../../../packages/browser/src/sqlite-connection.ts#L10).

```ts
export declare class BrowserDatabaseBusyError extends Error {
	constructor(name: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/browser/src/sqlite-connection.ts#L11) |

## Symbol `BrowserSqliteOptions`

Kind: type.

[Source declaration](../../../../packages/browser/src/sqlite-connection.ts#L17).

```ts
export type BrowserSqliteOptions = {
	/** A stable origin-local application name. */
	readonly name: string;
	/** Reject immediately by default, or wait until the previous owner closes. */
	readonly lock?: "reject" | "wait";
	/** Cancels waiting for ownership. Once open, close the returned database. */
	readonly signal?: AbortSignal;
};
```
