import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { createTomeServer } from "../../../src/http/http-server.ts";

const [dataDir, origin] = process.argv.slice(2);

async function waitFor(description, ready) {
	const deadline = performance.now() + 8000;
	while (!(await ready())) {
		if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
		await delay(40);
	}
}

const host = await createTomeServer({ dataDir, port: 0, devMode: true, phone: { port: 0, origin, sharing: true } });
try {
	const model = fauxProvider({ provider: "studio", models: [{ id: "local", name: "Studio" }] });
	host.auth.models.setProvider(model.provider);
	await host.db.updateSettings({ defaultProvider: "studio", defaultModel: "local", onboardingCompleted: true });
	const project = await host.db.createProject({
		name: "Atlas",
		projectMachine: "",
		enabledTools: ["bash", "send_file"],
	});
	const git = (...args) =>
		execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], {
			cwd: project.workspaceDir,
		});
	git("init", "-q");
	git("commit", "--allow-empty", "-qm", "Start");
	const chat = await host.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const call = (name, args) =>
		fauxAssistantMessage([fauxToolCall(name, args, { id: name })], { stopReason: "toolUse" });
	model.setResponses([
		call("bash", { command: "printf '<h1>Shared draft</h1>' > report.html" }),
		call("send_file", { path: "report.html" }),
		fauxAssistantMessage("Ready for review."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Create and share the first draft." });
	await waitFor("the shared draft", async () => !(await host.runtime.isChannelRunning(chat.id)));
	const [file] = await host.db.listChatFiles("report.html", "artifact");
	if (!file || file.channelId !== chat.id) throw new Error("Missing shared draft");
	const owner = async (path, method = "GET", body) =>
		fetch(`${host.url}/api${path}`, { method, headers: { "x-tome-token": host.token }, body: JSON.stringify(body) });
	const repository = await (await owner(`/projects/${project.id}/git`)).json();
	git("add", "report.html");
	git("commit", "-qm", "First draft");
	const reviews = `/projects/${project.id}/git/reviews?channel=${chat.id}`;
	const comparison = await (await owner(`${reviews}&base=HEAD~1&head=HEAD`)).json();
	const review = await owner(reviews, "POST", {
		kind: "comment",
		requestId: crypto.randomUUID(),
		selection: comparison.selection,
		path: "report.html",
		anchor: { side: "new", line: 1 },
		body: "Private review note",
	});
	assert.equal(review.status, 200);
	const reviewPath = `/api${reviews}&id=${(await review.json()).id}`;
	const share = `/channels/${chat.id}/sharing`;
	const invitation = await owner(share, "POST", { name: "Reader", role: "viewer" });
	const link = new URL((await invitation.json()).url);
	const member = `${share}/members/${link.pathname.split("/").at(-1)}`;
	const unavailable = await owner(`${member}/resources/preview/current`, "PUT", { access: "read" });
	const grant = await owner(`${member}/files/${file.id}`, "PUT", { access: "read" });
	const usage = await (await owner(`/channels/${chat.id}/usage`)).json();
	assert.ok(usage.context.parts.some(({ label, tokens }) => label === "Tool results" && tokens > 0));
	const observer = await owner(share, "POST", { name: "Guest", role: "viewer" });
	const guest = new URL((await observer.json()).url);
	const session = `http://127.0.0.1:${host.phonePort}/api${guest.pathname}`;
	const joined = await fetch(`${session}/join`, {
		method: "POST",
		headers: { origin },
		body: JSON.stringify({ token: guest.hash.slice(1) }),
	});
	const cookie = joined.headers.get("set-cookie")?.split(";")[0];
	assert.ok(cookie);
	const request = await fetch(`${session}/agent`, {
		method: "POST",
		headers: { origin, cookie },
		body: JSON.stringify({ nonce: "guest-turn-12345678", body: "Change the report", delivery: "steer" }),
	});
	assert.equal(request.status, 403);
	const preview = `/channels/${chat.id}/preview/app`;
	const start = async (entry) => {
		const response = await owner(preview, "POST", { action: "start", entry });
		assert.equal(response.status, 200, await response.text());
		await waitFor(`the first frame of ${entry}`, async () => {
			const frame = await owner(preview);
			assert.equal(frame.status, 200, `Reading the preview of ${entry}`);
			const { image, error } = await frame.json();
			assert.equal(error, "");
			if (image === "") return false;
			assert.match(image, /^\/9j\//, `Expected a JPEG preview of ${entry}`);
			return true;
		});
	};
	await start("report.html");
	assert.equal((await owner(preview, "POST", { action: "stop" })).status, 200);
	await writeFile(join(project.workspaceDir, "package.json"), JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
	await writeFile(
		join(project.workspaceDir, "dev.cjs"),
		`
		const server = require("node:http").createServer((req,res) => res.end("<title>Private changes</title>"));
		server.listen(+process.env.PORT, process.env.HOST, () => require("node:fs").writeFileSync("server.port",process.env.PORT));
	`,
	);
	await start("package.json");
	process.send({
		folder: project.workspaceDir,
		chat: chat.id,
		reviewPath,
		port: Number(await readFile(join(project.workspaceDir, "server.port"), "utf8")),
		repository,
		link: link.href,
		grant: grant.status,
		unavailable: unavailable.status,
		file: file.id,
	});
} finally {
	await host.close();
}
