# packages/environments/src/conformance/contract.ts

[API index](../../../README.md)

Source: [`packages/environments/src/conformance/contract.ts`](../../../../../packages/environments/src/conformance/contract.ts).

## Symbol `EnvConformanceAssertions`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/conformance/contract.ts#L3).

```ts
export interface EnvConformanceAssertions {
	ok(value: unknown, message?: string): void;
	strictEqual(actual: unknown, expected: unknown): void;
	deepEqual(actual: unknown, expected: unknown): void;
	partialDeepEqual(actual: unknown, expected: unknown): void;
	greaterThan(actual: number, expected: number): void;
	rejects(operation: Promise<unknown>, messageIncludes: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `ok` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L4) |
| `strictEqual` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L5) |
| `deepEqual` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L6) |
| `partialDeepEqual` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L7) |
| `greaterThan` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L8) |
| `rejects` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L9) |

## Symbol `EnvConformanceCase`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/conformance/contract.ts#L23).

```ts
export interface EnvConformanceCase {
	readonly name: string;
	readonly timeoutMs?: number;
	run(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L24) |
| `timeoutMs` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L25) |
| `run` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L26) |

## Symbol `EnvConformanceOptions`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/conformance/contract.ts#L12).

```ts
export interface EnvConformanceOptions {
	readonly assertions: EnvConformanceAssertions;
	readonly withEnv: EnvConformanceProvider;
	/** POSIX interpreter and flags used by the argument-vector fixtures. */
	readonly shell?: readonly string[];
	/** Interpreter used by the environment for string commands. Defaults to POSIX. */
	readonly commandShell?: "posix" | "powershell";
	readonly symlinks?: boolean;
	readonly listFiles?: boolean;
	readonly createFile?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `assertions` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L13) |
| `withEnv` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L14) |
| `shell` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L16) |
| `commandShell` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L18) |
| `symlinks` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L19) |
| `listFiles` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L20) |
| `createFile` | [Source](../../../../../packages/environments/src/conformance/contract.ts#L21) |

Referenced declarations: [`EnvConformanceAssertions`](contract.md#symbol-envconformanceassertions), [`EnvConformanceProvider`](contract.md#symbol-envconformanceprovider).

## Symbol `EnvConformanceProvider`

Kind: type.

[Source declaration](../../../../../packages/environments/src/conformance/contract.ts#L11).

```ts
export type EnvConformanceProvider = (use: (env: ExecutionEnv) => Promise<void>) => Promise<void>;
```

Referenced declarations: [`ExecutionEnv`](../execution-env.md#symbol-executionenv).
