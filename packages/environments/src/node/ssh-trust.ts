import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SshAddress } from "./ssh-options.ts";

const run = promisify(execFile);
const knownAlgorithms = [
	"ssh-ed25519",
	"ecdsa-sha2-nistp256",
	"ecdsa-sha2-nistp384",
	"ecdsa-sha2-nistp521",
	"ssh-rsa",
] as const;
export function checkAddress({ hostname, port }: SshAddress) {
	if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Enter a valid SSH port.");
	if (hostname.includes("%")) throw new Error("Enter an SSH hostname or IP address without a zone identifier.");
	if (
		isIP(hostname) === 0 &&
		(hostname.length > 253 ||
			!hostname
				.replace(/\.$/, "")
				.split(".")
				.every((label) => /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/i.test(label)))
	)
		throw new Error("Choose one SSH hostname or IP address.");
}

/** Show this fingerprint for independent verification before trusting a machine. */
export function sshFingerprint(hostKey: string) {
	const [algorithm, encoded, extra] = hostKey.split(" ");
	if (!encoded || extra !== undefined || !knownAlgorithms.some((key) => key === algorithm) || encoded.length > 16384)
		throw new Error("Invalid SSH host key.");
	const bytes = Buffer.from(encoded, "base64");
	if (
		bytes.length < 32 ||
		bytes.toString("base64") !== encoded ||
		bytes.subarray(4, 4 + bytes.readUInt32BE(0)).toString() !== algorithm
	)
		throw new Error("Invalid SSH host key.");
	return `SHA256:${createHash("sha256").update(bytes).digest("base64").replace(/=+$/, "")}`;
}

/** Obtain a candidate host key. No credentials are sent and no trust is saved. */
export async function identifySshHost(address: SshAddress, signal?: AbortSignal) {
	checkAddress(address);
	const { stdout } = await run(
		"ssh-keyscan",
		["-T", "5", "-t", "ed25519,ecdsa,rsa", "-p", String(address.port), address.hostname],
		{
			windowsHide: true,
			timeout: 16000,
			maxBuffer: 65536,
			signal,
		},
	);
	const lines = stdout
		.split("\n")
		.filter((line) => line && !line.startsWith("#"))
		.map((line) => line.trim().split(/\s+/));
	for (const key of knownAlgorithms) {
		const candidate = lines.find((row) => row[1] === key);
		if (!candidate) continue;
		const hostKey = `${key} ${candidate[2]}`;
		return { hostKey, fingerprint: sshFingerprint(hostKey) };
	}
	throw new Error("The machine did not present a supported SSH host key.");
}

export async function generateSshIdentity() {
	const directory = await mkdtemp(join(tmpdir(), "tome-identity-"));
	try {
		const file = join(directory, "id");
		await run("ssh-keygen", ["-q", "-t", "ed25519", "-C", "tome", "-N", "", "-f", file], {
			windowsHide: true,
			timeout: 15000,
		});
		return { publicKey: (await readFile(`${file}.pub`, "utf8")).trim(), privateKey: await readFile(file, "utf8") };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
