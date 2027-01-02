import * as http from "@tome/kit/http";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it, vi, expect } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { projectSkills } from "../server/project-skills.js";

vi.mock("@tome/kit/http", async (original) => ({ ...(await original<typeof http>()) }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }));
afterEach(() => {
	vi.restoreAllMocks();
});

it("protects a named personal skill from a conflicting project grant", async () => {
	const { api } = await startServer();
	const slug = "receipts";
	const path = `/api/skills/${slug}`;
	expect((await api(path)).status).toBe(404);
	const choice = { slug, revision: "a".repeat(64), enabled: true };
	const skill = { slug, title: "Review", instructions: "Check dates", summary: "", agentIds: [] };
	expect((await api("/api/skills", { method: "POST", body: JSON.stringify(skill) })).status).toBe(201);
	expect((await api("/api/skills/project/agent-tome", { method: "PUT", body: JSON.stringify(choice) })).status).toBe(
		409,
	);
	expect((await api(path)).data).toMatchObject(skill);
});

it("accepts only one creation for a command without replacing its instructions or visibility", async () => {
	const { api } = await startServer();
	const first = {
		slug: "review",
		title: "Review",
		instructions: "Read the notes",
		agentIds: ["agent-tome"],
		discoverable: true,
	};
	const second = {
		slug: "review",
		title: "Review again",
		instructions: "Read the code",
		agentIds: [],
		shareWithPeers: true,
	};
	const create = (body: object) => api("/api/skills", { method: "POST", body: JSON.stringify(body) });
	const results = await Promise.all([create(first), create(second)]);
	expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
	const saved = results.find((r) => r.status === 201);
	expect((await api("/api/skills/review")).data).toEqual(saved?.data);
});

it("applies partial edits without restoring revoked access or recreating a deleted skill", async () => {
	const { api } = await startServer();
	const skill = { slug: "invoice", title: "Invoice", instructions: "Check amounts", shareWithPeers: true };
	const path = "/api/skills/invoice";
	const patch = (body: object) => api(path, { method: "PATCH", body: JSON.stringify(body) });
	expect((await api("/api/skills", { method: "POST", body: JSON.stringify(skill) })).status).toBe(201);
	const read = http.readJsonBody;
	const body = vi.spyOn(http, "readJsonBody");
	body.mockImplementationOnce(async (req) => {
		expect((await patch({ shareWithPeers: false, agentIds: ["agent-tome"] })).status).toBe(200);
		return read(req);
	});
	expect((await patch({ title: "Edited" })).data).toMatchObject({
		title: "Edited",
		shareWithPeers: false,
		agentIds: ["agent-tome"],
	});
	body.mockImplementationOnce(async (req) => {
		expect((await api(path, { method: "DELETE" })).status).toBe(200);
		return read(req);
	});
	expect((await patch({ title: "Late edit" })).status).toBe(404);
	expect((await api(path)).status).toBe(404);
});

it.each([
	["prompts", ".tome", "templates"],
	["skills", ".agents", "project"],
])(
	"keeps %s lookup empty for absent and linked folders, and reports genuine read failures",
	async (kind, parent, route) => {
		const {
			server: { db },
			api,
		} = await startServer();
		const agent = expectPresent(await db.getAgent("agent-tome"));
		const list = () => api(`/api/skills/${route}/${agent.id}`);
		const folder = join(agent.workspaceDir, parent, kind);
		const empty = { status: 200, data: [] };
		expect(await list()).toEqual(empty);
		await fs.mkdir(folder, { recursive: true });
		vi.spyOn(fs, "readdir").mockRejectedValueOnce(new Error(`Cannot read ${folder}`));
		expect(await list()).toEqual({
			status: 503,
			data: { error: `Could not list project ${kind}. Check the folder and try again.` },
		});
		expect(await list()).toEqual(empty);
		await fs.rmdir(folder);
		await fs.symlink(db.dataDir, folder, "dir");
		expect(await list()).toEqual(empty);
	},
);

it("does not read project commands for a tool-restricted worker", async () => {
	const {
		server: { db },
	} = await startServer();
	const agent = expectPresent(await db.getAgent("agent-tome"));
	expect(
		await projectSkills(
			db,
			{
				startedBy: "user",
				depth: 0,
				readOnly: false,
				agentId: agent.id,
				channelId: "channel",
				allowedTools: ["bash"],
			},
			[{ name: "read" }],
		),
	).toEqual([]);
});

it("keeps valid command files when nearby headers are ambiguous, unsupported or incomplete", async () => {
	const {
		server: { db },
		api,
	} = await startServer();
	const agent = expectPresent(await db.getAgent("agent-tome"));
	const prompts = join(agent.workspaceDir, ".tome", "prompts");
	const skills = join(agent.workspaceDir, ".agents", "skills");
	await fs.mkdir(prompts, { recursive: true });
	for (const [name, body] of Object.entries({
		weekly: "---\n# start small\ntitle: 'One week'\n---\nBegin",
		invoice: '---\n\ndescription: "For work"\n---\nInvoice',
		duplicate: "---\ntitle: One\ntitle: Two\n---\ninvalid",
		incomplete: "---\ntitle: Two\ninvalid",
		unknown: "---\ntools: write\n---\ninvalid",
		blank: "---\ntitle: ''\n---\ninvalid",
		broken: "---\nmissing delimiter\n---\ninvalid",
		long: "x".repeat(16_001),
	}))
		await fs.writeFile(join(prompts, `${name}.md`), body);
	for (const [slug, text] of Object.entries({
		budget: "---\nname: budget\ndescription: Expenses\ncategory: finance\n---\nReview",
		repeat: "---\nname: repeat\nname: repeat\ndescription: test\n---\ninvalid",
		other: "missing",
		bad: "---\nname: bad\ndescription: test\ndisable-model-invocation: sometimes\n---\ninvalid",
	})) {
		const folder = join(skills, slug);
		await fs.mkdir(folder, { recursive: true });
		await fs.writeFile(join(folder, "SKILL.md"), text);
	}
	expect((await api("/api/skills/templates/agent-tome")).data).toMatchObject([
		{ slug: "invoice", title: "invoice", summary: "For work" },
		{ slug: "weekly", title: "One week", summary: "" },
	]);
	expect((await api("/api/skills/project/agent-tome")).data).toMatchObject([{ slug: "budget", summary: "Expenses" }]);
	await db.updateAgent(agent.id, { enabledTools: [] });
	for (const route of ["project", "templates"])
		expect((await api(`/api/skills/${route}/agent-tome`)).data).toEqual([]);
});
