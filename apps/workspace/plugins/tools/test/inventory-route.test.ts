import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";

interface Inventory {
	agents: { id: string; selected: string[]; available: string[] }[];
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it("keeps the tool inventory available when one project loses machine access", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: "/srv/studio" }));
	const { server, api } = await startServer();
	const denied = await server.db.createProject({ name: "Studio", projectMachine: "studio", enabledTools: ["bash"] });
	const paused = await server.db.createProject({ name: "Paused", enabledTools: ["bash"] });
	await server.db.updateAgent(paused.id, { paused: true });
	expect(
		(
			await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({ machine: "studio", revision: 0, agents: [] }),
			})
		).status,
	).toBe(200);
	const inventory = await api<Inventory>("/api/tools");
	expect(inventory.status).toBe(200);
	expect(inventory.data.agents).toContainEqual({ id: denied.id, selected: ["bash"], available: [] });
	expect(inventory.data.agents).toContainEqual({ id: paused.id, selected: ["bash"], available: [] });
	expect(inventory.data.agents.find(({ id }) => id === "agent-tome")?.available).toContain("bash");
	await expect(server.runtime.availableTools(denied, false)).rejects.toThrow("access to studio");
	expect(
		(
			await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({ machine: "studio", revision: 1, agents: [denied.id] }),
			})
		).status,
	).toBe(200);
	const restored = await api<Inventory>("/api/tools");
	expect(restored.status).toBe(200);
	expect(restored.data.agents).toContainEqual({ id: denied.id, selected: ["bash"], available: ["bash"] });
});

it("does not turn unrelated inventory failures into an empty tool list", async () => {
	const { server, api } = await startServer();
	vi.spyOn(server.runtime, "availableTools").mockRejectedValueOnce(Error("Inventory unavailable"));
	expect((await api("/api/tools")).status).toBe(500);
});
