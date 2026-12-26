import { spawnSync } from "node:child_process";
import { QuickJS } from "quickjs-wasi";
import { expect, test, vi } from "vitest";
import { loadQuickJSWasm, serveCodemodeRemote } from "../src/index.ts";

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

test("the VM is released if the final exchange throws after a host call", async () => {
	const dispose = vi.spyOn(QuickJS.prototype, "dispose");
	try {
		await serveCodemodeRemote(
			{
				data: {
					code: "return await tools.value();",
					tools: [{ name: "value", jsName: "value", description: "" }],
					globals: [],
					store: {},
					memoryLimitBytes: undefined,
				},
			},
			([message]) => {
				if (message?.type !== "call") throw new Error("Host closed after replying");
				return Promise.resolve({ type: "result", id: message.id, ok: true, payload: "42" });
			},
			{ wasm: loadQuickJSWasm() },
		);
		expect(dispose).toHaveBeenCalledOnce();
	} finally {
		dispose.mockRestore();
	}
});

test.each(["stop", "reject"])("a %s during an output flush prevents later calls and completion", async (mode) => {
	const sent: string[] = [];
	await serveCodemodeRemote(
		{
			data: {
				code: 'text("ready"); void tools.local(); exit();',
				tools: [{ name: "local", jsName: "local", description: "" }],
				globals: [],
				memoryLimitBytes: undefined,
				store: {},
			},
		},
		async (batch) => {
			sent.push(...batch.map((message) => message.type));
			if (mode === "reject") throw new Error("Connection closed");
			return { type: "stop" };
		},
		{ wasm: loadQuickJSWasm() },
	);
	expect(sent).toEqual(["output"]);
});

test.each([1, 2])("a rejection at batch %i stops queued output and the terminal result", async (rejected) => {
	const batches: number[] = [];
	await serveCodemodeRemote(
		{
			data: {
				code: 'for (let n = 0; n < 2001; n++) text("item"); return 7;',
				tools: [],
				globals: [],
				memoryLimitBytes: undefined,
				store: {},
			},
		},
		async (batch) => {
			batches.push(batch.length);
			if (batches.length === rejected) throw new Error("Connection closed");
			return null;
		},
		{ wasm: loadQuickJSWasm() },
	);
	expect(batches).toEqual(Array(rejected).fill(1000));
});
