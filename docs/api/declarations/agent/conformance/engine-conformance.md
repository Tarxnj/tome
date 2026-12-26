# packages/agent/src/conformance/engine-conformance.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conformance/engine-conformance.ts`](../../../../../packages/agent/src/conformance/engine-conformance.ts).

## Symbol `EngineConformanceRunner`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/conformance/engine-conformance.ts#L12).

```ts
export interface EngineConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly it: (name: string, test: () => Promise<void>) => unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `describe` | [Source](../../../../../packages/agent/src/conformance/engine-conformance.ts#L13) |
| `it` | [Source](../../../../../packages/agent/src/conformance/engine-conformance.ts#L14) |

## Symbol `registerEngineConformance`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conformance/engine-conformance.ts#L17).

```ts
export declare function registerEngineConformance(runner: EngineConformanceRunner, name: string, withEngine: (use: (engine: DurableEngine) => Promise<void>) => Promise<void>): void;
```

Referenced declarations: [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineConformanceRunner`](engine-conformance.md#symbol-engineconformancerunner).
