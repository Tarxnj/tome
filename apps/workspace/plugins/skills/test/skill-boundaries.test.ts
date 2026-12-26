import * as http from "@tome/spine/http";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it, vi, expect } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { projectSkills, reviewSkills } from "../server/project-skills.js";

vi.mock("@tome/spine/http", async (original) => ({ ...(await original<typeof http>()) }));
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

it("distinguishes absent, replaced and unreadable skill folders and respects tool limits", async () => {
	const {
		server: { db },
	} = await startServer();
	const agent = expectPresent(await db.getAgent("agent-tome"));
	const scan = () => reviewSkills(db, agent);
	expect(await scan()).toEqual([]);
	const parent = join(agent.workspaceDir, ".agents");
	await fs.mkdir(parent, { recursive: true });
	const skills = join(parent, "skills");
	await fs.mkdir(skills);
	vi.spyOn(fs, "readdir").mockRejectedValueOnce(new Error("Disk fault"));
	await expect(scan()).rejects.toThrow("Disk fault");
	await fs.rmdir(skills);
	await fs.symlink(db.dataDir, skills, "dir");
	expect(await scan()).toEqual([]);
	expect(
		await projectSkills(db, {
			startedBy: "user",
			depth: 0,
			readOnly: false,
			agentId: agent.id,
			channelId: "channel",
			allowedTools: ["bash"],
		}),
	).toEqual([]);
});
