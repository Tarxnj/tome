# packages/spine/src/host/plugin-service.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/plugin-service.ts`](../../../../../packages/spine/src/host/plugin-service.ts).

## Symbol `PluginHandlers`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/plugin-service.ts#L7).

```ts
export type PluginHandlers<Request, Transaction = never, Principal = Request> = {
	resources?: SharedResources<Transaction>;
	/** The host stamps each object connection with the authenticated principal. */
	objects?: readonly ObjectService<Principal>[];
	contributions?: readonly Contribution[];
	handle?: (request: Request) => boolean | Promise<boolean>;
	close?(): void | Promise<void>;
};
```

Referenced declarations: [`Contribution`](catalog.md#symbol-contribution), [`ObjectService`](../objects/service.md#symbol-objectservice), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `PluginService`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/plugin-service.ts#L17).

```ts
export declare class PluginService<Request, Transaction, Principal = Request> {
	readonly name: string;
	readonly revision: number;
	readonly instance: `${string}-${string}-${string}-${string}-${string}`;
	validateResources(): void;
	app: PluginHandlers<Request, Transaction, Principal>;
	constructor(name: string, app: PluginHandlers<Request, Transaction, Principal>, revision?: number);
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
| `name` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L19) |
| `revision` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L20) |
| `instance` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L21) |
| `validateResources` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L22) |
| `app` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L35) |
| `constructor` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L36) |
| `resources` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L43) |
| `track` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L47) |
| `handle` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L52) |
| `close` | [Source](../../../../../packages/spine/src/host/plugin-service.ts#L58) |

Referenced declarations: [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers), [`SharedResources`](permissions.md#symbol-sharedresources).
