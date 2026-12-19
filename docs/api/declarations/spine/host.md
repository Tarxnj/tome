# packages/spine/src/host.ts

[API index](../../README.md)

Source: [`packages/spine/src/host.ts`](../../../../packages/spine/src/host.ts).

## Symbol `PluginHost`

Kind: class.

[Source declaration](../../../../packages/spine/src/host.ts#L6).

```ts
export declare class PluginHost<Context, Request, Transaction = never, P extends PluginDefinition<Context, Request, Transaction> = PluginDefinition<Context, Request, Transaction>> {
	constructor(plugins: readonly P[]);
	get plugins(): readonly P[];
	get busy(): boolean;
	protected canReload(plugin: P): boolean;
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
| `constructor` | [Source](../../../../packages/spine/src/host.ts#L18) |
| `plugins` | [Source](../../../../packages/spine/src/host.ts#L27) |
| `busy` | [Source](../../../../packages/spine/src/host.ts#L30) |
| `canReload` | [Source](../../../../packages/spine/src/host.ts#L33) |
| `status` | [Source](../../../../packages/spine/src/host.ts#L36) |
| `extensions` | [Source](../../../../packages/spine/src/host.ts#L41) |
| `start` | [Source](../../../../packages/spine/src/host.ts#L71) |
| `setEnabled` | [Source](../../../../packages/spine/src/host.ts#L91) |
| `reload` | [Source](../../../../packages/spine/src/host.ts#L119) |
| `withResources` | [Source](../../../../packages/spine/src/host.ts#L145) |
| `handle` | [Source](../../../../packages/spine/src/host.ts#L163) |
| `close` | [Source](../../../../packages/spine/src/host.ts#L178) |

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition), [`PluginService`](plugin-service.md#symbol-pluginservice), [`ResourceRegistry`](permissions.md#symbol-resourceregistry).
