# packages/kit/src/host/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/index.ts`](../../../../../packages/kit/src/host/index.ts).

## Symbol `ActivePlugin`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L30).

```ts
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};
```

## Symbol `HostPlugin`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L40).

```ts
type HostPlugin<Context, Request, Transaction, Principal, NoContext = void> = Omit<PluginDefinition<Context, Request, Transaction, Principal>, "start"> & {
	start?(context: Context | NoContext): PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).

## Symbol `PluginHost`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L50).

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
	/** Read healthy entries with diagnostics, failing only on the caller's named dependencies. */
	registryReport<T>(registry: Registry<T>, reader: RegistryReader): ReadableState<RegistryReport<T>>;
	/** Publish externally prepared services with a worker or registry selection.
	 * Keep existing instances in the list to retain them. New candidates are discarded on failure. */
	mount(services: Iterable<PluginService<Request, Transaction, Principal>>, apply: (publish: (save?: () => void) => void) => Promise<void>): Promise<void>;
	start(context: Context, mounted?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<void>;
	/** Publish a service selection after validation. A failed save leaves the previous service active. */
	setEnabled(plugin: P & HostPlugin<Context, Request, Transaction, Principal>, enabled: boolean, publish: () => void | Promise<void>): Promise<void>;
	/** Keys of application-specific contributions whose ownership must change together. */
	protected reloadKeys(_plugin: P): readonly string[];
	/** Replace unrelated services independently. Dependencies always switch as a group. */
	reload(input: (P & HostPlugin<Context, Request, Transaction, Principal>) | readonly (P & HostPlugin<Context, Request, Transaction, Principal>)[], { atomic }?: PluginReloadOptions): Promise<void>;
	withResources<T>(use: (resources: ResourceRegistry<Transaction>) => Promise<T>, additional?: Iterable<PluginService<Request, Transaction, Principal>>): Promise<T>;
	handle(request: Request): Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/index.ts#L76) |
| `constructor` | [Source](../../../../../packages/kit/src/host/index.ts#L77) |
| `plugins` | [Source](../../../../../packages/kit/src/host/index.ts#L87) |
| `snapshot` | [Source](../../../../../packages/kit/src/host/index.ts#L92) |
| `subscribe` | [Source](../../../../../packages/kit/src/host/index.ts#L105) |
| `busy` | [Source](../../../../../packages/kit/src/host/index.ts#L120) |
| `canReload` | [Source](../../../../../packages/kit/src/host/index.ts#L123) |
| `coordinateReload` | [Source](../../../../../packages/kit/src/host/index.ts#L132) |
| `track` | [Source](../../../../../packages/kit/src/host/index.ts#L139) |
| `status` | [Source](../../../../../packages/kit/src/host/index.ts#L146) |
| `extensions` | [Source](../../../../../packages/kit/src/host/index.ts#L151) |
| `connectObjects` | [Source](../../../../../packages/kit/src/host/index.ts#L156) |
| `revokeObjects` | [Source](../../../../../packages/kit/src/host/index.ts#L160) |
| `presence` | [Source](../../../../../packages/kit/src/host/index.ts#L163) |
| `invalidate` | [Source](../../../../../packages/kit/src/host/index.ts#L164) |
| `catalog` | [Source](../../../../../packages/kit/src/host/index.ts#L165) |
| `routeBase` | [Source](../../../../../packages/kit/src/host/index.ts#L173) |
| `http` | [Source](../../../../../packages/kit/src/host/index.ts#L177) |
| `webSocket` | [Source](../../../../../packages/kit/src/host/index.ts#L182) |
| `pluginData` | [Source](../../../../../packages/kit/src/host/index.ts#L187) |
| `registry` | [Source](../../../../../packages/kit/src/host/index.ts#L198) |
| `registryReport` | [Source](../../../../../packages/kit/src/host/index.ts#L206) |
| `mount` | [Source](../../../../../packages/kit/src/host/index.ts#L269) |
| `start` | [Source](../../../../../packages/kit/src/host/index.ts#L348) |
| `setEnabled` | [Source](../../../../../packages/kit/src/host/index.ts#L373) |
| `reloadKeys` | [Source](../../../../../packages/kit/src/host/index.ts#L408) |
| `reload` | [Source](../../../../../packages/kit/src/host/index.ts#L413) |
| `withResources` | [Source](../../../../../packages/kit/src/host/index.ts#L498) |
| `handle` | [Source](../../../../../packages/kit/src/host/index.ts#L517) |
| `close` | [Source](../../../../../packages/kit/src/host/index.ts#L547) |

Referenced declarations: [`ActivePlugin`](index.md#symbol-activeplugin), [`Catalog`](catalog.md#symbol-catalog), [`CatalogItem`](catalog.md#symbol-catalogitem), [`HostPlugin`](index.md#symbol-hostplugin), [`HttpAnswer`](../http/plugins.md#symbol-httpanswer), [`HttpSocket`](../http/plugin-sockets.md#symbol-httpsocket), [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectLink`](../objects/host.md#symbol-objectlink), [`ObjectMember`](../objects/contract.md#symbol-objectmember), [`ObjectVisitor`](../objects/host.md#symbol-objectvisitor), [`PluginData`](../sqlite/plugin-archive.md#symbol-plugindata), [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHttpOptions`](../http/plugins.md#symbol-pluginhttpoptions), [`PluginReloadOptions`](reload.md#symbol-pluginreloadoptions), [`PluginReplacement`](index.md#symbol-pluginreplacement), [`PluginService`](plugin-service.md#symbol-pluginservice), [`PluginSocketOptions`](../http/plugin-sockets.md#symbol-pluginsocketoptions), [`ReadableState`](../state/derived.md#symbol-readablestate), [`Registry`](registries.md#symbol-registry), [`RegistryItem`](registries.md#symbol-registryitem), [`RegistryReader`](registries.md#symbol-registryreader), [`RegistryReport`](registries.md#symbol-registryreport), [`ResourceRegistry`](permissions.md#symbol-resourceregistry).

## Symbol `PluginReplacement`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/index.ts#L37).

```ts
export type PluginReplacement<P> = {
	readonly previous: P;
	readonly plugin: P;
	readonly revision: number;
};
```
