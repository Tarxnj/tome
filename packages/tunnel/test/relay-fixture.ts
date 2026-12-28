import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished } from "vitest";

export function relayFixture() {
	const dir = mkdtempSync(join(tmpdir(), "tome-tunnel-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	const cert = join(dir, "cert"),
		key = join(dir, "key");
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-days",
			"1",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost,DNS:*.tome.test,IP:127.0.0.1",
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ stdio: "ignore" },
	);
	const ca = readFileSync(cert);
	return { dir, cert, key, ca, bind: "127.0.0.1", port: 0, control: 0 };
}

export async function enrollFromCli(command: "join" | "enroll", invite: string, file: string, cert: string) {
	const client = spawn(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			'import { relayCommand } from "./cli.ts"; await relayCommand(process.argv.slice(1))',
			command,
			file,
		],
		{
			cwd: new URL("../src/", import.meta.url),
			env: { ...process.env, NODE_EXTRA_CA_CERTS: cert },
			timeout: 15000,
		},
	);
	let output = "";
	for (const stream of [client.stdout, client.stderr]) stream.on("data", (data) => (output += data));
	const closed = once(client, "close");
	client.stdin.end(`${invite}\n`);
	expect((await closed)[0], output).toBe(0);
	expect(output).not.toContain(invite);
	return output;
}
