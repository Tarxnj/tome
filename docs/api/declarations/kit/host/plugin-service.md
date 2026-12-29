# packages/kit/src/host/plugin-service.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/plugin-service.ts`](../../../../../packages/kit/src/host/plugin-service.ts).

## Symbol `PluginHandlers`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/plugin-service.ts#L10).

```ts
export type PluginHandlers<Request, Transaction = never, Principal = Request> = {
	resources?: SharedResources<Transaction>;
	archive?: PluginArchive<Principal>;
	/** The host stamps each object connection with the authenticated principal. */
	objects?: readonly ObjectService<Principal>[];
	contributions?: readonly Contribution[];
	registries?: readonly RegistryContribution[];
	http?: PluginHttpRoutes<Principal>;
	handle?: (request: Request) => boolean | Promise<boolean>;
	close?(): void | Promise<void>;
};
```

Referenced declarations: [`Contribution`](catalog.md#symbol-contribution), [`ObjectService`](../objects/service.md#symbol-objectservice), [`PluginArchive`](../sqlite/plugin-archive.md#symbol-pluginarchive), [`PluginHttpRoutes`](../http/plugins.md#symbol-pluginhttproutes), [`RegistryContribution`](registries.md#symbol-registrycontribution), [`SharedResources`](permissions.md#symbol-sharedresources).

## Symbol `PluginService`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/plugin-service.ts#L23).

```ts
export declare class PluginService<Request, Transaction, Principal = Request> {
	/** Aborted before this service starts draining its pending work. */
	readonly signal: AbortSignal;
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
| `signal` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L27) |
| `name` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L28) |
| `revision` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L29) |
| `instance` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L30) |
| `validateResources` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L31) |
| `app` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L47) |
| `constructor` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L48) |
| `resources` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L55) |
| `track` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L59) |
| `handle` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L64) |
| `close` | [Source](../../../../../packages/kit/src/host/plugin-service.ts#L70) |

Referenced declarations: [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers), [`SharedResources`](permissions.md#symbol-sharedresources).
