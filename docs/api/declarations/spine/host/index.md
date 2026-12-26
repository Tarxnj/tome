# packages/spine/src/host/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/index.ts`](../../../../../packages/spine/src/host/index.ts).

## Symbol `ActivePlugin`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L8).

```ts
export type ActivePlugin<P> = {
	readonly plugin: P;
	readonly revision: number;
	readonly resources: boolean;
};
```

## Symbol `HostPlugin`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L15).

```ts
type HostPlugin<Context, Request, Transaction, NoContext = void> = Omit<PluginDefinition<Context, Request, Transaction>, "start"> & {
	start?(context: Context | NoContext): PluginHandlers<Request, Transaction> | Promise<PluginHandlers<Request, Transaction>>;
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).

## Symbol `PluginHost`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/index.ts#L25).

```ts
export declare class PluginHost<Context, Request, Transaction = never, P extends HostPlugin<Context, Request, Transaction> = PluginDefinition<Context, Request, Transaction>> {
	constructor(plugins: readonly (P & PluginDefinition<Context, Request, Transaction>)[]);
	constructor(plugins: readonly (P & HostPlugin<Context, Request, Transaction>)[]);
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
	start(context: Context): Promise<void>;
	/** Publish a service selection after validation. A failed save leaves the previous service active. */
	setEnabled(plugin: P, enabled: boolean, publish: () => void | Promise<void>): Promise<void>;
	reload(plugin: P): Promise<void>;
	withResources<T>(use: (resources: ResourceRegistry<Transaction>) => Promise<T>, additional?: Iterable<PluginService<Request, Transaction>>): Promise<T>;
	handle(request: Request): Promise<boolean>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/host/index.ts#L40) |
| `constructor` | [Source](../../../../../packages/spine/src/host/index.ts#L41) |
| `plugins` | [Source](../../../../../packages/spine/src/host/index.ts#L51) |
| `snapshot` | [Source](../../../../../packages/spine/src/host/index.ts#L56) |
| `subscribe` | [Source](../../../../../packages/spine/src/host/index.ts#L69) |
| `busy` | [Source](../../../../../packages/spine/src/host/index.ts#L84) |
| `canReload` | [Source](../../../../../packages/spine/src/host/index.ts#L87) |
| `replaceAgent` | [Source](../../../../../packages/spine/src/host/index.ts#L93) |
| `track` | [Source](../../../../../packages/spine/src/host/index.ts#L101) |
| `status` | [Source](../../../../../packages/spine/src/host/index.ts#L108) |
| `extensions` | [Source](../../../../../packages/spine/src/host/index.ts#L113) |
| `start` | [Source](../../../../../packages/spine/src/host/index.ts#L149) |
| `setEnabled` | [Source](../../../../../packages/spine/src/host/index.ts#L170) |
| `reload` | [Source](../../../../../packages/spine/src/host/index.ts#L199) |
| `withResources` | [Source](../../../../../packages/spine/src/host/index.ts#L239) |
| `handle` | [Source](../../../../../packages/spine/src/host/index.ts#L258) |
| `close` | [Source](../../../../../packages/spine/src/host/index.ts#L276) |

Referenced declarations: [`ActivePlugin`](index.md#symbol-activeplugin), [`HostPlugin`](index.md#symbol-hostplugin), [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginService`](plugin-service.md#symbol-pluginservice), [`ResourceRegistry`](permissions.md#symbol-resourceregistry).
