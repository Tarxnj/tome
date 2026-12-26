# packages/spine/src/testing.ts

[API index](../../README.md)

Source: [`packages/spine/src/testing.ts`](../../../../packages/spine/src/testing.ts).

## Symbol `createHostFixture`

Kind: function.

[Source declaration](../../../../packages/spine/src/testing.ts#L6).

```ts
export declare function createHostFixture<Host extends {
	url: string;
	close(): Promise<void> | void;
}>(start: (options: {
	host: "127.0.0.1";
	port: 0;
	dataDir: string;
}) => Promise<Host>, authorize?: (host: Host, headers: Headers) => void): Promise<{
	host: Host;
	local: (path: string) => string;
	request(path: string, init?: RequestInit): Promise<Response>;
	dispose(): Promise<void>;
}>;
```
