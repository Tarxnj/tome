import type { ExecutionEnv } from "../execution-env.ts";

export interface EnvConformanceAssertions {
	ok(value: unknown, message?: string): void;
	strictEqual(actual: unknown, expected: unknown): void;
	deepEqual(actual: unknown, expected: unknown): void;
	partialDeepEqual(actual: unknown, expected: unknown): void;
	greaterThan(actual: number, expected: number): void;
	rejects(operation: Promise<unknown>, messageIncludes: string): Promise<void>;
}
export type EnvConformanceProvider = (use: (env: ExecutionEnv) => Promise<void>) => Promise<void>;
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
export interface EnvConformanceCase {
	readonly name: string;
	readonly timeoutMs?: number;
	run(): Promise<void>;
}
