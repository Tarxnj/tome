import { execFileSync } from "node:child_process";
import { fauxProvider } from "@tome/ai";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { createTomeServer } from "../../../src/http/http-server.js";

it("denies paired devices and real guest sessions every review read and write while the owner can comment", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "review-access-"));
	const origin = "https://review.test";
	const host = await createTomeServer({
		dataDir,
		port: 0,
		webDistDir: null,
		phone: { port: 0, origin, sharing: true },
	});
	onTestFinished(async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const model = fauxProvider({ provider: "owner-review", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(model.provider);
	await host.db.updateSettings({ defaultProvider: "owner-review", defaultModel: "test" });
	const local = await host.db.createProject({ name: "Private review", projectMachine: "" });
	const project = { ...local, id: "Studio.private_2" };
	await host.db.sqlite.run("UPDATE tome_app_agents SET id=? WHERE id=?", project.id, local.id);
	const chat = await host.runtime.createChannel({ agentId: project.id });
	const git = (...args: string[]) => execFileSync("git", args, { cwd: project.workspaceDir, encoding: "utf8" });
	git("init", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "local@example.invalid");
	git("commit", "--allow-empty", "-m", "Start");
	await writeFile(join(project.workspaceDir, "private.txt"), "host only\n");
	const owner = (path: string, payload?: unknown) =>
		fetch(host.url + path, {
			method: payload ? "POST" : "GET",
			headers: { "x-tome-token": host.token },
			body: JSON.stringify(payload),
		});
	const repo = `/api/projects/${project.id}/git?channel=${chat.id}`;
	const endpoint = repo.replace("/git?", "/git/reviews?");
	const listing = await owner(repo);
	expect(listing.status).toBe(200);
	const { snapshot } = await listing.json();
	const action = {
		kind: "comment",
		requestId: randomUUID(),
		selection: { kind: "working", snapshot, staged: false },
		path: "private.txt",
		anchor: { side: "new", line: 1 },
		body: "Host discussion",
	};
	const review = await (await owner(endpoint, action)).json();
	expect(review.threads).toHaveLength(1);
	await writeFile(join(project.workspaceDir, "private.txt"), "preamble\nhost only\n");
	const latest = await (await owner(repo)).json();
	const move = {
		kind: "move",
		requestId: randomUUID(),
		review: review.id,
		thread: review.threads[0].id,
		version: 1,
		path: action.path,
		selection: { ...action.selection, snapshot: latest.snapshot },
		anchor: { side: "new", line: 2 },
	};
	const phone = `http://127.0.0.1:${host.phonePort}`;
	const code = await (await owner("/api/devices/pair", {})).json();
	const paired = await fetch(`${phone}/pair`, {
		method: "POST",
		headers: { origin },
		body: new URLSearchParams({ name: "Review phone", code: code.code }),
		redirect: "manual",
	});
	expect(paired.status).toBe(303);
	const deviceCookie = expectPresent(expectPresent(paired.headers.get("set-cookie")).split(";")[0]);
	const invitation = await (
		await owner(`/api/channels/${chat.id}/sharing`, { name: "Reviewer", role: "viewer" })
	).json();
	const link = new URL(invitation.url);
	const session = await fetch(`${phone}/api${link.pathname}/join`, {
		method: "POST",
		headers: { origin },
		body: JSON.stringify({ token: link.hash.slice(1) }),
	});
	expect(session.status).toBe(200);
	expect(
		(
			await owner(endpoint, {
				kind: "send",
				requestId: randomUUID(),
				review: review.id,
				threads: [{ id: review.threads[0].id, version: 1 }],
			})
		).status,
	).toBe(403);
	const guestCookie = expectPresent(expectPresent(session.headers.get("set-cookie")).split(";")[0]);
	for (const path of [
		endpoint,
		`${endpoint}&id=${review.id}`,
		`${endpoint}&snapshot=${latest.snapshot}&file=private.txt`,
	]) {
		for (const payload of [undefined, action, move]) {
			const method = payload ? "POST" : "GET";
			expect(
				(
					await fetch(phone + path, {
						method,
						headers: { origin, cookie: deviceCookie },
						...(payload && { body: JSON.stringify(payload) }),
					})
				).status,
			).toBe(403);
			expect(
				(
					await fetch(phone + path, {
						method,
						headers: { origin, cookie: guestCookie },
						...(payload && { body: JSON.stringify(payload) }),
					})
				).status,
			).toBe(401);
			expect(
				(
					await fetch(host.url + path, {
						method,
						headers: { cookie: guestCookie },
						...(payload && { body: JSON.stringify(payload) }),
					})
				).status,
			).toBe(401);
		}
	}
	expect(
		(await fetch(host.url + endpoint, { headers: { "x-tome-token": host.token, origin: "https://elsewhere.test" } }))
			.status,
	).toBe(403);
	expect((await (await owner(`${endpoint}&id=${review.id}`)).json()).threads).toHaveLength(1);
	expect((await (await owner(endpoint, move)).json()).threads[0]).toMatchObject({
		version: 2,
		origin: { review: review.id, quote: "host only" },
	});
	expect(git("status", "--porcelain").trim()).toBe("?? private.txt");
	expect(await host.runtime.deleteChannel(chat.id)).toBe(true);
	expect((await owner(endpoint)).status).toBe(404);
	for (const table of [
		"tome_app_git_reviews",
		"tome_app_git_threads",
		"tome_app_git_review_requests",
		"tome_app_git_thread_locations",
	])
		expect(await host.db.sqlite.all(`SELECT 1 FROM ${table}`)).toEqual([]);
});
