import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import type { Readable } from "node:stream";
import type { Socket } from "node:net";
import { join } from "node:path";
import { isRecord } from "@tome/kit/json";

const secretName = "service";
export const maxLine = 512 * 1024;
const noFile = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

export function terminalName(name: unknown) {
	if (typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(name))
		throw new Error("Use a short terminal name starting with a letter.");
	return name;
}

export function socketLocation(token: string) {
	const suffix = createHash("sha256").update(token).digest("hex").slice(0, 40);
	if (process.platform === "win32") return `\\\\.\\pipe\\tome-shell-${suffix}`;
	if (process.platform === "linux") return `\0tome-shell-${suffix}`;
	return `/tmp/tome-shell-${suffix}`;
}

export function serviceDirectory(root: string, create = false) {
	if (create) mkdirSync(root, { mode: 0o700, recursive: true });
	const folder = lstatSync(root);
	if (
		!folder.isDirectory() ||
		(process.platform !== "win32" && (folder.uid !== process.getuid?.() || (folder.mode & 0o077) !== 0))
	)
		throw new Error("Use a private directory for terminal sessions.");
}

export function serviceToken(root: string) {
	try {
		serviceDirectory(root);
		const file = join(root, secretName);
		const info = lstatSync(file);
		if (!info.isFile() || info.nlink !== 1 || info.size !== 64) throw new Error("Invalid terminal service state.");
		const token = readFileSync(file, "utf8");
		if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid terminal service state.");
		return token;
	} catch (error) {
		if (noFile(error)) return;
		throw error;
	}
}

export function publish(root: string, token: string) {
	const temp = join(root, randomBytes(12).toString("hex"));
	writeFileSync(temp, token, { mode: 0o600, flag: "wx" });
	try {
		renameSync(temp, join(root, secretName));
	} catch (error) {
		unlinkSync(temp);
		throw error;
	}
}

export function secureSocket(address: string) {
	if (address.startsWith("/")) chmodSync(address, 0o600);
}

// Abstract sockets and named pipes have no filesystem entry.
export function clearStaleSocket(previous: string) {
	const address = socketLocation(previous);
	if (address.startsWith("/")) rmSync(address, { force: true });
}

export function removeServiceFile(root: string) {
	try {
		rmSync(join(root, secretName), { force: true });
	} catch {
		process.emitWarning("Could not remove the terminal service file.");
	}
}

export function send(socket: Socket, data: object) {
	const frame = `${JSON.stringify(data)}\n`;
	if (Buffer.byteLength(frame) > maxLine) throw new RangeError("Terminal request too large.");
	return socket.write(frame);
}

/** Pause just past the first line, retaining any following binary stream on the socket. */
export function receive(socket: Readable): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const parts: Buffer[] = [];
		function done() {
			socket.pause();
			socket.off("close", interrupted);
			socket.off("error", interrupted);
			socket.off("data", data);
		}
		function interrupted() {
			done();
			reject(new Error("Terminal service disconnected."));
		}
		function data(chunk: Buffer) {
			const newline = chunk.indexOf(10);
			const part = newline < 0 ? chunk : chunk.subarray(0, newline);
			size += part.length;
			if (size > maxLine) return interrupted();
			parts.push(part);
			if (newline < 0) return;
			done();
			if (newline + 1 < chunk.length) socket.unshift(chunk.subarray(newline + 1));
			try {
				const message: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
				if (!isRecord(message)) throw new Error("Invalid terminal message.");
				resolve(message);
			} catch (error) {
				reject(error);
			}
		}
		socket.once("close", interrupted);
		socket.once("error", interrupted);
		socket.on("data", data);
		socket.resume();
	});
}
