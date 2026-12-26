# packages/spine/src/host/plugin-service.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/plugin-service.ts`](../../../../../packages/spine/src/host/plugin-service.ts).

## Symbol `PluginHandlers`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/plugin-service.ts#L6).

```ts
export type PluginHandlers<Request, Transaction = never> = {
	resources?: SharedResources<Transaction>;
	handle?: (request: Request) => boolean | Promise<boolean>;
	close?(): void | Promise<void>;
};
```

Referenced declarations: [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `PluginService`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/plugin-service.ts#L13).

```ts
export declare class PluginService<Request, Transaction> {
	readonly name: string;
	readonly revision: number;
	readonly instance: `${string}-${string}-${string}-${string}-${string}`;
	validateResources(): void;
	app: PluginHandlers<Request, Transaction>;
	constructor(name: string, app: PluginHandlers<Request, Transaction>, revision?: number);
	/** Resources accepting new work. An existing lease may finish while this service drains. */
	get resources(): SharedResources<Transaction> | undefined;
	track<T>(result: Promise<T>): Promise<Awaited<T>>;
	handle(request: Request): boolean | Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L15) |
| `revision` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L16) |
| `instance` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L17) |
| `validateResources` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L18) |
| `app` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L31) |
| `constructor` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L32) |
| `resources` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L39) |
| `track` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L43) |
| `handle` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L48) |
| `close` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L54) |

Referenced declarations: [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers), [`SharedResources`](permissions.md#symbol-sharedresources).
