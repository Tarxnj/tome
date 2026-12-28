import { expect, it } from "vitest";
import { watchTaskGraph, readTaskGraph } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { CloudflareWorkflowsEngine, openCloudflareOwnership, type CloudflareInstanceStatus } from "../src/index.ts";

it("follows coordinated workflow instances after reopening, including owners draining children", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const states = new Map<string, CloudflareInstanceStatus>();
	let unavailable = false;
	const instance = (id: string) => ({
		id,
		async status() {
			if (unavailable) throw new Error("Account unavailable");
			const state = states.get(id);
			if (!state) throw new Error("Instance not found");
			return state;
		},
		async sendEvent() {},
		async terminate() {
			states.set(id, { status: "terminated" });
		},
	});
	const binding = {
		async get(id: string) {
			return instance(id);
		},
		async create({ id = "" } = {}) {
			states.set(id, { status: "queued" });
			return instance(id);
		},
	};
	const owner = await openCloudflareOwnership(db);
	const writer = new CloudflareWorkflowsEngine({ binding, ownership: owner });
	const reader = new CloudflareWorkflowsEngine({ binding, ownership: await openCloudflareOwnership(db) });
	try {
		const run = { workflow: "task", input: { conversationId: 7, secret: "private contents" } };
		await writer.startRun({ ...run, runId: "parent" });
		states.delete("parent");
		expect((await readTaskGraph(reader)).nodes).toEqual([]);
		unavailable = true;
		await expect(readTaskGraph(reader)).rejects.toThrow("Account unavailable");
		unavailable = false;
		states.set("parent", { status: "queued" });
		expect((await readTaskGraph(reader)).nodes[0]?.status).toBe("queued");
		if (!writer.startRunForOwner) throw new Error("Missing coordination");
		await writer.startRunForOwner("parent", { ...run, runId: "child" });
		states.set("parent", { status: "running" });
		states.set("child", { status: "waiting" });
		const graph = await watchTaskGraph(reader, { pollIntervalMs: 15 });
		graph.start(async () => {});
		try {
			expect(graph.value.value.rootRunIds).toEqual(["parent"]);
			expect(graph.value.value.nodes.map((n) => [n.runId, n.status])).toEqual([
				["child", "suspended"],
				["parent", "running"],
			]);
			expect(JSON.stringify(graph.value.value)).not.toContain("private contents");
			expect(JSON.stringify(await db.all("SELECT * FROM tome_workflow_tasks"))).not.toContain("private contents");
			await owner.seal("parent");
			await expect.poll(() => graph.value.value.nodes.find((n) => n.runId === "parent")?.status).toBe("completing");
			expect(graph.value.value.nodes.find((n) => n.runId === "parent")?.blocked).toEqual([
				{ kind: "children", runIds: ["child"] },
			]);
			states.set("child", { status: "complete" });
			await owner.seal("child");
			await expect.poll(() => graph.value.value.nodes).toEqual([]);
		} finally {
			await graph.stop();
		}
	} finally {
		await writer.close();
		await reader.close();
		await db.close();
	}
});
it("reports missing discovery honestly on a binding without a shared coordinator", async () => {
	const engine = new CloudflareWorkflowsEngine({
		binding: {
			async create() {
				throw Error();
			},
			async get() {
				throw Error();
			},
		},
	});
	try {
		await expect(readTaskGraph(engine)).rejects.toThrow(/does not support/);
	} finally {
		await engine.close();
	}
});
