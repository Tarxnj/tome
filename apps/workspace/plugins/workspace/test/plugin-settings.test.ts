import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { ManagedPolicyInfoSchema, readSchema } from "@tome/shared";
import { createTestHost } from "../../../src/extensions/testing.js";
import { definePlugin, sendJson } from "../../../src/extensions/v1.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function configuration() {
	const dir = await mkdtemp(join(tmpdir(), "tome-fields-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const policyFile = join(dir, "managed.json");
	const replace = (scopes: unknown) => writeFile(policyFile, JSON.stringify({ version: 1, label: "Studio", scopes }));
	await replace({});
	return { policyFile, replace };
}
const patch = (value: unknown) => ({
	method: "PATCH",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(value),
});
const path = "/api/plugin-settings/approvals";

it("enforces plugin defaults, personal choices, locks and stale policy at both activity endpoints", async () => {
	const { policyFile, replace } = await configuration();
	await replace({ "plugin:approvals": { defaults: { maxAuditRows: 2 } } });
	const { host, request, dispose } = await createTestHost({ policyFile });
	onTestFinished(dispose);
	const reload = async () =>
		readSchema(
			ManagedPolicyInfoSchema,
			await (await request("/api/managed-policy/reload", { method: "POST" })).json(),
		);
	const list = async (limit: string) => (await request(`/api/audit?limit=${limit}`)).json();
	const csv = () => request("/api/audit/export.csv");
	for (let index = 0; index < 5; index++)
		await host.db.recordAudit({
			agentId: "research",
			agentName: "Research",
			channelId: null,
			startedBy: "system",
			toolName: null,
			action: "Read",
			subject: `Report ${index}`,
			outcome: "allowed",
			decision: "allow",
		});
	expect((await (await request("/api/bootstrap")).json()).managedPolicy.plugins.approvals).toMatchObject({
		maxAuditRows: { source: "policy-default", locked: false, value: 2 },
		allowAuditExport: { source: "default", locked: false, value: true },
	});
	// Several decisions can be committed in one millisecond.
	await host.db.sqlite.run(
		"UPDATE tome_app_audit_events SET created_at = ? WHERE agent_id = ?",
		"2026-04-27T11:00:00.000Z",
		"research",
	);
	const latest = [{ subject: "Report 4" }, { subject: "Report 3" }];
	expect.soft(await list("999")).toMatchObject(latest);
	expect.soft(await (await request("/api/audit?agentId=research")).json()).toMatchObject(latest);
	expect(await list("invalid")).toHaveLength(2);
	expect
		.soft((await (await csv()).text()).split("\n").slice(1))
		.toEqual([expect.stringContaining("Report 4"), expect.stringContaining("Report 3")]);
	for (const change of [{ maxAuditRows: 0 }, { maxAuditRows: "3" }, { other: false }, { allowAuditExport: 0 }, {}])
		expect((await request(path, patch(change))).status).toBe(400);
	expect((await request("/api/plugin-settings/missing", patch({ test: false }))).status).toBe(404);
	expect((await request(path, patch({ maxAuditRows: 4 }))).status).toBe(200);
	expect(await list("3")).toHaveLength(3);
	await replace({ "plugin:approvals": { locks: { allowAuditExport: false }, defaults: { maxAuditRows: 1 } } });
	const fields = (await reload()).plugins?.approvals;
	expect(fields?.allowAuditExport).toMatchObject({ value: false, source: "policy", locked: true });
	expect(fields?.maxAuditRows).toMatchObject({ value: 4, source: "personal", locked: false });
	expect((await csv()).status).toBe(403);
	expect((await request(path, patch({ maxAuditRows: 1, allowAuditExport: true }))).status).toBe(403);
	expect((await request(path, patch({ allowAuditExport: null }))).status).toBe(403);
	expect(await list("100")).toHaveLength(4);
	await replace({ workspace: { locks: { askFirst: true } }, "plugin:approvals": { locks: { maxAuditRows: 1001 } } });
	expect((await reload()).status).toBe("stale");
	expect((await host.db.getSettings()).askFirst).toBe(false);
	expect((await csv()).status).toBe(403);
	await replace({ "plugin:approvals": { locks: { maxAuditRows: 1 } } });
	expect((await reload()).status).toBe("current");
	expect((await request(path, patch({ maxAuditRows: 1 }))).status).toBe(200);
	expect(await list("100")).toHaveLength(1);
	expect((await (await csv()).text()).split("\n")).toHaveLength(2);
	await replace({ "plugin:approvals": { defaults: { maxAuditRows: 2 } } });
	expect((await reload()).plugins?.approvals?.maxAuditRows?.value).toBe(4);
	expect((await request(path, patch({ maxAuditRows: null }))).status).toBe(200);
	expect(await list("100")).toHaveLength(2);
});

function proofing(version: string, options = ["short", "full"]) {
	return definePlugin({
		name: "proofing",
		version,
		reload: "live",
		managedSettings: {
			format: { type: "choice", label: "Review format", options, default: "short" },
		},
		start: ({ db }) => ({
			async handle({ url, res }) {
				if (url.pathname !== "/api/proofing") return false;
				sendJson(res, 200, { version, ...(await db.pluginSettings("proofing")) });
				return true;
			},
		}),
	});
}

it("keeps each host plugin's personal fields across restart and permits compatible live service updates", async () => {
	const { policyFile, replace } = await configuration();
	const { host, request, dispose } = await createTestHost({ policyFile, appExtensions: [proofing("1")] });
	onTestFinished(dispose);
	const values = async () => (await request("/api/proofing")).json();
	expect(await values()).toEqual({ version: "1", format: "short" });
	const url = "/api/plugin-settings/proofing";
	expect((await request(url, patch({ format: "other" }))).status).toBe(400);
	expect((await request(url, patch({ format: "full" }))).status).toBe(200);
	await host.reloadApp(proofing("2"));
	expect(await values()).toEqual({ version: "2", format: "full" });
	await expect(host.reloadApp(proofing("3", ["short"]))).rejects.toThrow(/restart/i);
	expect(await values()).toEqual({ version: "2", format: "full" });
	await replace({ "plugin:proofing": { locks: { format: "short" } } });
	await expect.poll(values).toEqual({ version: "2", format: "short" });
	expect((await request(url, patch({ format: "full" }))).status).toBe(403);
	const dataDir = host.db.dataDir;
	await host.close();
	await replace({});
	const reopened = await createTomeServer({ port: 0, dataDir, webDistDir: null, appExtensions: [proofing("4")] });
	try {
		expect(await reopened.db.pluginSettings("proofing")).toEqual({ format: "full" });
		expect((await reopened.db.managedPolicy()).plugins?.approvals?.allowAuditExport?.value).toBe(true);
	} finally {
		await reopened.close();
	}
});

it("adds plugin preferences to an older workspace without replacing its settings or importing managed values", async () => {
	const { policyFile, replace } = await configuration();
	const { host, dispose } = await createTestHost();
	onTestFinished(dispose);
	const dataDir = host.db.dataDir;
	await host.db.updateSettings({ userName: "Jo" });
	await host.db.sqlite.exec("DROP TABLE tome_app_plugin_preferences; DELETE FROM tome_app_migrations WHERE id>=35;");
	await host.close();
	await replace({ "plugin:approvals": { locks: { allowAuditExport: false } } });
	const upgraded = await createTomeServer({ dataDir, policyFile, webDistDir: null, port: 0 });
	try {
		expect((await upgraded.db.getSettings()).userName).toBe("Jo");
		expect(await upgraded.db.pluginSettings("approvals")).toMatchObject({ allowAuditExport: false });
		expect(await upgraded.db.sqlite.all("SELECT * FROM tome_app_plugin_preferences")).toEqual([]);
	} finally {
		await upgraded.close();
	}
});

it("refuses undeclared plugin scopes and keys before starting any service", async () => {
	const { policyFile, replace } = await configuration();
	for (const scopes of [
		{ "plugin:missing": { defaults: { enabled: true } } },
		{ "plugin:approvals": { defaults: { missing: true } } },
		{ "plugin:approvals": { locks: { allowAuditExport: "no" } } },
	]) {
		await replace(scopes);
		await expect(createTestHost({ policyFile })).rejects.toThrow();
	}
});
