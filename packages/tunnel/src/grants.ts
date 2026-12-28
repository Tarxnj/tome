import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
	openSync,
	closeSync,
	writeSync,
	ftruncateSync,
} from "node:fs";
import { join } from "node:path";
import { hostname } from "./transport.ts";

export const record = (dir: string, origin: string) => join(dir, `${hostname(origin)}.grant`);
export const digest = (origin: string, token: string) => createHash("sha256").update(`${origin}\n${token}`).digest();

export function grantHost(
	dir: string,
	origin: string,
	file: string,
	control: number,
	membership?: { group: string; gateway: string },
) {
	if (membership) {
		hostname(membership.gateway);
		if (!/^[a-z0-9-]{1,64}$/.test(membership.group) || Number(new URL(membership.gateway).port || 443) !== control)
			throw new Error("Use a private group name and the HTTPS control address.");
	}
	if (!Number.isInteger(control) || control < 1 || control > 65535) throw new Error("Invalid relay control port.");
	const token = randomBytes(32).toString("base64url");
	const path = record(dir, origin);
	mkdirSync(dir, { mode: 0o700, recursive: true });
	writeFileSync(path, digest(origin, token), { flag: "wx", mode: 0o600 });
	try {
		if (membership) recordGroup(dir, origin, membership.group, digest(origin, token));
		writeFileSync(file, JSON.stringify({ origin, token, control, machine: membership?.gateway }), {
			flag: "wx",
			mode: 0o600,
		});
	} catch (error) {
		revokeHost(dir, origin);
		throw error;
	}
}

function recordGroup(dir: string, origin: string, group: string, hash: Buffer) {
	writeFileSync(`${record(dir, origin)}.group`, JSON.stringify({ group, origin, hash: hash.toString("hex") }), {
		mode: 0o600,
	});
}
export function inviteHost(dir: string, origin: string, gateway: string, now = Date.now(), group?: string) {
	if (group !== undefined && !/^[a-z0-9-]{1,64}$/.test(group)) throw new Error("Use a private group name.");
	hostname(gateway);
	const code = randomBytes(32).toString("base64url");
	const path = record(dir, origin);
	mkdirSync(dir, { mode: 0o700, recursive: true });
	const invite = { group, expires: now + 600000, digest: digest(origin, code).toString("hex") };
	writeFileSync(path, JSON.stringify(invite), { flag: "wx", mode: 0o600 });
	return `${gateway}/${group ? "join" : "enroll"}#${new URLSearchParams({ origin, code })}`;
}

export function redeem(dir: string, origin: string, code: string, machine: boolean) {
	// A concurrent revoke must never be undone by recreating the grant path.
	const file = openSync(record(dir, origin), "r+");
	try {
		const stored = readFileSync(file);
		if (stored.length === 32) return;
		const invite = JSON.parse(stored.toString("utf8"));
		if (Boolean(invite.group) !== machine) return;
		if (invite.expires <= Date.now() || !timingSafeEqual(Buffer.from(invite.digest, "hex"), digest(origin, code)))
			return;
		const token = randomBytes(32).toString("base64url");
		const hash = digest(origin, token);
		if (writeSync(file, hash, 0, hash.length, 0) !== hash.length) throw new Error("Relay enrollment failed");
		ftruncateSync(file, hash.length);
		if (machine) recordGroup(dir, origin, invite.group, hash);
		return token;
	} finally {
		closeSync(file);
	}
}

export function revokeHost(dir: string, origin: string) {
	const path = record(dir, origin);
	unlinkSync(path);
	if (existsSync(`${path}.group`)) unlinkSync(`${path}.group`);
}

export function registeredHosts(dir: string) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isFile() && /^[a-z0-9][a-z0-9.-]*[a-z0-9]\.grant$/.test(entry.name))
		.map((entry) => entry.name.slice(0, -6))
		.sort();
}
