import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { builtinModels } from "@tome/ai/providers/all";
import { expect, test } from "vitest";

test.each([
	"docs/framework.md",
	"docs/building-an-agent.md",
	"examples/local-coding-agent.ts",
	"examples/http-sse-server.ts",
])("the Anthropic model in %s exists in the bundled catalog", async (path) => {
	const source = await readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
	const match = /provider: "anthropic", modelId: "([^"]+)"/.exec(source);
	if (!match?.[1]) throw new Error(`No Anthropic model reference in ${path}`);
	expect(builtinModels().getModel("anthropic", match[1])).toBeDefined();
});

test("the framework guide agent runs offline and its tool example answers through a local Anthropic fixture", async () => {
	const guide = await readFile(new URL("../../../docs/framework.md", import.meta.url), "utf8");
	function example(section: string): string {
		const content = guide.split(`\n## ${section}\n`)[1]?.split("\n## ")[0];
		const snippet = content?.match(/```ts\n([\s\S]*?)```/)?.[1];
		if (!snippet) throw new Error(`The framework guide example is missing in ${section}`);
		return snippet;
	}
	const directory = await mkdtemp(join(tmpdir(), "tome-guide-"));
	const requests: unknown[] = [];
	const answer = "Toronto: 21 C and clear";
	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
		const tool = requests.length === 1;
		const events = [
			{
				type: "message_start",
				message: {
					id: `guide-${requests.length}`,
					type: "message",
					role: "assistant",
					model: "claude-sonnet-4-6",
					content: [],
					stop_reason: null,
					stop_sequence: null,
					usage: { input_tokens: 10, output_tokens: 0 },
				},
			},
			{
				type: "content_block_start",
				index: 0,
				content_block: tool
					? { type: "tool_use", id: "guide-weather", name: "lookup_weather", input: {} }
					: { type: "text", text: "" },
			},
			{
				type: "content_block_delta",
				index: 0,
				delta: tool
					? { type: "input_json_delta", partial_json: '{"city":"Toronto"}' }
					: { type: "text_delta", text: answer },
			},
			{ type: "content_block_stop", index: 0 },
			{
				type: "message_delta",
				delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null },
				usage: { output_tokens: 5 },
			},
			{ type: "message_stop" },
		];
		response.writeHead(200, { "content-type": "text/event-stream" });
		response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
	});
	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", resolve);
		});
		const address = server.address();
		if (address === null || typeof address === "string") throw new Error("The guide fixture did not bind a port");
		await symlink(
			fileURLToPath(new URL("../../../node_modules", import.meta.url)),
			join(directory, "node_modules"),
			process.platform === "win32" ? "junction" : "dir",
		);
		await writeFile(join(directory, "agent.mjs"), example("Run an agent"));
		const first = await promisify(execFile)(process.execPath, [join(directory, "agent.mjs")], { timeout: 15_000 });
		expect(first.stdout.trim()).toBe("Hello from tome.");
		await writeFile(join(directory, "quick-start.mjs"), example("Add a tool"));
		await writeFile(
			join(directory, "offline.mjs"),
			`const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname !== "api.anthropic.com") throw new Error("Unexpected guide provider URL: " + url);
  return nativeFetch(new URL(url.pathname + url.search, process.env.TOME_GUIDE_FIXTURE_URL), options);
};
`,
		);
		const result = await promisify(execFile)(
			process.execPath,
			["--import", pathToFileURL(join(directory, "offline.mjs")).href, join(directory, "quick-start.mjs")],
			{
				timeout: 15_000,
				env: {
					...process.env,
					ANTHROPIC_API_KEY: "offline-guide",
					TOME_GUIDE_FIXTURE_URL: `http://127.0.0.1:${address.port}`,
				},
			},
		);
		expect(result.stdout).toContain(answer);
		expect(requests).toHaveLength(2);
		expect(requests[0]).toMatchObject({
			model: "claude-sonnet-4-6",
			tools: expect.arrayContaining([expect.objectContaining({ name: "lookup_weather" })]),
		});
		expect(JSON.stringify(requests[1])).toContain(answer);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await rm(directory, { recursive: true, force: true });
	}
});
