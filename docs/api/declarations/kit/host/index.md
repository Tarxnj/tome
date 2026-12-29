# packages/kit/src/host/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/index.ts`](../../../../../packages/kit/src/host/index.ts).

## Symbol `ActivePlugin`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L21).

```ts
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};
```

## Symbol `HostPlugin`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L31).

```ts
type HostPlugin<Context, Request, Transaction, Principal, NoContext = void> = Omit<PluginDefinition<Context, Request, Transaction, Principal>, "start"> & {
	start?(context: Context | NoContext): PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).

## Symbol `PluginHost`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L41).

```ts
export declare class PluginHost<Context, Request, Transaction = never, P extends HostPlugin<Context, Request, Transaction, Principal> = Omit<PluginDefinition<Context, Request, Transaction>, "start">, Principal = Request> {
	constructor(plugins: readonly (P & PluginDefinition<Context, Request, Transaction, Principal>)[]);
	constructor(plugins: readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[]);
	get plugins(): readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[];
	/** Read the same selection until the host starts, commits a change or stops. */
	snapshot(): readonly ActivePlugin<P>[];
	/** Watch committed selections. The callback runs after the current synchronous switch. */
	subscribe(listener: () => void): () => boolean;
	get busy(): boolean;
	protected canReload(plugin: P): boolean;
	/** A host with an agent registry calls publish once, inside the same synchronous switch as its tools. */
	protected coordinateReload?(context: Context, changes: readonly PluginReplacement<P>[], publish: () => void): Promise<void>;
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
	readonly invalidate: <C extends import("../objects/contract.ts").ObjectContract>(type: C, key: Static<C["key"]>, member?: import("../objects/contract.ts").ObjectMember) => void;
	catalog<S extends TSchema>(catalog: Catalog<S>): ReadableState<readonly CatalogItem<Static<S>>[]>;
	/** A host can reserve a separate URL subtree for every plugin. */
	protected routeBase(_plugin: string): string;
	/** Create one handler that follows committed route selections without replacing the listener. */
	http(options: PluginHttpOptions<Principal>): (request: globalThis.Request) => Promise<Response>;
	/** Admit upgrades to the active selection. Retiring a service ends its connections. */
	webSocket(options: PluginSocketOptions<Principal>): (request: globalThis.Request, accept: (signal: AbortSignal) => import("../http/plugins.ts").HttpAnswer<import("../http/plugin-sockets.ts").HttpSocket>) => Promise<Response | undefined>;
	/** Export and restore one authorized scope on the active plugin revision. */
	pluginData(name: string, principal: Principal, scope: string): PluginData;
	/** Observe the committed contributions and their live dependencies. */
	registry<T>(registry: Registry<T>): ReadableState<readonly RegistryItem<T>[]>;
	/** Publish externally prepared services with a worker or registry selection.
	 * Keep existing instances in the list to retain them. New candidates are discarded on failure. */
	mount(services: Iterable<PluginService<Request, Transaction, Principal>>, apply: (publish: (save?: () => void) => void) => Promise<void>): Promise<void>;
	start(context: Context, mounted?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<void>;
	/** Publish a service selection after validation. A failed save leaves the previous service active. */
	setEnabled(plugin: P & HostPlugin<Context, Request, Transaction, Principal>, enabled: boolean, publish: () => void | Promise<void>): Promise<void>;
	/** Prepare replacement services in dependency order and publish them in one switch. */
	reload(input: (P & HostPlugin<Context, Request, Transaction, Principal>) | readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[]): Promise<void>;
	withResources<T>(use: (resources: ResourceRegistry<Transaction>) => Promise<T>, additional?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<T>;
	handle(request: Request): Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/index.ts#L67) |
| `constructor` | [Source](../../../../../packages/kit/src/host/index.ts#L68) |
| `plugins` | [Source](../../../../../packages/kit/src/host/index.ts#L78) |
| `snapshot` | [Source](../../../../../packages/kit/src/host/index.ts#L83) |
| `subscribe` | [Source](../../../../../packages/kit/src/host/index.ts#L96) |
| `busy` | [Source](../../../../../packages/kit/src/host/index.ts#L111) |
| `canReload` | [Source](../../../../../packages/kit/src/host/index.ts#L114) |
| `coordinateReload` | [Source](../../../../../packages/kit/src/host/index.ts#L123) |
| `track` | [Source](../../../../../packages/kit/src/host/index.ts#L130) |
| `status` | [Source](../../../../../packages/kit/src/host/index.ts#L137) |
| `extensions` | [Source](../../../../../packages/kit/src/host/index.ts#L142) |
| `connectObjects` | [Source](../../../../../packages/kit/src/host/index.ts#L147) |
| `revokeObjects` | [Source](../../../../../packages/kit/src/host/index.ts#L151) |
| `presence` | [Source](../../../../../packages/kit/src/host/index.ts#L154) |
| `invalidate` | [Source](../../../../../packages/kit/src/host/index.ts#L155) |
| `catalog` | [Source](../../../../../packages/kit/src/host/index.ts#L156) |
| `routeBase` | [Source](../../../../../packages/kit/src/host/index.ts#L164) |
| `http` | [Source](../../../../../packages/kit/src/host/index.ts#L168) |
| `webSocket` | [Source](../../../../../packages/kit/src/host/index.ts#L173) |
| `pluginData` | [Source](../../../../../packages/kit/src/host/index.ts#L178) |
| `registry` | [Source](../../../../../packages/kit/src/host/index.ts#L189) |
| `mount` | [Source](../../../../../packages/kit/src/host/index.ts#L255) |
| `start` | [Source](../../../../../packages/kit/src/host/index.ts#L334) |
| `setEnabled` | [Source](../../../../../packages/kit/src/host/index.ts#L359) |
| `reload` | [Source](../../../../../packages/kit/src/host/index.ts#L394) |
| `withResources` | [Source](../../../../../packages/kit/src/host/index.ts#L458) |
| `handle` | [Source](../../../../../packages/kit/src/host/index.ts#L477) |
| `close` | [Source](../../../../../packages/kit/src/host/index.ts#L507) |

Referenced declarations: [`ActivePlugin`](index.md#symbol-activeplugin), [`Catalog`](catalog.md#symbol-catalog), [`CatalogItem`](catalog.md#symbol-catalogitem), [`HostPlugin`](index.md#symbol-hostplugin), [`HttpAnswer`](../http/plugins.md#symbol-httpanswer), [`HttpSocket`](../http/plugin-sockets.md#symbol-httpsocket), [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectLink`](../objects/host.md#symbol-objectlink), [`ObjectMember`](../objects/contract.md#symbol-objectmember), [`ObjectVisitor`](../objects/host.md#symbol-objectvisitor), [`PluginData`](../sqlite/plugin-archive.md#symbol-plugindata), [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHttpOptions`](../http/plugins.md#symbol-pluginhttpoptions), [`PluginReplacement`](index.md#symbol-pluginreplacement), [`PluginService`](plugin-service.md#symbol-pluginservice), [`PluginSocketOptions`](../http/plugin-sockets.md#symbol-pluginsocketoptions), [`ReadableState`](../state/derived.md#symbol-readablestate), [`Registry`](registries.md#symbol-registry), [`RegistryItem`](registries.md#symbol-registryitem), [`ResourceRegistry`](permissions.md#symbol-resourceregistry).

## Symbol `PluginReplacement`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L28).

```ts
export type PluginReplacement<P> = {
	readonly previous: P;
	readonly plugin: P;
	readonly revision: number;
};
```
