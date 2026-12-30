import { linkedSessions } from "@tome/kit/auth/node";
import { HttpError } from "@tome/kit/http";
import type { SqliteDatabase } from "@tome/kit/sqlite";
import type { MachineNetwork } from "@tome/tunnel";
import type { SignOutAction } from "@tome/shared";

const table = "tome_app_session_links";
export type LinkedDevices = NonNullable<Awaited<ReturnType<typeof openLinkedDevices>>>;

/** Retain the access check for previously linked devices even if this host starts without its gateway. */
export async function openLinkedDevices(
	db: SqliteDatabase,
	network: (() => MachineNetwork | undefined) | undefined,
	disconnect: (id: string) => void,
) {
	if (!network && !(await db.get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", table))) return;
	const stop = new AbortController();
	const offline = () => new HttpError(503, "Cannot confirm access. Reconnect the linked computer and try again.");
	const links = await linkedSessions(db, {
		table,
		disconnect,
		active: async (tx, id) =>
			!!(await tx.get(
				"SELECT 1 FROM tome_app_devices WHERE id=? AND pending_until IS NULL AND expires>?",
				id,
				Date.now(),
			)),
		remove: (tx, id) => tx.run("DELETE FROM tome_app_devices WHERE id=?", id),
		async send(peer, message) {
			const connection = network?.();
			if (!connection) throw offline();
			try {
				return await connection.call(
					peer.address,
					{ action: "sign-out", message },
					peer.id,
					AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]),
				);
			} catch {
				throw offline();
			}
		},
	});
	let running: ReturnType<typeof links.reconcile> | undefined;
	function refresh() {
		running ??= links.reconcile().finally(() => {
			running = undefined;
		});
		return running;
	}
	let timer: NodeJS.Timeout | undefined;
	function start() {
		if (timer) return;
		const sync = () => {
			void refresh().catch(() => {
				if (!stop.signal.aborted) process.emitWarning("Could not refresh linked sign-outs. Retrying shortly.");
			});
		};
		timer = setInterval(sync, 15000).unref();
		sync();
	}
	async function manage(input: SignOutAction) {
		const changed = () => new HttpError(409, "This sign-out link changed or expired. Refresh Devices.");
		if (input.action === "retry") return refresh();
		if (input.action === "cancel") {
			if (!(await links.withdraw(input.id))) throw changed();
			return { ok: true };
		}
		const connection = network?.();
		if (!connection) throw offline();
		const peers = await connection.list().catch(() => {
			throw offline();
		});
		const machine = peers.find((peer) => peer.id === input.machine && peer.accessId === input.accessId);
		if (!machine) throw new HttpError(409, "Machine enrollment changed. Refresh Devices.");
		if (!machine.online) throw offline();
		const peer = { id: machine.accessId, address: machine.id };
		if (input.action === "offers") {
			const offers = await links.available(peer).catch(() => {
				throw offline();
			});
			return { offers };
		}
		const device = await db.get<{ name: string }>(
			"SELECT name FROM tome_app_devices WHERE id=? AND pending_until IS NULL AND expires>?",
			input.device,
			Date.now(),
		);
		if (!device) throw new HttpError(409, "Choose a confirmed phone and try again.");
		try {
			if (input.action === "offer") return await links.offer(input.device, peer, device.name);
			await links.accept(input.device, peer, input.id);
			return { ok: true };
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw changed();
		}
	}
	async function verify(session: string) {
		try {
			return await links.verify(session);
		} catch {
			throw offline();
		}
	}
	return {
		start,
		manage,
		verify,
		revoke: links.revoke,
		receive: links.receive,
		async settings() {
			const rows = await links.list();
			return rows.length
				? {
						signOutLinks: rows.map(({ id, session, state, expires, address }) => ({
							id,
							session,
							state,
							expires,
							address,
						})),
					}
				: {};
		},
		async close() {
			clearInterval(timer);
			stop.abort();
			await running;
		},
	};
}
