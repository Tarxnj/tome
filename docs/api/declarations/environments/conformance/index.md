# packages/environments/src/conformance/index.ts

[API index](../../../README.md)

Source: [`packages/environments/src/conformance/index.ts`](../../../../../packages/environments/src/conformance/index.ts).

## Symbol `ConformanceRunner`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/conformance/index.ts#L14).

```ts
export interface ConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly expect: ExpectLike;
	readonly it: (name: string, test: () => Promise<void>, timeoutMs?: number) => unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `describe` | [Source](../../../../../packages/environments/src/conformance/index.ts#L15) |
| `expect` | [Source](../../../../../packages/environments/src/conformance/index.ts#L16) |
| `it` | [Source](../../../../../packages/environments/src/conformance/index.ts#L17) |

Referenced declarations: [`ExpectLike`](assertions.md#symbol-expectlike).

## Symbol `registerEnvConformance`

Kind: function.

[Source declaration](../../../../../packages/environments/src/conformance/index.ts#L20).

```ts
export declare function registerEnvConformance(runner: ConformanceRunner, name: string, withEnv: EnvConformanceProvider, options?: Pick<EnvConformanceOptions, "shell" | "symlinks" | "listFiles">): void;
```

Referenced declarations: [`ConformanceRunner`](index.md#symbol-conformancerunner), [`EnvConformanceOptions`](contract.md#symbol-envconformanceoptions), [`EnvConformanceProvider`](contract.md#symbol-envconformanceprovider).
