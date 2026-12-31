import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { randomUUID } from "node:crypto";
import { generateSshIdentity, identifySshHost, SshMachine } from "@tome/environments/node";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import {
	ConnectMachineSchema,
	MachineActionSchema,
	MachineAddressSchema,
	MachineAttemptSchema,
	type MachineFingerprint,
} from "@tome/shared";
import type { HostRequest } from "../../../src/extensions/app-registry.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { remoteFolder, type SshRecord } from "./ssh-connections.js";

type Enrollment = MachineFingerprint & {
	hostKey: string;
	saving?: boolean;
	identity?: Promise<Awaited<ReturnType<typeof generateSshIdentity>>>;
	expires: ReturnType<typeof setTimeout>;
};

async function verifyFolder(machine: SshMachine, folder: string) {
	const env = machine.environment(folder);
	const ctx = withAbortSignal(AbortSignal.timeout(120000), BACKGROUND_CONTEXT);
	try {
		const stat = await env.fileInfo(".", ctx);
		if (!stat.ok) {
			const { message, code } = stat.error;
			if (code === "not_found" || code === "not_directory")
				throw new HttpError(400, "Choose an existing remote folder.");
			if (message.includes("No verified native SSH worker"))
				throw new HttpError(
					409,
					"Build the native workers on this computer first or use a remote machine with a supported Node.js version.",
				);
			if (/host key verification|host identification has changed/i.test(message))
				throw new HttpError(409, "SSH host verification failed. Check the fingerprint with the machine owner.");
			if (/permission denied/i.test(message))
				throw new HttpError(403, "The SSH machine did not accept this login or allow access to that folder.");
			throw new HttpError(502, "Cannot start the SSH worker. Check the connection, folder and worker selection.");
		}
		const canonical = await env.canonicalPath(".", ctx);
		if (stat.value.kind !== "directory" || !canonical.ok || remoteFolder(canonical.value) !== folder)
			throw new HttpError(400, "Enter the full remote folder path without symbolic links.");
	} finally {
		await env.cleanup();
	}
}

export function sshSetup(db: TomeDb) {
	const pending = new Map<string, Enrollment>();
	const settingUp = new Set<string>();
	const stop = new AbortController();
	function forget(attempt: string) {
		clearTimeout(pending.get(attempt)?.expires);
		pending.delete(attempt);
	}
	function requireAttempt(attempt: string) {
		const item = pending.get(attempt);
		if (!item) throw new HttpError(409, "Check the machine fingerprint again.");
		return item;
	}

	async function handle(request: HostRequest) {
		const { req, res, url, method } = request;
		if (
			![
				"/api/machines/fingerprint",
				"/api/machines/identity",
				"/api/machines/connect",
				"/api/machines/connection",
			].includes(url.pathname)
		)
			return false;
		if (!canAdministerWorkspace(request) || db.isolateWorkspaces) throw new HttpError(403, "Manage SSH on the host.");
		if (method !== "POST") throw new HttpError(405, "Use POST.");
		const input = await readJsonBody(req, 128 * 1024);
		if (url.pathname === "/api/machines/fingerprint") {
			const address = parseSchema(MachineAddressSchema, input);
			try {
				const { hostKey, fingerprint } = await identifySshHost(address, stop.signal);
				const attempt = randomUUID();
				const summary = { ...address, attempt, fingerprint };
				if (pending.size >= 12) {
					const oldest = pending.keys().next().value;
					if (oldest) forget(oldest);
				}
				pending.set(attempt, {
					...summary,
					hostKey,
					expires: setTimeout(() => forget(attempt), 10 * 60_000).unref(),
				});
				sendJson(res, 200, summary);
			} catch {
				throw new HttpError(
					400,
					"Cannot read the host fingerprint. Check the address, port and OpenSSH installation.",
				);
			}
			return true;
		}
		if (url.pathname === "/api/machines/identity") {
			const item = requireAttempt(parseSchema(MachineAttemptSchema, input).attempt);
			item.identity ??= generateSshIdentity();
			try {
				const { publicKey } = await item.identity;
				sendJson(res, 200, { publicKey });
			} catch {
				delete item.identity;
				throw new HttpError(502, "Cannot generate an SSH identity. Check the local OpenSSH installation.");
			}
			return true;
		}
		if (url.pathname === "/api/machines/connection") {
			const { machine, id, action } = parseSchema(MachineActionSchema, input);
			const saved = db.ssh.managed(machine);
			const target = db.ssh.targets().get(machine);
			if (!target || !saved || saved.id !== id) throw new HttpError(409, "Reload the machine list.");
			if (action === "test") await verifyFolder(target, saved.folder);
			else if (action === "removeWorker") {
				try {
					const removed = await target.removeWorker(stop.signal);
					sendJson(res, 200, { removed });
				} catch {
					throw new HttpError(
						502,
						"Could not remove the remote worker. Close active sessions on this machine and retry.",
					);
				}
				return true;
			} else {
				db.ssh.forget(machine, id);
			}
			sendJson(res, 200, { ok: true });
			return true;
		}
		const {
			attempt,
			machine,
			authentication: auth,
			user,
			worker,
			folder: inputFolder,
			fingerprint,
		} = parseSchema(ConnectMachineSchema, input);
		const item = requireAttempt(attempt);
		if (item.fingerprint !== fingerprint) throw new HttpError(409, "Verify the SSH host fingerprint.");
		if (item.saving) throw new HttpError(409, "Already testing this SSH login.");
		if (settingUp.has(machine) || db.ssh.targets().has(machine))
			throw new HttpError(409, "Choose a unique machine name.");
		if (db.ssh.summaries().length >= 128) throw new HttpError(409, "Remove an unused SSH connection first.");
		const cancelled = new AbortController();
		const signal = AbortSignal.any([stop.signal, cancelled.signal]);
		res.once("close", () => cancelled.abort());
		if (res.destroyed) cancelled.abort();
		item.saving = true;
		settingUp.add(machine);
		try {
			const key = auth.kind === "generate" ? await item.identity : undefined;
			if (auth.kind === "generate" && !key) throw new HttpError(400, "Generate the public key first.");
			const authentication =
				auth.kind === "generate" ? { kind: "identity" as const, privateKey: key?.privateKey ?? "" } : auth;
			const { hostname, port, hostKey } = item;
			let folder: string;
			let target: SshMachine;
			try {
				folder = remoteFolder(inputFolder);
				target = new SshMachine({
					host: machine,
					worker,
					connection: { user, hostname, port, hostKey, authentication },
					signal,
				});
			} catch {
				throw new HttpError(400, "Check the SSH login, credentials and absolute folder path.");
			}
			await verifyFolder(target, folder);
			requireAttempt(attempt);
			const summary: SshRecord["summary"] = {
				machine,
				hostname,
				port,
				user,
				folder,
				fingerprint,
				worker,
				method: auth.kind,
				id: randomUUID(),
				...(key && { publicKey: key.publicKey }),
			};
			// A reused alias cannot inherit earlier permissions.
			await db.sqlite.run(
				"INSERT INTO tome_app_ssh_work(machine,agents,revision) VALUES(?,'[]',1) ON CONFLICT(machine) DO UPDATE SET agents='[]',projects=NULL,access=NULL,revision=revision+1",
				machine,
			);
			signal.throwIfAborted();
			requireAttempt(attempt);
			db.ssh.add({ summary, hostKey, authentication });
			forget(attempt);
			sendJson(res, 201, summary);
		} finally {
			settingUp.delete(machine);
			delete item.saving;
		}
		return true;
	}

	return {
		handle,
		close: () => {
			stop.abort();
			for (const id of pending.keys()) forget(id);
		},
	};
}
