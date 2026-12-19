import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const panel = Array.from(
	{ length: 120 },
	(_, i) => `<tr><td>Budget item ${i}</td><td><progress value="${i}" max="120"></progress></td></tr>`,
).join("");
function source(name, version) {
	return `let calls=0;
	export default {
		name:"${name}",
		bundle:{apiVersion:1,version:"${version}",start(){return {
			handle({res}) {res.end(JSON.stringify({version:"${version}",calls}));return true}
		}}},
		tools:[{name:"${name}",description:"Read the budget",parameters:{type:"object",properties:{}},
			async execute(){calls++;return {output:[{type:"text",text:"${name}"}]}}}],
		ui:{id:"${name}",name:"${name}",views:["panel"],html:${JSON.stringify(`<table><caption>${name} v${version}</caption>${panel}</table>`)}},
		toolView:{id:"${name}",name:"${name}",tool:"${name}",card:"<p>${version}</p>"}
	};`;
}

async function run(dataDir, count, phase) {
	const names = Array.from({ length: count }, (_, i) => `budget${i}`);
	const files = names.map((name) => join(dataDir, `${name}.mjs`));
	const offer = (version) => Promise.all(names.map((name, i) => writeFile(files[i], source(name, version))));
	if (phase === "install") await offer("1");
	const start = performance.now();
	const { createTomeServer } = await import("../apps/workspace/server/dist/src/http/http-server.js");
	const host = await createTomeServer({ port: 0, webDistDir: null, dataDir, offeredExtensions: files });
	const request = async (path, body) => {
		const response = await fetch(`${host.url}/api/${path}`, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: body && JSON.stringify(body),
		});
		const text = await response.text();
		assert.equal(response.status, 200, text.slice(0, 200));
		return JSON.parse(text);
	};
	const result = { count, phase };
	async function change(action) {
		const items = await request("host-modules");
		assert.equal(items.length, count);
		const durations = [];
		for (const { id, sourceRevision } of items) {
			const before = performance.now();
			const list = await request("host-modules", { action, id, sourceRevision });
			durations.push(performance.now() - before);
			const selected = list.find((item) => item.id === id);
			assert.equal(selected.enabled, !["disable", "remove"].includes(action));
			assert.equal(selected.installed, action !== "remove");
		}
		const totalMs = durations.reduce((a, b) => a + b, 0);
		durations.sort((a, b) => a - b);
		result[action] = {
			totalMs,
			p50Ms: durations[Math.ceil(count / 2) - 1],
			p95Ms: durations[Math.ceil(count * 0.95) - 1],
		};
	}
	async function check(version) {
		const views = await request("extension-views");
		const expected = version ? names : [];
		assert.deepEqual(
			views.bundles,
			expected.map((name) => ({ name, version })),
		);
		assert.deepEqual(
			views.tools.map((item) => item.tool),
			expected,
		);
		assert.deepEqual(
			views.ui.map((item) => item.id),
			expected,
		);
		assert.deepEqual(host.runtime.extensionTools, expected);
		for (const entry of views.ui) assert.ok(entry.html.includes(`${entry.id} v${version}`));
		for (const entry of views.tools) assert.equal(entry.card, `<p>${version}</p>`);
	}
	try {
		if (phase === "install") {
			await change("install");
			await check("1");
		} else {
			await check("1");
			result.startToViewsMs = performance.now() - start;
			result.rssMiB = process.memoryUsage.rss() / 1048576;
			if (!count) return result;
			await offer("2");
			await change("update");
			await check("2");
			await change("disable");
			await check();
			await change("enable");
			await check("2");
			const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import("@tome/ai");
			const provider = fauxProvider();
			host.auth.models.setProvider(provider.provider);
			await host.db.updateSettings({
				defaultProvider: provider.getModel().provider,
				defaultModel: provider.getModel().id,
			});
			const agentId = "agent-tome";
			await host.db.updateAgent(agentId, { enabledTools: names });
			const channel = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
			provider.setResponses([
				fauxAssistantMessage(
					names.map((name) => fauxToolCall(name, {}, { id: name })),
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Done"),
			]);
			await host.runtime.sendMessage(channel.id, { content: "Read each budget." });
			const deadline = Date.now() + 30000;
			while (await host.runtime.isChannelRunning(channel.id)) {
				assert.ok(Date.now() < deadline, "Extension calls timed out");
				await sleep(20);
			}
			for (const name of names) assert.deepEqual(await request(`extensions/${name}`), { version: "2", calls: 1 });
			result.verifiedTools = names.length;
			await change("remove");
			await check();
		}
	} finally {
		await host.close();
	}
	return result;
}

if (process.send) {
	const [dir, count, phase] = process.argv.slice(2);
	console.log(JSON.stringify(await run(dir, Number(count), phase)));
} else {
	for (const count of [0, 10, 25, 50]) {
		const dir = await mkdtemp(join(tmpdir(), "tome-extension-bench-"));
		try {
			for (const phase of ["install", "restart"]) {
				const child = fork(new URL(import.meta.url), [dir, String(count), phase]);
				const [code] = await once(child, "exit");
				assert.equal(code, 0, `Extension benchmark failed at ${count} during ${phase}`);
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}
}
