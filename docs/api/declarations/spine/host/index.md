# packages/spine/src/host/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/index.ts`](../../../../../packages/spine/src/host/index.ts).

## Symbol `ActivePlugin`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L12).

```ts
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};
```

## Symbol `HostPlugin`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L19).

```ts
type HostPlugin<Context, Request, Transaction, Principal, NoContext = void> = Omit<PluginDefinition<Context, Request, Transaction, Principal>, "start"> & {
	start?(context: Context | NoContext): PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).

## Symbol `PluginHost`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L29).

```ts
export declare class PluginHost<Context, Request, Transaction = never, P extends HostPlugin<Context, Request, Transaction, Principal> = PluginDefinition<Context, Request, Transaction, unknown>, Principal = Request> {
	constructor(plugins: readonly (P & PluginDefinition<Context, Request, Transaction, Principal>)[]);
	constructor(plugins: readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[]);
	get plugins(): readonly P[];
	/** Read the same selection until the host starts, commits a change or stops. */
	snapshot(): readonly ActivePlugin<P>[];
	/** Watch committed selections. The callback runs after the current synchronous switch. */
	subscribe(listener: () => void): () => boolean;
	get busy(): boolean;
	protected canReload(plugin: P): boolean;
	/** A host with an agent registry calls publish once, inside the same synchronous switch as its tools. */
	protected replaceAgent?(context: Context, agent: NonNullable<P["agent"]>, revision: number, publish: () => void): Promise<void>;
	/** Keep work started through a plugin's other entry points alive until it has finished. */
	protected track<T>(name: string, revision: number, run: () => Promise<T>): Promise<T>;
	status(name: string): {
		revision: number;
		resources: boolean;
	} | undefined;
	extensions(): NonNullable<P["agent"]>[];
	/** Accept a connection only after the application authenticates the request. */
	connectObjects(principal: Principal, options?: {
		signal?: AbortSignal;
	}): ObjectLink;
	revokeObjects(matches: (principal: Principal) => boolean): void;
	readonly presence: <C extends import("../objects/contract.ts").ObjectContract, T>(contract: C, key: Static<C["key"]>, project: (principal: Principal) => T) => ReadableState<readonly import("../objects/host.ts").ObjectVisitor<T>[]>;
	readonly invalidate: <C extends import("../objects/contract.ts").ObjectContract>(type: C, key: Static<C["key"]>) => void;
	catalog<S extends TSchema>(catalog: Catalog<S>): ReadableState<readonly CatalogItem<Static<S>>[]>;
	/** Publish externally prepared services with a worker or registry selection.
	 * Keep existing instances in the list to retain them. New candidates are discarded on failure. */
	mount(services: Iterable<PluginService<Request, Transaction, Principal>>, apply: (publish: (save?: () => void) => void) => Promise<void>): Promise<void>;
	start(context: Context, mounted?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<void>;
	/** Publish a service selection after validation. A failed save leaves the previous service active. */
	setEnabled(plugin: P & HostPlugin<Context, Request, Transaction, Principal>, enabled: boolean, publish: () => void | Promise<void>): Promise<void>;
	reload(plugin: P & HostPlugin<Context, Request, Transaction, Principal>): Promise<void>;
	withResources<T>(use: (resources: ResourceRegistry<Transaction>) => Promise<T>, additional?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<T>;
	handle(request: Request): Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/host/index.ts#L55) |
| `constructor` | [Source](../../../../../packages/spine/src/host/index.ts#L56) |
| `plugins` | [Source](../../../../../packages/spine/src/host/index.ts#L66) |
| `snapshot` | [Source](../../../../../packages/spine/src/host/index.ts#L71) |
| `subscribe` | [Source](../../../../../packages/spine/src/host/index.ts#L84) |
| `busy` | [Source](../../../../../packages/spine/src/host/index.ts#L99) |
| `canReload` | [Source](../../../../../packages/spine/src/host/index.ts#L102) |
| `replaceAgent` | [Source](../../../../../packages/spine/src/host/index.ts#L108) |
| `track` | [Source](../../../../../packages/spine/src/host/index.ts#L116) |
| `status` | [Source](../../../../../packages/spine/src/host/index.ts#L123) |
| `extensions` | [Source](../../../../../packages/spine/src/host/index.ts#L128) |
| `connectObjects` | [Source](../../../../../packages/spine/src/host/index.ts#L133) |
| `revokeObjects` | [Source](../../../../../packages/spine/src/host/index.ts#L137) |
| `presence` | [Source](../../../../../packages/spine/src/host/index.ts#L140) |
| `invalidate` | [Source](../../../../../packages/spine/src/host/index.ts#L141) |
| `catalog` | [Source](../../../../../packages/spine/src/host/index.ts#L142) |
| `mount` | [Source](../../../../../packages/spine/src/host/index.ts#L169) |
| `start` | [Source](../../../../../packages/spine/src/host/index.ts#L242) |
| `setEnabled` | [Source](../../../../../packages/spine/src/host/index.ts#L264) |
| `reload` | [Source](../../../../../packages/spine/src/host/index.ts#L298) |
| `withResources` | [Source](../../../../../packages/spine/src/host/index.ts#L341) |
| `handle` | [Source](../../../../../packages/spine/src/host/index.ts#L360) |
| `close` | [Source](../../../../../packages/spine/src/host/index.ts#L384) |

Referenced declarations: [`ActivePlugin`](index.md#symbol-activeplugin), [`Catalog`](catalog.md#symbol-catalog), [`CatalogItem`](catalog.md#symbol-catalogitem), [`HostPlugin`](index.md#symbol-hostplugin), [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectLink`](../objects/host.md#symbol-objectlink), [`ObjectVisitor`](../objects/host.md#symbol-objectvisitor), [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginService`](plugin-service.md#symbol-pluginservice), [`ReadableState`](../state/derived.md#symbol-readablestate), [`ResourceRegistry`](permissions.md#symbol-resourceregistry).
