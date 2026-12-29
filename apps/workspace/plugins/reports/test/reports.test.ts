import { expect, it, vi } from "vitest";
import { CodemodeSandbox, MAX_STORE_VALUE_CHARS } from "@tome/codemode";
import { fauxAssistantMessage } from "@tome/ai";
import { createTomeServer } from "../../../src/http/http-server.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import type { ReportDetail, ReportSnapshot } from "@tome/shared";

const post = (v: unknown) => ({ method: "POST", body: JSON.stringify(v) });
const toggle = (enabled: boolean) => post({ name: "saved-reports", enabled });
const report = {
	profileId: DEFAULT_AGENT_ID,
	name: "Review",
	days: 0,
	contains: "",
	automatic: false,
	code: 'return {columns:["Chats","Calls","Web"], rows:[[chats.length,chats.reduce((sum,c)=>sum+c.calls,0),typeof fetch]]};',
};
const list = `/api/reports?profile=${DEFAULT_AGENT_ID}`;

it("enables reports locally, previews before saving, and keeps results across disabling and restarting", async () => {
	const { api, server, dataDir, faux } = await startServer();
	expect((await api(list)).status).toBe(404);
	expect((await api("/api/optional-apps", toggle(true))).status).toBe(200);
	const personal = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const other = await server.db.createProfile({ name: "Other" });
	await server.runtime.createChannel({ agentId: other.id });
	faux.setResponses([fauxAssistantMessage("Reviewed")]);
	await server.runtime.sendMessage(personal.id, { content: "Inspect the apples at 50%" });
	await waitFor(async () => ((await server.runtime.isChannelRunning(personal.id)) ? undefined : true));
	const preview = await api<ReportSnapshot>("/api/reports/preview", post({ ...report, contains: "apples" }));
	expect(preview.status).toBe(200);
	expect(preview.data.table.rows).toEqual([[1, 1, "undefined"]]);
	const short = await api<ReportSnapshot>("/api/reports/preview", post({ ...report, contains: "%" }));
	expect(short.data.table.rows).toEqual([[1, 1, "undefined"]]);
	expect((await api(list)).data).toEqual([]);
	const saved = await api<ReportDetail>("/api/reports", post(report));
	expect(saved.status).toBe(201);
	expect(saved.data.history[0]?.table.rows).toEqual([[2, 1, "undefined"]]);
	const item = `/api/reports/${saved.data.id}`;
	expect((await api(list)).data).toMatchObject([{ name: "Review", revision: 1 }]);
	expect((await api("/api/optional-apps", toggle(false))).status).toBe(200);
	expect((await api(item)).status).toBe(404);
	expect((await api("/api/optional-apps", toggle(true))).status).toBe(200);
	expect((await api(item)).data).toEqual(saved.data);
	await server.close();
	const reopened = await createTomeServer({ port: 0, dataDir, webDistDir: null });
	try {
		const response = await fetch(reopened.url + item, { headers: { "x-tome-token": reopened.token } });
		expect(await response.json()).toEqual(saved.data);
	} finally {
		await reopened.close();
	}
});

it.each(["run", "edit"])("can %s a saved report after a clock correction", async (operation) => {
	const { api } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const now = Date.now;
	const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + 3_600_000);
	const [saved, other] = await Promise.all([
		api<ReportDetail>("/api/reports", post(report)),
		api<ReportDetail>("/api/reports", post({ ...report, name: "Another" })),
	]).finally(() => clock.mockRestore());
	expect(saved.status).toBe(201);
	expect(other.status).toBe(201);
	const item = `/api/reports/${saved.data.id}`;
	const response =
		operation === "run"
			? await api<ReportDetail>(`${item}/run`, post({ revision: 1 }))
			: await api<ReportDetail>(item, {
					method: "PUT",
					body: JSON.stringify({ revision: 1, definition: { ...report, name: "Updated" } }),
				});
	expect(response.status).toBe(200);
	expect(response.data.updated).toBeLessThan(saved.data.updated);
	expect(response.data.history.map(({ at }) => at)).toEqual([response.data.updated, saved.data.updated]);
	expect((await api(list)).data).toMatchObject([{ id: saved.data.id }, { id: other.data.id }]);
});

it.each(["success", "failure"])("ignores a delayed %s after a newer result at the same timestamp", async (outcome) => {
	const { server, api } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const code = outcome === "failure" ? `if (chats.length === 1) throw new Error("stale");${report.code}` : report.code;
	const saved = await api<ReportDetail>("/api/reports", post({ ...report, code }));
	const item = `/api/reports/${saved.data.id}`;
	const run = () => api<ReportDetail>(`${item}/run`, post({ revision: 1 }));
	await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const release = Promise.withResolvers<void>();
	const execute = CodemodeSandbox.prototype.execute;
	const delayed = vi.spyOn(CodemodeSandbox.prototype, "execute").mockImplementationOnce(async function (
		this: CodemodeSandbox,
		...args
	) {
		await release.promise;
		return execute.apply(this, args);
	});
	const clock = vi.spyOn(Date, "now").mockReturnValue(saved.data.updated);
	const older = run();
	try {
		await expect.poll(() => delayed.mock.calls.length).toBe(1);
		await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
		expect((await run()).status).toBe(200);
	} finally {
		clock.mockRestore();
		delayed.mockRestore();
		release.resolve();
	}
	expect((await older).status).toBe(outcome === "failure" ? 400 : 409);
	const result = (await api<ReportDetail>(item)).data;
	expect(result.error).toBeNull();
	expect(result.history.map(({ chats }) => chats)).toEqual([2, 0]);
});

it("keeps each result's filters and revision without inventing them for older results", async () => {
	const { api, server } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const first = { days: 90, contains: "alpha" };
	const second = { days: 7, contains: "beta" };
	const saved = await api<ReportDetail>("/api/reports", post({ ...report, ...first }));
	const item = `/api/reports/${saved.data.id}`;
	const legacy = { at: 1, chats: 0, table: { columns: ["Chats"], rows: [[0]] } };
	await server.db.sqlite.run(
		"UPDATE tome_app_report_history SET snapshot=? WHERE report=?",
		JSON.stringify(legacy),
		saved.data.id,
	);
	await api(`${item}/run`, post({ revision: 1 }));
	await api(item, {
		method: "PUT",
		body: JSON.stringify({ revision: 1, definition: { ...report, ...second, contains: " beta " } }),
	});
	await api(`${item}/run`, post({ revision: 2 }));
	const { history } = (await api<ReportDetail>(item)).data;
	expect(history).toMatchObject([
		{ revision: 2, filters: second },
		{ revision: 2, filters: second },
		{ revision: 1, filters: first },
		legacy,
	]);
	expect(history.at(-1)).toEqual(legacy);
});

it("reruns when source data changes, keeps the last success on failure, and fences concurrent edits", async () => {
	const { api, server } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const spec = {
		...report,
		automatic: true,
		code: 'if(chats.length > 1) throw new Error("Too busy"); return {columns:["Count"],rows:[[chats.length]]}',
	};
	const initial = await api<ReportDetail>("/api/reports", post(spec));
	expect(initial.status).toBe(201);
	const item = `/api/reports/${initial.data.id}`;
	const read = async () => (await api<ReportDetail>(item)).data;
	await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	await expect.poll(async () => (await read()).history[0]?.table.rows).toEqual([[1]]);
	const added = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	await expect.poll(async () => (await read()).error).toMatch(/Too busy/);
	const failed = await read();
	expect(failed.history).toMatchObject([
		{ revision: 1, filters: { days: 0, contains: "" } },
		{ revision: 1, filters: { days: 0, contains: "" } },
	]);
	expect(failed.history[0]?.table.rows).toEqual([[1]]);
	await server.runtime.deleteChannel(added.id);
	await expect.poll(async () => (await read()).error, { timeout: 3600 }).toBeNull();
	const edit = (name: string) =>
		api(item, { method: "PUT", body: JSON.stringify({ revision: 1, definition: { ...report, name } }) });
	const changes = await Promise.all([edit("First"), edit("Second")]);
	expect(changes.map((r) => r.status).sort()).toEqual([200, 409]);
	expect((await read()).revision).toBe(2);
	expect((await api(`${item}/run`, post({ revision: 1 }))).status).toBe(409);
	expect((await api(`${item}/run`, post({ revision: 2 }))).status).toBe(200);
	expect((await api(`${item}?revision=1`, { method: "DELETE" })).status).toBe(409);
	expect((await api(`${item}?revision=2`, { method: "DELETE" })).status).toBe(200);
	expect((await api(item)).status).toBe(404);
	expect((await api(list)).data).toEqual([]);
});

it("bounds scripts, validates returned tables and refuses unsafe inputs", async () => {
	const { api } = await startServer();
	await api("/api/optional-apps", toggle(true));
	for (const code of [
		"while(true){}",
		"return process.env",
		'return {columns:["x"],rows:[[]]}',
		'return {columns:["x"],rows:[[{}]]}',
		'return {columns:["x"],rows:[["too big".repeat(1000)]]}',
	]) {
		const response = await api("/api/reports/preview", post({ ...report, code }));
		expect(response.status).toBe(400);
	}
	expect((await api("/api/reports", post({ ...report, sql: "DROP TABLE tome_entries" }))).status).toBe(400);
	expect((await api("/api/reports", post({ ...report, name: "  " }))).status).toBe(400);
	expect((await api("/api/reports", post({ ...report, profileId: "unknown" }))).status).toBe(404);
	expect((await api("/api/reports/unknown/run", post({ revision: 1 }))).status).toBe(404);
	expect((await api("/api/reports")).status).toBe(400);
	expect((await api(list)).data).toEqual([]);
}, 15000);

it("rejects invalid filter text, reserved paths and duplicate names while retaining only twelve successful runs", async () => {
	const { api, server } = await startServer();
	await api("/api/optional-apps", toggle(true));
	expect(
		(await api("/api/reports/preview", { method: "PUT", body: JSON.stringify({ revision: 1, definition: report }) }))
			.status,
	).toBe(405);
	expect((await api("/api/reports/preview", post({ ...report, contains: "foo\0" }))).status).toBe(400);
	expect(
		(
			await api(
				"/api/reports/preview",
				post({ ...report, code: 'return {columns:["x"],rows:Array.from({length:300},()=>["x".repeat(256)])}' }),
			)
		).status,
	).toBe(400);
	const first = await api<ReportDetail>("/api/reports", post(report));
	const name = first.data.id;
	const url = `/api/reports/${name}`;
	expect((await api("/api/reports", post({ ...report, name: " review " }))).status).toBe(409);
	for (let i = 0; i < 12; i++) {
		const response = await api<ReportDetail>(`${url}/run`, post({ revision: 1 }));
		expect(response.status).toBe(200);
	}
	const current = await api<ReportDetail>(url);
	expect(current.data.history).toHaveLength(12);
	expect(current.data.history.at(-1)?.at).toBeGreaterThan(first.data.updated);
	await server.db.sqlite.run(
		"WITH RECURSIVE ids(i) AS(VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<31) INSERT INTO tome_app_reports(id,profile_id,name,definition,revision,updated,fingerprint) SELECT 'copy'||i,profile_id,'Copy '||i,definition,1,1,fingerprint FROM tome_app_reports,ids WHERE id=?",
		name,
	);
	expect((await api("/api/reports", post({ ...report, name: "Above the limit" }))).status).toBe(409);
	expect((await api(url, { method: "PATCH" })).status).toBe(405);
}, 25000);

it("refuses oversized input before launching a worker and limits concurrent reports", async () => {
	const { server, api } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const chat = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	await server.db.updateChannel(chat.id, { summary: "z".repeat(MAX_STORE_VALUE_CHARS) });
	const preview = () => api<{ error: string }>("/api/reports/preview", post(report));
	const release = Promise.withResolvers<void>();
	const run = CodemodeSandbox.prototype.execute;
	const script = vi.spyOn(CodemodeSandbox.prototype, "execute").mockImplementation(async function (
		this: CodemodeSandbox,
		...args
	) {
		await release.promise;
		return run.apply(this, args);
	});
	const batch: ReturnType<typeof preview>[] = [];
	try {
		expect((await preview()).data.error).toMatch(/fewer chats/);
		expect(script).not.toHaveBeenCalled();
		await server.db.updateChannel(chat.id, { summary: "Garden" });
		for (let i = 0; i < 3; i++) batch.push(preview());
		await expect.poll(() => script.mock.calls.length).toBe(3);
		expect((await preview()).status).toBe(429);
	} finally {
		release.resolve();
		script.mockRestore();
	}
	expect((await Promise.all(batch)).map((r) => r.status)).toEqual([200, 200, 200]);
	expect((await preview()).status).toBe(200);
});

it("keeps working after an automatic refresh fails during a database interruption", async () => {
	const { server, api } = await startServer();
	const warnings = vi.spyOn(process, "emitWarning");
	try {
		await api("/api/optional-apps", toggle(true));
		await server.db.sqlite.run("ALTER TABLE tome_app_reports RENAME TO temporarily_missing");
		await expect
			.poll(() => warnings.mock.calls.some(([message]) => message === "Automatic reports could not refresh."), {
				timeout: 5000,
			})
			.toBe(true);
		await server.db.sqlite.run("ALTER TABLE temporarily_missing RENAME TO tome_app_reports");
		const result = await api<ReportDetail>("/api/reports", post({ ...report, automatic: true }));
		await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
		await expect
			.poll(async () => (await api<ReportDetail>(`/api/reports/${result.data.id}`)).data.history[0]?.chats, {
				timeout: 5000,
			})
			.toBe(1);
	} finally {
		warnings.mockRestore();
	}
});

it("does not rerun an unchanged failing script on activity in a different profile", async () => {
	const { api, server } = await startServer();
	await api("/api/optional-apps", toggle(true));
	const other = await server.db.createProfile({ name: "Spare" });
	const code = 'if(chats.length) throw new Error("Review filter"); return {columns:["Chats"],rows:[[0]]}';
	const failing = await api<ReportDetail>("/api/reports", post({ ...report, automatic: true, code }));
	const sibling = await api<ReportDetail>("/api/reports", post({ ...report, profileId: other.id, automatic: true }));
	const script = vi.spyOn(CodemodeSandbox.prototype, "execute");
	const read = async (id: string) => (await api<ReportDetail>(`/api/reports/${id}`)).data;
	try {
		await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
		await expect.poll(async () => (await read(failing.data.id)).error, { timeout: 5000 }).toMatch(/Review filter/);
		await server.runtime.createChannel({ agentId: other.id });
		await expect.poll(async () => (await read(sibling.data.id)).history[0]?.chats, { timeout: 5000 }).toBe(1);
		const failures = () => script.mock.calls.filter(([source]) => source.includes("Review filter")).length;
		expect(failures()).toBe(1);
		const manual = await api(`/api/reports/${failing.data.id}/run`, post({ revision: 1 }));
		expect(manual.status).toBe(400);
		expect(failures()).toBe(2);
	} finally {
		script.mockRestore();
	}
});
