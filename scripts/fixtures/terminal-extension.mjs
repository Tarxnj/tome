import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import { createPluginHttpHandler, PluginHttpRouter } from "@tome/kit/http/plugins";
import { discoverTerminals, terminalCatalog } from "@tome/kit/terminal";

const origin = "https://example.test";
let admitted = true;
const http = terminalCatalog(
	[
		{
			name: "tasks",
			source: 'return { title: "My tasks", lines: [load("view")], status: "Ready", actions: ["refresh"] }',
			actions: ["refresh"],
		},
	],
	() => admitted,
);
const router = new PluginHttpRouter([{ http, plugin: "tasks", revision: 1, invoke: (use) => use() }]);
const send = createPluginHttpHandler({ origin, authenticate: () => "member" }, router);
const options = { url: `${origin}/terminal`, send };
const workers = new Set();
let starts = 0;
process.on("worker", (worker) => {
	starts++;
	workers.add(worker);
	worker.once("exit", () => workers.delete(worker));
});
for (let round = 0; round < 3; round++) {
	admitted = true;
	const [view] = await discoverTerminals(options);
	const input = Object.assign(new PassThrough(), {
		isTTY: true,
		isRaw: false,
		setRawMode(raw) {
			this.isRaw = raw;
		},
	});
	const output = Object.assign(new PassThrough(), { isTTY: true, rows: 9, columns: 40 });
	let frame = "";
	output.on("data", (chunk) => {
		frame = (frame + chunk).split("\x1b[2J").at(-1);
	});
	let actions = 0;
	const controller = new AbortController();
	const session = view.launch(
		{
			read: async () => "One task",
			actions: [
				{
					id: "refresh",
					label: "Refresh",
					async run() {
						actions++;
					},
				},
			],
		},
		{ input, output, signal: controller.signal },
	);
	async function expectFrame(text) {
		const end = Date.now() + 10000;
		while (!frame.includes(text)) {
			assert.ok(Date.now() < end, `Missing terminal frame ${text} in ${JSON.stringify(frame)}`);
			await wait(10);
		}
	}
	try {
		await expectFrame("Refresh");
		input.write("\r");
		await expectFrame("Allow action");
		input.write("\x1b[B\r");
		await expectFrame("Ready");
		assert.equal(actions, 1);
		input.write("\r");
		await expectFrame("Allow action");
		admitted = false;
		input.write("\x1b[B\r");
		await expectFrame("Terminal unavailable");
		assert.deepEqual(await discoverTerminals(options), []);
		assert.equal(actions, 1);
	} finally {
		controller.abort();
		await session;
	}
	assert.ok(starts > round);
	assert.equal(workers.size, 0);
	assert.equal(input.isRaw, false);
	assert.equal(output.listenerCount("resize"), 0);
}
console.log("Terminal actions honored revocation and released all render workers.");
