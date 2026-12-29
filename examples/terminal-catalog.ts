import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { CodemodeSandbox } from "@tome/codemode";
import { listenHttp, closeHttp, fetchListener } from "@tome/kit/http";
import { PluginHttpRouter, createPluginHttpHandler } from "@tome/kit/http/plugins";
import { terminalCatalog, discoverTerminals } from "@tome/kit/terminal";

const http = terminalCatalog(
	[
		{
			name: "releases",
			actions: ["advance"],
			source:
				'return {title:"Releases",lines:[],content:[{kind:"markdown",source:"## Release checklist\\n"+load("view")}],status:"Enter to review · /quit",actions:["advance"]}',
		},
	],
	(role: string) => role === "maintainer",
);
const views = new PluginHttpRouter([{ plugin: "releases", revision: 1, http, invoke: (run) => run() }]);
const token = `Bearer ${randomUUID()}`;
const server = createServer();
try {
	const port = await listenHttp(server);
	const origin = `http://127.0.0.1:${port}`;
	server.on(
		"request",
		fetchListener(
			origin,
			createPluginHttpHandler(
				{
					origin,
					authenticate: (request) => (request.headers.get("authorization") === token ? "maintainer" : undefined),
				},
				views,
			),
		),
	);
	const catalog = await discoverTerminals({ url: `${origin}/terminal`, headers: { authorization: token } });
	const release = catalog.find((entry) => entry.name === "releases");
	assert(release);
	let step = 0;
	const tasks = ["Run tests", "Review build", "Check release notes"];
	const interactive = process.stdin.isTTY && process.stdout.isTTY && !process.argv.includes("--smoke");
	await release.launch(
		{
			Sandbox: CodemodeSandbox,
			async read() {
				return tasks.map((task, index) => `- [${index < step ? "x" : " "}] ${task}`).join("\n");
			},
			actions: [
				{
					id: "advance",
					label: "Complete next item",
					async run() {
						step = Math.min(tasks.length, step + 1);
					},
				},
			],
		},
		{ mode: interactive ? "interactive" : "plain", mouse: true, capabilities: { color: !process.env.NO_COLOR } },
	);
} finally {
	await closeHttp([server]);
}
