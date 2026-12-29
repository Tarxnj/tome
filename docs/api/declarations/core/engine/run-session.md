# packages/core/src/engine/run-session.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/run-session.ts`](../../../../../packages/core/src/engine/run-session.ts).

## Symbol `RunSessionKey`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/run-session.ts#L5).

```ts
export type RunSessionKey = {
	readonly name: string;
	readonly token: string;
};
```

## Symbol `createRunSession`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-session.ts#L8).

```ts
export declare function createRunSession({ name, token }: RunSessionKey, driver: {
	change(key: RunSessionKey, action: "replace" | "close", reason: string): Promise<void>;
	admit(key: RunSessionKey, options: StartRunOptions): Promise<boolean>;
}): Promise<RunSession>;
```

Referenced declarations: [`RunSession`](durable-engine.md#symbol-runsession), [`RunSessionKey`](run-session.md#symbol-runsessionkey), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions).
