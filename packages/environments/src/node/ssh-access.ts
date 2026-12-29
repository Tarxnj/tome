import { closeOnSocketFailure } from "./socket-lifetime.ts";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Server } from "node:net";
import { once } from "node:events";
import { addAbortSignal } from "node:stream";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeWorkerArtifact, quotePosix } from "./native-worker.ts";
import type { SshTarget } from "./ssh-options.ts";
import { checkAddress, sshFingerprint } from "./ssh-trust.ts";

export type SshLaunch = { argv: string[]; environment: Record<string, string>; close: () => Promise<void> };

export function checkSshTarget({ host, connection, config }: SshTarget) {
	if (!/^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(host)) throw new Error("Expected an SSH host alias.");
	if (!connection) return;
	checkAddress(connection);
	sshFingerprint(connection.hostKey);
	if (config || !/^[a-z0-9_][a-z0-9_@. \\-]{0,127}$/i.test(connection.user))
		throw new Error("Invalid SSH login name.");
	const auth = connection.authentication;
	if (
		auth.kind === "identity" &&
		(!auth.privateKey || auth.privateKey.length > 65536 || auth.privateKey.includes("\0"))
	)
		throw new Error("Invalid SSH private key.");
	if (auth.kind === "password" && !auth.password) throw new Error("Enter an SSH password.");
	const secret = auth.kind === "password" ? auth.password : auth.kind === "identity" ? auth.passphrase : undefined;
	if (secret && (secret.length > 4096 || secret.includes("\0") || secret.includes("\n") || secret.includes("\r")))
		throw new Error("Invalid SSH credential.");
}

const common = [
	"-a",
	"-x",
	"-o",
	"StrictHostKeyChecking=yes",
	"-o",
	"ClearAllForwardings=yes",
	"-o",
	"ConnectTimeout=10",
];
export function aliasArgs(target: SshTarget) {
	if (target.connection) throw new Error("Call prepareTerminal for a managed SSH machine.");
	return [...(target.config ? ["-F", target.config] : []), "-o", "BatchMode=yes", ...common, "--", target.host];
}

// Never put a password on a command line, in a file or in an environment variable.
async function askPass(directory: string, server: Server) {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Could not start the SSH credential helper.");
	const executable = join(directory, process.platform === "win32" ? "askpass.exe" : "askpass");
	if (process.platform === "win32") {
		const artifact = await nativeWorkerArtifact({
			platform: "windows",
			arch: process.arch === "arm64" ? "arm64" : "amd64",
		});
		await writeFile(executable, artifact.body, { mode: 0o700, flag: "wx" });
	} else {
		const script = `const net = require("node:net");
if (!/password|passphrase/i.test(process.argv.slice(1).join(" "))) process.exit(1);
const connection = net.connect({host:"127.0.0.1",port:Number(process.env.TOME_SSH_ASKPASS_PORT)});
connection.setTimeout(5000,()=>process.exit(1));
connection.on("error",()=>process.exit(1));
connection.on("connect",()=>connection.write(process.env.TOME_SSH_ASKPASS_TOKEN+"\\n"));
connection.pipe(process.stdout);`;
		await writeFile(
			executable,
			`#!/bin/sh\nexec ${quotePosix(process.execPath)} -e ${quotePosix(script)} -- "$@"\n`,
			{ mode: 0o700, flag: "wx" },
		);
	}
	return {
		DISPLAY: process.env.DISPLAY || "tome-ssh",
		SSH_ASKPASS: executable,
		SSH_ASKPASS_REQUIRE: "force",
		TOME_SSH_ASKPASS_PORT: String(address.port),
		TOME_SSH_ASKPASS_ADDRESS: `127.0.0.1:${address.port}`,
	};
}

export async function prepareSsh(target: SshTarget, mode: string[], command?: string): Promise<SshLaunch> {
	const suffix = command === undefined ? [] : [command];
	const { connection } = target;
	if (!connection)
		return {
			argv: ["ssh", ...mode, ...aliasArgs(target), ...suffix],
			environment: {},
			close: () => Promise.resolve(),
		};
	const { authentication: auth, hostKey, hostname, user, port } = connection;
	const directory = await mkdtemp(join(tmpdir(), "tome-ssh-"));
	const prompts = new AbortController();
	let server: Server | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let closing: Promise<void> | undefined;
	const close = () => {
		if (closing) return closing;
		clearTimeout(timer);
		server?.close();
		prompts.abort();
		closing = rm(directory, { force: true, recursive: true, maxRetries: 3 });
		return closing;
	};
	try {
		await chmod(directory, 0o700);
		const known = join(directory, "known_hosts");
		await writeFile(known, `tome ${hostKey}\n`, { mode: 0o600, flag: "wx" });
		if (/["%\r\n$]/.test(known)) throw new Error("Unsupported temporary SSH directory.");
		const algorithm = hostKey.split(" ")[0];
		const args = [
			"ssh",
			...mode,
			"-F",
			"none",
			...common,
			"-o",
			"HostKeyAlias=tome",
			"-o",
			`HostKeyAlgorithms=${algorithm === "ssh-rsa" ? "rsa-sha2-512,rsa-sha2-256" : algorithm}`,
			"-o",
			`UserKnownHostsFile="${known.replaceAll("\\", "/")}"`,
			"-o",
			"GlobalKnownHostsFile=none",
			"-o",
			"UpdateHostKeys=no",
			"-o",
			"CheckHostIP=no",
			"-l",
			user,
			"-p",
			String(port),
		];
		let environment: Record<string, string> = { SSH_ASKPASS_REQUIRE: "never" };
		if (auth.kind === "system") args.push("-o", "BatchMode=yes");
		else {
			args.push("-o", "NumberOfPasswordPrompts=1", "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none");
			if (auth.kind === "identity") {
				const path = join(directory, "identity");
				await writeFile(path, `${auth.privateKey.trim()}\n`, { mode: 0o600, flag: "wx" });
				args.push("-i", path, "-o", "PreferredAuthentications=publickey");
			} else args.push("-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no");
			const secret = auth.kind === "identity" ? auth.passphrase : auth.password;
			if (secret) {
				const token = randomBytes(32).toString("hex");
				let used = false;
				server = createServer((socket) => {
					closeOnSocketFailure(socket, 5000);
					addAbortSignal(prompts.signal, socket);
					let input = "";
					socket.on("data", (chunk) => {
						input += chunk.toString();
						if (!used && input.length <= token.length && !input.includes("\n")) return;
						if (used || input !== `${token}\n`) {
							socket.destroy();
							return;
						}
						used = true;
						socket.end(`${secret}\n`);
					});
				});
				environment = { ...(await askPass(directory, server)), TOME_SSH_ASKPASS_TOKEN: token };
			} else args.push("-o", "BatchMode=yes");
		}
		timer = setTimeout(() => releaseSsh({ close }), 45000).unref();
		return { argv: [...args, "--", hostname, ...suffix], environment, close };
	} catch (error) {
		await close();
		throw error;
	}
}

export function releaseSsh(launch: Pick<SshLaunch, "close">) {
	void launch.close().catch(() => process.emitWarning("Could not clean up temporary SSH authentication files."));
}

export function launchSsh(request: SshLaunch, command?: string): ChildProcessWithoutNullStreams {
	try {
		const args = request.argv.slice(1);
		if (command !== undefined) args.push(command);
		const child = spawn("ssh", args, { windowsHide: true, env: { ...process.env, ...request.environment } });
		child.once("close", () => releaseSsh(request));
		child.once("error", () => releaseSsh(request));
		return child;
	} catch (error) {
		releaseSsh(request);
		throw error;
	}
}

/** Request a normal exit first. child.killed only signals delivery, not process exit. */
export function stopSsh(child: ChildProcessWithoutNullStreams) {
	if (child.exitCode !== null || child.signalCode !== null || child.killed || !child.kill()) return;
	const force = setTimeout(() => child.kill("SIGKILL"), 3000).unref();
	child.once("exit", () => clearTimeout(force));
}

export async function runSsh(
	target: SshTarget,
	command: string,
	options: { input?: Uint8Array; signal?: AbortSignal | undefined },
) {
	options.signal?.throwIfAborted();
	const launch = await prepareSsh(target, ["-T"], command);
	if (options.signal?.aborted) {
		releaseSsh(launch);
		options.signal.throwIfAborted();
	}
	const child = launchSsh(launch);
	return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
		let stdout = "",
			stdoutBytes = 0,
			stderr = "",
			settled = false;
		const done = (error?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			options.signal?.removeEventListener("abort", abort);
			if (error) {
				stopSsh(child);
				reject(error);
			} else resolve({ stdout, stderr });
		};
		const abort = () => done(Object.assign(new Error("SSH operation aborted."), { name: "AbortError" }));
		const timer = setTimeout(() => done(new Error("SSH operation timed out.")), 120000);
		child.stdout.setEncoding("utf8").on("data", (data: string) => {
			if (settled) return;
			stdoutBytes += Buffer.byteLength(data);
			if (stdoutBytes > 2 * 1024 * 1024) return done(new Error("SSH output exceeded its limit."));
			stdout += data;
		});
		child.stderr.setEncoding("utf8").on("data", (data) => {
			stderr = (stderr + data).slice(-8192);
		});
		child.once("error", done);
		child.stdin.on("error", done);
		child.stdout.on("error", done);
		child.stderr.on("error", done);
		child.once("close", (code) =>
			done(code === 0 ? undefined : new Error(stderr.trim() || `SSH exited with status ${code}.`)),
		);
		options.signal?.addEventListener("abort", abort, { once: true });
		if (options.signal?.aborted) return abort();
		child.stdin.end(options.input);
	});
}
