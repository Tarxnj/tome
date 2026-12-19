# packages/spine/src/plugin-service.ts

[API index](../../README.md)

Source: [`packages/spine/src/plugin-service.ts`](../../../../packages/spine/src/plugin-service.ts).

## Symbol `PluginHandlers`

Kind: type.

[Source declaration](../../../../packages/spine/src/plugin-service.ts#L5).

```ts
export type PluginHandlers<Request, Transaction = never> = {
	resources?: SharedResources<Transaction>;
	handle?(request: Request): boolean | Promise<boolean>;
	close?(): void | Promise<void>;
};
```

Referenced declarations: [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `PluginService`

Kind: class.

[Source declaration](../../../../packages/spine/src/plugin-service.ts#L12).

```ts
export declare class PluginService<Request, Transaction> {
	readonly name: string;
	readonly revision: number;
	readonly instance: `${string}-${string}-${string}-${string}-${string}`;
	validateResources(): void;
	app: PluginHandlers<Request, Transaction>;
	constructor(name: string, app: PluginHandlers<Request, Transaction>, revision?: number);
	track<T>(result: Promise<T>): Promise<Awaited<T>>;
	handle(request: Request): boolean | Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/spine/src/plugin-service.ts#L14) |
| `revision` | [Source](../../../../packages/spine/src/plugin-service.ts#L15) |
| `instance` | [Source](../../../../packages/spine/src/plugin-service.ts#L16) |
| `validateResources` | [Source](../../../../packages/spine/src/plugin-service.ts#L17) |
| `app` | [Source](../../../../packages/spine/src/plugin-service.ts#L30) |
| `constructor` | [Source](../../../../packages/spine/src/plugin-service.ts#L31) |
| `track` | [Source](../../../../packages/spine/src/plugin-service.ts#L37) |
| `handle` | [Source](../../../../packages/spine/src/plugin-service.ts#L42) |
| `close` | [Source](../../../../packages/spine/src/plugin-service.ts#L47) |

Referenced declarations: [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).
