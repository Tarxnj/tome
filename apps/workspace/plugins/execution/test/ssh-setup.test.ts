import { mkdir, readFile, rename, stat, symlink } from "node:fs/promises";
import { once } from "node:events";
import { WebSocket } from "ws";
import { it, expect, onTestFinished, vi } from "vitest";
import type { Agent, ManagedMachine, MachineList, MachineFingerprint } from "@tome/shared";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { SshConnections } from "../server/ssh-connections.js";
import { SecretBox } from "../../../src/security.js";
import { privateSsh } from "./private-ssh.ts";

const post = (input: object) => ({ method: "POST", body: JSON.stringify(input) });
const address = { hostname: "dev.example", port: 2202 };
it.skipIf(process.platform === "win32")(
	"checks one host before login, saves only verified credentials, gates project work, and revokes all sessions",
	async () => {
		const { api, dataDir, server } = await startServer();
		const { folder, restore } = await privateSsh(dataDir);
		onTestFinished(restore);
		const fingerprint = await api<MachineFingerprint>("/api/machines/fingerprint", post(address));
		expect(fingerprint.status).toBe(200);
		const attempt = fingerprint.data.attempt;
		expect(fingerprint.data.fingerprint).toMatch(/^SHA256:/);
		const connect = (password: string, key = fingerprint.data.fingerprint) =>
			api<ManagedMachine>(
				"/api/machines/connect",
				post({
					machine: "studio",
					folder,
					user: "demo",
					worker: "auto",
					attempt,
					fingerprint: key,
					authentication: { kind: "password", password },
				}),
			);
		expect((await connect("secret", "unverified")).status).toBe(409);
		expect((await connect("invalid")).status).toBe(403);
		expect((await api<MachineList>("/api/machines")).data.machines).not.toContain("studio");
		const password = "only on this computer";
		const linked = await connect(password);
		expect(linked.status, JSON.stringify(linked.data)).toBe(201);
		expect(linked.data).toMatchObject({ ...address, folder, method: "password", machine: "studio" });
		expect(JSON.stringify(linked.data)).not.toContain(password);
		expect((await connect(password)).status).toBe(409);
		const saved = (await api<MachineList>("/api/machines")).data;
		expect(saved.connections).toEqual([linked.data]);
		expect(saved.work.studio?.agents).toEqual([]);
		expect(saved.workspaces).toContain("studio");
		const { path } = server.db.ssh;
		expect((await stat(path)).mode & 0o777).toBe(0o600);
		const disk = await readFile(path, "utf8");
		expect(disk).not.toContain(password);
		expect(disk).not.toContain("dev.example");
		const observer = new SshConnections(dataDir, false);
		observer.unlock(new SecretBox(dataDir));
		onTestFinished(() => observer.close());
		const afterRestart = expectPresent(observer.targets().get("studio"));
		const terminals = await afterRestart.prepareTerminal(folder);
		expect(JSON.stringify(terminals)).not.toContain(password);
		await terminals.close();
		await server.db.changeTools("agent-tome", { remote_command: true });
		const { data: project } = await api<Agent>(
			"/api/projects",
			post({ name: "Website", base: "agent-tome", machine: "studio" }),
		);
		await expect(server.runtime.availableTools(project, false)).rejects.toThrow("does not have access");
		const work = await api("/api/machines/work", {
			method: "PUT",
			body: JSON.stringify({ machine: "studio", agents: [project.id], revision: saved.work.studio?.revision }),
		});
		expect(work.status).toBe(200);
		expect(await server.runtime.availableTools(project, false)).toContain("remote_command");
		const chat = await server.runtime.createChannel({ agentId: project.id });
		const prefix = `/api/computers/${project.id}`;
		const preview = `${prefix}/file?channelId=${chat.id}&path=remote.txt`;
		expect((await api<{ content: string }>(preview)).data.content).toBe("Remote workspace");
		const target = expectPresent(await server.runtime.remoteWorkspace(project, chat.id));
		const connectShell = () =>
			new WebSocket(
				`${server.url.replace(/^http/, "ws")}/ws/computers/${project.id}/terminal?channelId=${chat.id}`,
				[`tome-token.${server.token}`],
			);
		const terminal = connectShell();
		onTestFinished(() => terminal.terminate());
		let text = "";
		terminal.on("message", (raw) => {
			text += raw.toString();
		});
		await waitFor(() => text.includes("SSH shell connected") || undefined);
		const second = connectShell();
		onTestFinished(() => second.terminate());
		let replay = "";
		second.on("message", (raw) => {
			replay += raw.toString();
		});
		await waitFor(() => replay.includes("SSH shell connected") || undefined);
		second.send(JSON.stringify({ type: "input", data: "Other connection\r" }));
		await waitFor(() => text.includes("Other connection") || undefined);
		const opened = await api<{ port: number }>("/api/machines", post({ machine: "studio", port: 8000 }));
		expect(opened.status).toBe(201);
		expect((await api<MachineList>("/api/machines")).data.forwards).toMatchObject([
			{ machine: "studio", port: opened.data.port },
		]);
		const close = Promise.all(
			[terminal, second].map((ws) => once(ws, "close", { signal: AbortSignal.timeout(5000) })),
		);
		const forget = (id: string) => api("/api/machines/connection", post({ action: "forget", machine: "studio", id }));
		expect((await forget("outdated")).status).toBe(409);
		expect((await forget(linked.data.id)).status).toBe(200);
		await close;
		expect(observer.targets().size).toBe(0);
		expect(afterRestart.signal?.aborted).toBe(true);
		await expect(afterRestart.prepareTerminal(folder)).rejects.toThrow();
		expect((await api(preview)).status).not.toBe(200);
		expect((await target.env.exists("remote.txt", BACKGROUND_CONTEXT)).ok).toBe(false);
		expect((await api<MachineList>("/api/machines")).data).toMatchObject({ connections: [], forwards: [] });
	},
	25000,
);

it.skipIf(process.platform === "win32")(
	"keeps generated private keys on the host and consumes the enrollment once",
	async () => {
		const { api, dataDir } = await startServer();
		const { folder, restore } = await privateSsh(dataDir);
		onTestFinished(restore);
		const {
			data: { attempt, fingerprint },
		} = await api<MachineFingerprint>("/api/machines/fingerprint", post(address));
		const key = () => api<{ publicKey: string }>("/api/machines/identity", post({ attempt }));
		const [a, b] = await Promise.all([key(), key()]);
		expect(a.data.publicKey).toMatch(/^ssh-ed25519 /);
		expect(b.data).toEqual(a.data);
		expect(JSON.stringify(a.data)).not.toContain("PRIVATE KEY");
		const payload = (machine: string) =>
			post({
				attempt,
				fingerprint,
				machine,
				folder,
				worker: "node",
				user: "demo",
				authentication: { kind: "generate" },
			});
		const [one, two] = await Promise.all([
			api<ManagedMachine>("/api/machines/connect", payload("office")),
			api<ManagedMachine>("/api/machines/connect", payload("work")),
		]);
		expect([one.status, two.status].sort()).toEqual([201, 409]);
		const machine = one.status === 201 ? one.data : two.data;
		expect(machine.publicKey).toBe(a.data.publicKey);
		expect(JSON.stringify(machine)).not.toContain("PRIVATE KEY");
		expect((await key()).status).toBe(409);
	},
);

const localSsh = it.skipIf(process.platform === "win32");

async function enrollment() {
	const host = await startServer();
	const ssh = await privateSsh(host.dataDir);
	onTestFinished(ssh.restore);
	const check = async () => {
		const {
			data: { attempt, fingerprint },
		} = await host.api<MachineFingerprint>("/api/machines/fingerprint", post(address));
		return { attempt, fingerprint };
	};
	const connect = (proof: Pick<MachineFingerprint, "attempt" | "fingerprint">, folder = ssh.folder) =>
		host.api<ManagedMachine>(
			"/api/machines/connect",
			post({
				...proof,
				folder,
				machine: "studio",
				user: "demo",
				worker: "auto",
				authentication: { kind: "system" },
			}),
		);
	return { ...host, ssh, check, connect };
}

localSsh("limits pending fingerprints and expires unconsumed checks even after a key generation retry", async () => {
	const { api, ssh, check } = await enrollment();
	expect((await api("/api/machines/fingerprint", post({ ...address, hostname: "bad address" }))).status).toBe(400);
	const { attempt: oldest } = await check();
	for (let i = 0; i < 11; i++) await check();
	const issue = (attempt: string) => api("/api/machines/identity", post({ attempt }));
	await ssh.disableKeygen(true);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const { attempt } = await check();
		expect((await issue(oldest)).status).toBe(409);
		expect((await issue(attempt)).status).toBe(502);
		await ssh.disableKeygen(false);
		expect((await issue(attempt)).status).toBe(200);
		vi.advanceTimersByTime(10 * 60_000);
		expect((await issue(attempt)).status).toBe(409);
	} finally {
		vi.useRealTimers();
	}
});

localSsh("explains setup failures without saving the address and accepts the corrected path on retry", async () => {
	const { server, dataDir, check, connect, ssh } = await enrollment();
	const proof = await check();
	const alias = `${dataDir}/link`;
	await symlink(ssh.folder, alias, "dir");
	for (const [folder, reason] of [
		["relative", /absolute folder/],
		[`${ssh.folder}/missing`, /existing remote folder/],
		[alias, /symbolic links/],
		[`${ssh.folder}/remote.txt`, /remote folder/],
	] as const) {
		const result = await connect(proof, folder);
		expect(result.status, JSON.stringify(result.data)).toBe(400);
		expect(result.data).toMatchObject({ error: expect.stringMatching(reason) });
	}
	for (const [cause, status, reason] of [
		["Host key verification failed.", 409, /verification failed/],
		["Connection refused.", 502, /Cannot start/],
		["No verified native SSH worker", 409, /native workers/],
	] as const) {
		await ssh.fail(cause);
		const result = await connect(proof);
		expect(result.status, JSON.stringify(result.data)).toBe(status);
		expect(result.data).toMatchObject({ error: expect.stringMatching(reason) });
	}
	expect(server.db.ssh.summaries()).toEqual([]);
	await ssh.fail();
	expect((await connect(proof)).status).toBe(201);
	expect((await connect(await check())).status).toBe(409);
});

localSsh("closes pending forwarding and active credentials when the machine settings become unreadable", async () => {
	const { api, server, check, connect } = await enrollment();
	const { data } = await connect(await check());
	const ssh = server.db.ssh;
	const live = expectPresent(ssh.targets().get("studio"));
	const opening = Promise.withResolvers<{ port: number; close(): void }>();
	const close = vi.fn();
	const listen = vi.spyOn(live, "forward").mockReturnValueOnce(opening.promise);
	const pending = api("/api/machines", post({ machine: "studio", port: 8080 }));
	await waitFor(() => listen.mock.calls.length || undefined);
	const backup = `${ssh.path}.saved`;
	await rename(ssh.path, backup);
	await mkdir(ssh.path);
	try {
		await waitFor(() => live.signal?.aborted || undefined);
		opening.resolve({ port: 1234, close });
		expect((await pending).status).toBe(409);
		expect(close).toHaveBeenCalledOnce();
		expect(() => ssh.targets()).toThrow("Unlock or repair");
	} finally {
		opening.resolve({ port: 1234, close });
		listen.mockRestore();
		await rename(ssh.path, `${ssh.path}.invalid`);
		await rename(backup, ssh.path);
	}
	expect(ssh.managed("studio")).toEqual(data);
	expect(ssh.targets().get("studio")).not.toBe(live);
	expect((await api<MachineList>("/api/machines")).data.forwards).toEqual([]);
});
