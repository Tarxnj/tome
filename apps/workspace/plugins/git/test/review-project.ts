import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";

export async function project(autoApprove = false) {
	const { host, request, dispose } = await createTestHost();
	onTestFinished(dispose);
	const project = await host.db.createProject({ name: "Review", projectMachine: "" });
	const chat = await host.runtime.createChannel({
		agentId: project.id,
		...(autoApprove && { approvalMode: "auto_approve" }),
	});
	const root = project.workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "local@example.invalid");
	await writeFile(join(root, "notes.txt"), "before\nkept\n");
	git("add", "notes.txt");
	git("commit", "-m", "First");
	const base = git("rev-parse", "HEAD");
	await writeFile(join(root, "notes.txt"), "after\nkept\n");
	git("commit", "-am", "Second");
	const head = git("rev-parse", "HEAD");
	const url = `/api/projects/${project.id}/git/reviews?channel=${chat.id}`;
	const post = (action: object) =>
		request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(action),
		});
	return { host, request, project, chat, root, git, base, head, url, post };
}

export function comment(base: string, head: string, extra: object = {}) {
	return {
		kind: "comment",
		requestId: randomUUID(),
		selection: { kind: "commits", base, head },
		path: "notes.txt",
		anchor: { side: "new", line: 1 },
		body: "Keep this wording?",
		...extra,
	};
}
