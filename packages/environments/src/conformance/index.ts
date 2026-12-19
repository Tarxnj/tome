import { createExpectAssertions, type ExpectLike } from "./assertions.ts";
import { createEnvConformance } from "./env-conformance.ts";
import type { EnvConformanceOptions, EnvConformanceProvider } from "./contract.ts";

export { createExpectAssertions, type ExpectLike };
export { createEnvConformance };
export type {
	EnvConformanceAssertions,
	EnvConformanceCase,
	EnvConformanceOptions,
	EnvConformanceProvider,
} from "./contract.ts";

export interface ConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly expect: ExpectLike;
	readonly it: (name: string, test: () => Promise<void>, timeoutMs?: number) => unknown;
}

export function registerEnvConformance(
	runner: ConformanceRunner,
	name: string,
	withEnv: EnvConformanceProvider,
	options: Pick<EnvConformanceOptions, "shell" | "symlinks" | "listFiles"> = {},
): void {
	const cases = createEnvConformance({ ...options, assertions: createExpectAssertions(runner.expect), withEnv });
	runner.describe(name, () => {
		for (const test of cases) runner.it(test.name, test.run, test.timeoutMs);
	});
}
