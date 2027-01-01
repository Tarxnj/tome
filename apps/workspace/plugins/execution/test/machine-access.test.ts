import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { err, FileError, NodeExecutionEnv } from "@tome/environments";
import { authorizeRemoteTerminal } from "../server/terminals.js";
import { SshMachine } from "@tome/environments/node";
import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

class Studio extends NodeExecutionEnv {
	override id = "ssh:studio";
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

const allow = { all: true, adminsOnly: false };
const off = { all: false, adminsOnly: false };
const access = { read: allow, upload: off, write: off, terminal: off };

it("limits direct SSH operations to selected people and devices across sign-in and revocation", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	vi.stubEnv("TOME_A2A_TOKEN", crypto.randomUUID());
	const { server, dataDir, api, pairPhone } = await startServer(true);
	const cwd = join(dataDir, "studio");
	mkdirSync(cwd);
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
	vi.spyOn(SshMachine.prototype, "environment").mockReturnValue(new Studio({ cwd }));
	const reset = vi.spyOn(server.computer, "resetTerminal").mockResolvedValue(undefined);
	writeFileSync(join(cwd, "note.txt"), "readable");
	const project = await server.db.createProject({ name: "Studio", projectMachine: "studio" });
	const { listener, origin, cookie } = await pairPhone();
	const file = `/api/computers/${project.id}/file?path=note.txt`;
	const terminal = `/api/computers/${project.id}/terminal/reset`;
	const request = (cookie: string, url: string, method = "GET", body?: unknown) =>
		fetch(listener + url, {
			method,
			headers: { origin, cookie, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	expect((await request(cookie, file)).status).toBe(200);
	const create = (name: string) =>
		api<{ id: string; key: string }>("/api/device-owners", {
			method: "POST",
			body: JSON.stringify({ name, trusted: true, workspace: "shared" }),
		});
	const { data: lee } = await create("Lee");
	const { data: ari } = await create("Ari");
	const login = async (key: string) => {
		const result = await fetch(`${listener}/owner-login`, {
			method: "POST",
			redirect: "manual",
			headers: { origin },
			body: new URLSearchParams({ key, name: "Browser" }),
		});
		expect(result.status).toBe(303);
		const session = expectPresent(result.headers.get("set-cookie")?.split(";")[0]);
		expect((await request(session, "/api/device-session")).status).toBe(200);
		return session;
	};
	const allowed = await login(lee.key);
	const colleague = await login(ari.key);
	const { data } = await api<{ members: { id: string; name: string }[] }>("/api/machines");
	const device = expectPresent(data.members.find((item) => item.name === "Test")).id;
	expect(data.members).toHaveLength(3);
	expect(data.members).toContainEqual({ id: `owner:${lee.id}`, name: "Lee" });
	const settings = "/api/machines/work";
	const save = (revision: number, readers: string[], terminals: string[]) =>
		api(settings, {
			method: "PUT",
			body: JSON.stringify({
				machine: "studio",
				agents: [],
				revision,
				access: {
					...access,
					read: { ...allow, members: readers },
					terminal: { ...allow, members: terminals },
				},
			}),
		});
	expect((await save(0, [`owner:${lee.id}`], [device])).status).toBe(200);
	expect((await request(allowed, file)).status).toBe(200);
	expect((await request(await login(lee.key), file)).status).toBe(200);
	expect((await request(allowed, terminal, "POST")).status).toBe(403);
	expect((await request(colleague, file)).status).toBe(403);
	expect((await request(cookie, file)).status).toBe(403);
	expect(
		(
			await api(`/api/devices/${device.slice("device:".length)}`, {
				method: "PATCH",
				body: JSON.stringify({ administration: true }),
			})
		).status,
	).toBe(200);
	const delegated = await request(cookie, "/api/machines");
	expect(delegated.status).toBe(200);
	expect(await delegated.json()).not.toHaveProperty("members");
	expect(
		(await request(cookie, settings, "PUT", { revision: 1, machine: "studio", agents: "all", access })).status,
	).toBe(403);
	expect((await request(cookie, file)).status).toBe(403);
	expect((await request(cookie, terminal, "POST")).status).toBe(200);
	expect(reset).toHaveBeenCalledOnce();
	expect((await save(1, [], [])).status).toBe(200);
	expect((await request(allowed, file)).status).toBe(403);
	expect((await request(cookie, terminal, "POST")).status).toBe(403);
	expect((await api(file)).status).toBe(200);
	expect((await save(2, [`owner:${crypto.randomUUID()}`], [])).status).toBe(409);
	expect((await save(2, [device, device], [])).status).toBe(400);
	expect((await save(2, [device], [])).status).toBe(200);
	expect((await request(cookie, file)).status).toBe(200);
	const newDevice = await pairPhone();
	expect((await request(newDevice.cookie, file)).status).toBe(403);
});

it("keeps SSH file, upload, terminal and agent rights independent for a paired session and a scoped project", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	vi.stubEnv("TOME_A2A_TOKEN", crypto.randomUUID());
	const { server, dataDir, api, pairPhone } = await startServer(true);
	const { db, runtime } = server;
	const cwd = join(dataDir, "studio");
	mkdirSync(cwd);
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
	const target = new Studio({ cwd });
	vi.spyOn(SshMachine.prototype, "environment").mockReturnValue(target);
	const reset = vi.spyOn(server.computer, "resetTerminal").mockResolvedValue(undefined);
	writeFileSync(join(cwd, "first.txt"), "original");
	const project = await db.createProject({ name: "Workspace", projectMachine: "studio" });
	const child = await db.createProject({
		name: "Child",
		projectMachine: "studio",
		defaults: { parentId: project.id, model: false, instructions: false },
	});
	const { origin, listener, cookie } = await pairPhone();
	const phone = (url: string, method = "GET", data?: unknown) =>
		fetch(listener + url, {
			method,
			headers: { origin, cookie, "content-type": "application/json" },
			body: JSON.stringify(data),
		});
	const url = `/api/computers/${project.id}`;
	const file = `${url}/file?path=first.txt`;
	const transfer = `${url}/transfer?machine=ssh:studio&path=second.txt`;
	const terminal = `${url}/terminal/reset`;
	const settings = "/api/machines/work";
	const configure = (revision: number, permissions?: unknown, agents: string[] = []) =>
		api(settings, {
			method: "PUT",
			body: JSON.stringify({ revision, machine: "studio", agents, access: permissions }),
		});
	expect((await phone(file)).status).toBe(200);
	expect((await phone(settings, "PUT", { revision: 0, machine: "studio", agents: "all", access })).status).toBe(403);
	expect((await configure(0, access)).status).toBe(200);
	expect((await phone(file)).status).toBe(200);
	expect((await phone(transfer, "POST", { dataBase64: "QQ==" })).status).toBe(403);
	expect((await phone(terminal, "POST")).status).toBe(403);
	expect(reset).not.toHaveBeenCalled();
	await expect(runtime.availableTools(project, false)).rejects.toThrow(/access to studio/);
	const scoped = {
		...access,
		upload: { ...allow, adminsOnly: true },
		read: { ...off, projects: { [project.id]: "allow", [child.id]: "block" } },
	};
	expect((await configure(1, scoped)).status).toBe(200);
	expect((await phone(transfer, "POST", { dataBase64: "QQ==" })).status).toBe(403);
	expect((await api(transfer, { method: "POST", body: JSON.stringify({ dataBase64: "QQ==" }) })).status).toBe(201);
	expect(readFileSync(join(cwd, "second.txt"), "utf8")).toBe("A");
	expect((await phone(file)).status).toBe(200);
	expect((await phone(file.replace(project.id, child.id))).status).toBe(403);
	expect((await phone(transfer.replace(project.id, child.id))).status).toBe(403);
	expect((await phone(terminal, "POST")).status).toBe(403);
	expect((await configure(2, { ...scoped, terminal: allow })).status).toBe(200);
	expect((await phone(terminal, "POST")).status).toBe(200);
	expect(reset).toHaveBeenCalledOnce();
	await expect(runtime.availableTools(project, false)).rejects.toThrow(/access to studio/);
	expect((await configure(3, { ...access, read: off }, [project.id])).status).toBe(200);
	await expect(runtime.availableTools(project, false)).resolves.toBeDefined();
	expect((await phone(terminal, "POST")).status).toBe(403);
	expect((await phone(file)).status).toBe(403);
	expect((await configure(3, scoped)).status).toBe(409);
	expect((await configure(4, undefined)).status).toBe(200);
	expect((await phone(file)).status).toBe(403);
	expect((await configure(5, { ...access, read: { ...off, projects: { [project.id]: "wrong" } } })).status).toBe(400);
	expect((await phone(file)).status).toBe(403);
	if (process.platform === "win32") return;
	const editors = { ...access, write: { ...allow, adminsOnly: true } };
	expect((await configure(5, editors)).status).toBe(200);
	const version = expectPresent((await api<{ version?: string }>(file)).data.version);
	expect((await phone(file, "PATCH", { version, content: "not permitted" })).status).toBe(403);
	expect((await configure(6, { ...access, write: allow })).status).toBe(200);
	expect((await phone(file, "PATCH", { version, content: "guest edit" })).status).toBe(200);
	expect((await phone(terminal, "POST")).status).toBe(403);
	const next = expectPresent((await api<{ version?: string }>(file)).data.version);
	const original = target.openBinaryReader.bind(target);
	vi.spyOn(target, "openBinaryReader").mockImplementationOnce(async (...args) => {
		expect((await configure(7, editors)).status).toBe(200);
		return original(...args);
	});
	expect((await phone(file, "PATCH", { version: next, content: "revoked mid-save" })).status).toBe(403);
	expect(readFileSync(join(cwd, "first.txt"), "utf8")).toBe("guest edit");
});

it.skipIf(process.platform === "win32")(
	"requires the original remote revision and current edit rights even when agent work is off",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, dataDir, api } = await startServer();
		const cwd = join(dataDir, "studio");
		mkdirSync(cwd);
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
		const target = new Studio({ cwd });
		vi.spyOn(SshMachine.prototype, "environment").mockReturnValue(target);
		const project = await server.db.createProject({ name: "Reports", projectMachine: "studio" });
		const chat = await server.runtime.createChannel({ agentId: project.id });
		const file = join(cwd, "report.md");
		const original = "\ufeffCafé 🌙\r\n";
		writeFileSync(file, original);
		writeFileSync(join(cwd, "copy.md"), original);
		const set = (revision: number, write = allow) =>
			api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({ revision, machine: "studio", agents: [], access: { ...access, write } }),
			});
		const url = (name = "report.md") =>
			`/api/computers/${project.id}/file?${new URLSearchParams({ path: name, channelId: chat.id })}`;
		const view = async (name?: string) => (await api<{ version?: string; content: string | null }>(url(name))).data;
		const save = (version: string, content: string, name?: string) =>
			api(url(name), { method: "PATCH", body: JSON.stringify({ version, content }) });
		expect(await view()).toMatchObject({ content: original });
		expect((await view()).version).toBeUndefined();
		expect((await save("0".repeat(64), "denied")).status).toBe(403);
		expect((await set(0)).status).toBe(200);
		const version = expectPresent((await view()).version);
		expect((await save(version, "bound to name", "copy.md")).status).toBe(409);
		const moved = new Studio({ cwd: dataDir });
		await expect(authorizeRemoteTerminal(server.db, project, moved, false)).rejects.toThrow(
			/workspace is unavailable/,
		);
		const replace = vi.spyOn(target, "replaceFile");
		const beforeMove = expectPresent(await server.runtime.remoteWorkspace(project, chat.id));
		const current = vi
			.spyOn(server.runtime, "remoteWorkspace")
			.mockResolvedValueOnce(beforeMove)
			.mockResolvedValueOnce({ ...beforeMove, session: "different", env: moved });
		expect((await save(version, "moved")).status).toBe(409);
		current.mockRestore();
		expect(replace).not.toHaveBeenCalled();
		for (const [code, status] of [
			["not_supported", 403],
			["permission_denied", 403],
			["not_found", 409],
			["invalid", 409],
			["unknown", 502],
		] as const) {
			replace.mockResolvedValueOnce(err(new FileError(code, "operator detail", file)));
			const response = await save(version, "not applied");
			expect(response.status).toBe(status);
			expect(JSON.stringify(response.data)).not.toContain("operator detail");
		}
		expect(replace).toHaveBeenCalledTimes(5);
		replace.mockRestore();
		vi.spyOn(target, "listDir").mockResolvedValueOnce(err(new FileError("unknown", "operator detail", file)));
		const listing = await api(`/api/computers/${project.id}/files?channelId=${chat.id}`);
		expect(listing.status).toBe(400);
		expect(JSON.stringify(listing.data)).not.toContain("operator detail");
		expect(readFileSync(file, "utf8")).toBe(original);
		expect((await save(version, "a\0b")).status).toBe(400);
		expect((await save(version, "\ud800")).status).toBe(400);
		expect((await save(version, "é".repeat(140000))).status).toBe(413);
		expect((await set(1, off)).status).toBe(200);
		expect((await save(version, "revoked")).status).toBe(403);
		expect(readFileSync(file, "utf8")).toBe(original);
		expect((await set(2)).status).toBe(200);
		const next = expectPresent((await view()).version);
		const writes = await Promise.all([save(next, "一\r\n"), save(next, "二\r\n")]);
		expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
		const first = writes[0]?.status === 200 ? "一\r\n" : "二\r\n";
		expect(readFileSync(file)).toEqual(Buffer.from(first));
		expect((await save(next, "late")).status).toBe(409);
		expect((await view()).content).toBe(first);
		const before = expectPresent((await view()).version);
		writeFileSync(file, "三\r\n");
		expect((await save(before, "old")).status).toBe(409);
		expect(readFileSync(file, "utf8")).toBe("三\r\n");
		for (const content of ["a\0b", "a".repeat(256 * 1024 + 1), Buffer.from([0xff])]) {
			writeFileSync(file, content);
			expect((await view()).version).toBeUndefined();
		}
		writeFileSync(file, "safe");
		expect((await view("./report.md")).version).toBeUndefined();
		Object.defineProperty(target, "replaceFile", { value: undefined });
		expect((await view()).version).toBeUndefined();
		expect((await save(before, "no fallback")).status).toBe(403);
		expect(readFileSync(file, "utf8")).toBe("safe");
	},
);
