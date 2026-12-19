import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test.each(["result", "call", "startup"] as const)(
	"the remote service settles when its %s exchange throws synchronously",
	(phase) => {
		const source = `
import { serveCodemodeRemote, loadQuickJSWasm } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
let exchanges = 0;
await serveCodemodeRemote({ data: {
  code: ${JSON.stringify(phase === "call" ? "return tools.local();" : "return 42;")},
  tools: [{ name: "local", jsName: "local", description: "Local fixture" }],
  globals: [], memoryLimitBytes: undefined, store: {}
}}, () => {
  exchanges++;
  throw new Error("Local exchange unavailable");
}, { wasm: ${phase === "startup" ? 'Promise.reject(new Error("Local module unavailable"))' : "loadQuickJSWasm()"} });
if (exchanges !== 1) throw new Error("Unexpected exchange count: " + exchanges);
process.stdout.write("settled");
`;
		const result = spawnSync(
			process.execPath,
			["--experimental-strip-types", "--input-type=module", "--eval", source],
			{
				encoding: "utf8",
				timeout: 5000,
			},
		);
		expect(result.error).toBeUndefined();
		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout).toBe("settled");
	},
);
