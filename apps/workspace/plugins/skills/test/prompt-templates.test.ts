import { chmod, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import type { Skill } from "@tome/shared";
import { describe, expect, it } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";

async function templateExample(slug: "briefing" | "publish") {
	const guide = await readFile(new URL("../../../docs/connections-and-skills.md", import.meta.url), "utf8");
	const section = guide.split(`.tome/prompts/${slug}.md`)[1];
	const example = section?.match(/```(?:markdown|text)\r?\n([\s\S]*?)\r?\n```/)?.[1];
	if (!example) throw new Error(`No /${slug} example in the skills guide.`);
	return example;
}

async function fixture(slug: "review" | "briefing" | "publish" = "review") {
	const host = await startServer();
	const project = await host.server.db.createProject({ name: "Release work", projectMachine: "" });
	const directory = join(project.workspaceDir, ".tome", "prompts");
	await mkdir(directory, { recursive: true });
	const file = join(directory, `${slug}.md`);
	await writeFile(file, slug === "review" ? "Review {{1}}" : await templateExample(slug));
	const channel = await host.server.runtime.createChannel({ agentId: project.id });
	const path = `/api/skills/templates/${project.id}?channelId=${channel.id}`;
	return { ...host, project, channel, directory, file, path };
}

describe("project prompt commands", () => {
	it("sends the positional /publish example from the guide and keeps its expansion in the transcript", async () => {
		const { api, server, faux, channel, file, path } = await fixture("publish");
		const command = (await api<Skill[]>(path)).data[0];
		expect(command?.template?.arguments).toBe("positional");
		const content = '"new readers" "" tag=ready';
		let request = "";
		faux.setResponses([
			(context) => {
				request = JSON.stringify(context.messages);
				return fauxAssistantMessage("Okay.");
			},
		]);
		const sent = await api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({ content, skillSlug: "publish", templateRevision: command?.template?.revision }),
		});
		expect(sent.status).toBe(200);
		await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
		const renderedPrompt = "Publish notes for new readers.\ntag=ready";
		expect(request).toContain(JSON.stringify(renderedPrompt).slice(1, -1));
		const detail = await server.runtime.getChannelDetail(channel.id);
		expect(detail?.messages[0]).toMatchObject({ content, renderedPrompt });
		await writeFile(file, "---\narguments: invalid\n---\nPublish $@.");
		expect((await api<Skill[]>(path)).data).toEqual([]);
	});

	it("expands the named /briefing example from the guide and keeps the accepted prompt", async () => {
		const { api, server, faux, channel, path } = await fixture("briefing");
		const listed = await api<Skill[]>(path);
		expect(listed.status).toBe(200);
		const command = listed.data[0];
		expect(command).toMatchObject({
			slug: "briefing",
			title: "Prepare a briefing",
			template: { revision: expect.any(String) },
		});
		let received = "";
		faux.setResponses([
			(ctx) => {
				received = JSON.stringify(ctx.messages);
				return fauxAssistantMessage("Reviewed.");
			},
		]);
		const sent = await api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({
				content: '"release notes" risks tests audience="new colleagues"',
				skillSlug: "briefing",
				templateRevision: command?.template?.revision,
			}),
		});
		expect(sent.status).toBe(200);
		await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
		expect(received).toContain("Review release notes for new colleagues. Include risks tests.");
		const detail = await server.runtime.getChannelDetail(channel.id);
		expect(detail?.messages[0]).toMatchObject({
			skillSlug: "briefing",
			templateRevision: command?.template?.revision,
			renderedPrompt: "Review release notes for new colleagues. Include risks tests.",
		});
	});

	it("refuses changed or unavailable files and revoked reading before model admission", async () => {
		const { api, server, channel, path, file, project } = await fixture();
		const command = (await api<Skill[]>(path)).data[0];
		const send = () =>
			api(`/api/channels/${channel.id}/messages`, {
				method: "POST",
				body: JSON.stringify({
					content: "notes",
					skillSlug: "review",
					templateRevision: command?.template?.revision,
				}),
			});
		const restricted = await server.runtime.createChannel({ agentId: project.id, allowedTools: ["edit"] });
		const response = await api(`/api/channels/${restricted.id}/messages`, {
			method: "POST",
			body: JSON.stringify({ content: "notes", skillSlug: "review", templateRevision: command?.template?.revision }),
		});
		expect(response.status).toBe(403);
		expect((await server.runtime.getChannelDetail(restricted.id))?.messages).toHaveLength(0);
		await writeFile(file, "New content {{1}}");
		expect((await send()).status).toBe(409);
		await rm(file);
		expect((await send()).status).toBe(403);
		await writeFile(file, "Review {{1}}");
		await server.db.updateAgent(project.id, { enabledTools: [] });
		expect((await send()).status).toBe(403);
		expect((await api<Skill[]>(path)).data).toEqual([]);
		expect((await server.runtime.getChannelDetail(channel.id))?.messages).toEqual([]);
	});

	it("lists personal templates for the selected profile and rejects mismatches before a chat exists", async () => {
		const { server, api } = await startServer();
		const profile = await server.db.createProfile({ name: "Writer", enabledTools: ["read"] });
		const directory = join(profile.workspaceDir, ".tome", "prompts");
		await mkdir(directory, { recursive: true });
		await writeFile(join(directory, "notes.md"), "Prepare meeting notes.");
		const path = (id: string) => `/api/skills/templates/${profile.id}?profileId=${id}`;
		expect((await api(path(profile.id))).data).toMatchObject([{ slug: "notes" }]);
		expect((await api(path("agent-tome"))).status).toBe(403);
	});

	it("reports missing parameters, keeps saved skill precedence, and refuses a mismatched conversation", async () => {
		const { api, server, channel, path, project } = await fixture();
		const command = (await api<Skill[]>(path)).data[0];
		const sent = await api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({ content: "", skillSlug: "review", templateRevision: command?.template?.revision }),
		});
		expect(sent).toMatchObject({ status: 400, data: { error: "Supply the prompt parameter 1." } });
		const other = await server.runtime.createChannel({ agentId: "agent-tome" });
		expect((await api(`/api/skills/templates/${project.id}?channelId=${other.id}`)).status).toBe(403);
		await server.db.skills.create({
			slug: "review",
			title: "Saved review",
			summary: "",
			instructions: "Saved instructions",
			agentIds: [],
		});
		expect((await api<Skill[]>(path)).data).toEqual([]);
		expect(
			(
				await api(`/api/channels/${channel.id}/messages`, {
					method: "POST",
					body: JSON.stringify({
						content: "notes",
						skillSlug: "review",
						templateRevision: command?.template?.revision,
					}),
				})
			).status,
		).toBe(409);
	});

	it("hides a project prompt directory that links outside the workspace", async () => {
		const { api, directory, path, server } = await fixture();
		await rm(directory, { recursive: true });
		await symlink(server.db.dataDir, directory, "junction");
		expect((await api<Skill[]>(path)).data).toEqual([]);
	});

	it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
		"distinguishes a listing failure from an empty prompt directory",
		async () => {
			const { api, directory, path } = await fixture();
			await chmod(directory, 0o100);
			try {
				const result = await api(path);
				expect(result.status).toBe(503);
				expect(JSON.stringify(result.data)).not.toContain(directory);
			} finally {
				await chmod(directory, 0o700);
			}
			expect((await api<Skill[]>(path)).data.map((s) => s.slug)).toEqual(["review"]);
		},
	);

	it("does not load a template through a symbolic link or an always-ask policy", async () => {
		const { api, server, path, file, directory, project, channel } = await fixture();
		await symlink(file, join(directory, "linked.md"));
		expect((await api<Skill[]>(path)).data.map((item) => item.slug)).toEqual(["review"]);
		await server.db.updateChannel(channel.id, { approvalMode: "ask_always" });
		expect((await api<Skill[]>(path)).data).toEqual([]);
		await server.db.updateAgent(project.id, { toolPolicy: "ask_always" });
	});
});

it("keeps selected references intact when a prompt rearranges its arguments", async () => {
	const { server, api, channel, faux, path, file, project } = await fixture();
	const source = await server.runtime.createChannel({ agentId: project.id });
	const name = 'Editor\'s "June" notes';
	await server.db.updateChannel(source.id, { summary: name });
	await writeFile(file, "Start with {{2}}. Read {{1}} before {{3}}.");
	const command = (await api<Skill[]>(path)).data[0];
	const content = `${name} (chat) design launch`;
	let received = "";
	faux.setResponses([
		(ctx) => {
			received = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	const response = await api(`/api/channels/${channel.id}/messages`, {
		method: "POST",
		body: JSON.stringify({
			skillSlug: "review",
			templateRevision: command?.template?.revision,
			content,
			mentions: [{ kind: "Chat", id: source.id, name, start: 0 }],
		}),
	});
	expect(response.status).toBe(200);
	await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
	const renderedPrompt = `Start with design. Read ${name} (chat) before launch.`;
	expect(received).toContain(JSON.stringify(renderedPrompt).slice(1, -1));
	expect((await server.runtime.getChannelDetail(channel.id))?.messages[0]).toMatchObject({ content, renderedPrompt });
});

it("keeps an omitted chat reference out of the request until the template includes it", async () => {
	const { api, server, channel, path, file, project } = await fixture();
	const source = await server.runtime.createChannel({ agentId: project.id });
	await server.db.updateChannel(source.id, { summary: "Private notes" });
	await writeFile(file, "Review {{1}}.");
	const command = (await api<Skill[]>(path)).data[0];
	const response = await api(`/api/channels/${channel.id}/messages`, {
		method: "POST",
		body: JSON.stringify({
			content: "design Private notes (chat)",
			skillSlug: "review",
			templateRevision: command?.template?.revision,
			mentions: [{ kind: "Chat", id: source.id, name: "Private notes", start: 7 }],
		}),
	});
	expect(response.status).toBe(400);
	expect(response.data).toMatchObject({ error: expect.stringContaining("Private notes") });
	expect((await server.runtime.getChannelDetail(channel.id))?.messages).toEqual([]);
});

it("requires a selected workspace file to appear in the rendered prompt and keeps quoted paths intact", async () => {
	const { api, server, channel, path, file, project, faux } = await fixture();
	const filename = "release plan.md";
	await writeFile(join(project.workspaceDir, filename), "The launch is on Tuesday.");
	const selected = `@"${filename}"#L1`;
	const content = `> @example.md\nReview ${selected}`;
	const send = async (template: string) => {
		await writeFile(file, template);
		const command = (await api<Skill[]>(path)).data[0];
		return api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({
				content,
				skillSlug: "review",
				templateRevision: command?.template?.revision,
				templateExtras: "omit",
			}),
		});
	};
	const omitted = await send("Check {{3}}.");
	expect(omitted.status).toBe(400);
	expect(omitted.data).toMatchObject({ error: expect.stringContaining(filename) });
	expect((await server.runtime.getChannelDetail(channel.id))?.messages).toEqual([]);
	let received = "";
	faux.setResponses([
		(ctx) => {
			received = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	expect((await send("{{3}} {{4}}.")).status).toBe(200);
	await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
	expect(received).toContain("The launch is on Tuesday.");
	expect((await server.runtime.getChannelDetail(channel.id))?.messages[0]?.renderedPrompt).toBe(`Review ${selected}.`);
});

it("requires a decision for unused values and delivers only the reviewed prompt", async () => {
	const { api, server, channel, file, path, faux } = await fixture();
	const command = (await api<Skill[]>(path)).data[0];
	const send = (templateExtras?: string) =>
		api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({
				content: 'checkout urgently --owner="Pat Lee"',
				skillSlug: "review",
				templateRevision: command?.template?.revision,
				templateExtras,
			}),
		});
	const delivered: unknown[] = [];
	faux.setResponses([
		(ctx) => {
			delivered.push(ctx.messages.at(-1)?.content);
			return fauxAssistantMessage("Reviewed.");
		},
		(ctx) => {
			delivered.push(ctx.messages.at(-1)?.content);
			return fauxAssistantMessage("Done.");
		},
	]);
	expect((await send()).status).toBe(400);
	expect((await send("discard")).status).toBe(400);
	const stray = await api(`/api/channels/${channel.id}/messages`, {
		method: "POST",
		body: JSON.stringify({ content: "checkout", templateExtras: "include" }),
	});
	expect(stray.status).toBe(400);
	expect(stray.data).toMatchObject({ error: expect.stringContaining("Choose a prompt template") });
	expect((await server.runtime.getChannelDetail(channel.id))?.messages).toEqual([]);
	for (const choice of ["include", "omit"]) {
		expect((await send(choice)).status).toBe(200);
		await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
	}
	expect(delivered).toEqual(["Review checkout urgently owner=Pat Lee", "Review checkout"]);
	expect((await server.runtime.getChannelDetail(channel.id))?.messages.filter((m) => m.role === "user")).toMatchObject(
		[
			{ templateExtras: "include", renderedPrompt: delivered[0] },
			{ templateExtras: "omit", renderedPrompt: delivered[1] },
		],
	);
	await writeFile(file, "Replace {{1}}");
	expect((await send("include")).status).toBe(409);
});

it("opens a chat with the reviewed text once and treats a different choice as a different request", async () => {
	const { api, server, faux, path, project } = await fixture();
	const revision = (await api<Skill[]>(path)).data[0]?.template?.revision;
	const open = (templateExtras: "include" | "omit") =>
		api<{ channel: { id: string } }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({
				projectId: project.id,
				requestId: "review-open",
				message: "checkout promptly",
				skillSlug: "review",
				templateRevision: revision,
				templateExtras,
			}),
		});
	const prompts: unknown[] = [];
	faux.setResponses([
		({ messages }) => {
			prompts.push(messages.at(-1)?.content);
			return fauxAssistantMessage("Got it.");
		},
	]);
	const first = await open("include");
	expect(first.status).toBe(201);
	const { id } = first.data.channel;
	await expect.poll(() => server.runtime.isChannelRunning(id)).toBe(false);
	expect((await open("include")).data.channel.id).toBe(id);
	expect((await open("omit")).status).toBe(409);
	expect(prompts).toEqual(["Review checkout promptly"]);
	expect(
		(await server.runtime.getChannelDetail(id))?.messages.filter((message) => message.role === "user"),
	).toHaveLength(1);
});
