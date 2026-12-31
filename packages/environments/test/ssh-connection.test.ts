import { spawn, spawnSync, execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/kit/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { getOrThrow } from "../src/execution-env.ts";
import {
	generateSshIdentity,
	identifySshHost,
	SshMachine,
	sshFingerprint,
	type TrustedSshConnection,
} from "../src/node/index.ts";
import {
	detectRemoteSystem,
	nativeWorkerArtifact,
	provisionNativeWorker,
	quotePosix,
	quotePowerShell,
} from "../src/node/native-worker.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createConnection, Server, type Socket } from "node:net";
import * as ssh from "../src/node/ssh-access.ts";

const run = promisify(execFile);
const posix = process.platform !== "win32";
const workerPath = fileURLToPath(new URL("../dist/native/manifest.json", import.meta.url));
const keyBlob = Buffer.concat([
	Buffer.from([0, 0, 0, 11]),
	Buffer.from("ssh-ed25519"),
	Buffer.from([0, 0, 0, 32]),
	Buffer.alloc(32, 4),
]);
const hostKey = `ssh-ed25519 ${keyBlob.toString("base64")}`;
const base: TrustedSshConnection = {
	hostname: "dev.example",
	port: 2022,
	user: "developer",
	hostKey,
	authentication: { kind: "system" },
};
async function directory() {
	const dir = await mkdtemp(join(tmpdir(), "ssh connection "));
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true, maxRetries: 4 });
	});
	return dir;
}

it("validates the address and key before any SSH authentication", async () => {
	for (const hostname of [
		"-p22",
		"two hosts",
		"10.0.0.0/24",
		"node#port",
		"fe80::1%eth1",
		"bad\nhostname",
		"x,other",
		"",
	])
		await expect(identifySshHost({ hostname, port: 22 })).rejects.toThrow("hostname");
	expect(() => new SshMachine({ host: "dev", connection: { ...base, port: 65536 } })).toThrow("port");
	expect(() => new SshMachine({ host: "dev", connection: { ...base, user: "-f" } })).toThrow("login");
	for (const key of ["x", `ssh-rsa ${keyBlob.toString("base64")}`, `${hostKey}\n${hostKey}`, `${hostKey} extra`])
		expect(() => sshFingerprint(key)).toThrow("key");
	expect(
		() =>
			new SshMachine({
				host: "dev",
				connection: { ...base, authentication: { kind: "password", password: "two\npasswords" } },
			}),
	).toThrow("credential");
	for (const authentication of [
		{ kind: "identity", privateKey: "" },
		{ kind: "password", password: "" },
	] as const)
		expect(() => new SshMachine({ host: "dev", connection: { ...base, authentication } })).toThrow(/key|password/);
	expect(() => new SshMachine({ host: "dev", connection: base }).terminal("/tmp")).toThrow("prepareTerminal");
});

it.skipIf(!posix)(
	"separates first contact from trust and authenticates once with a scoped password prompt",
	async () => {
		const dir = await directory();
		const keyOutput = `dev.example ${hostKey}`;
		await writeFile(join(dir, "ssh-keyscan"), `#!/bin/sh\nprintf "%s\\n" "${keyOutput}"\n`, { mode: 0o700 });
		vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
		expect(await identifySshHost(base)).toEqual({
			hostKey,
			fingerprint: `SHA256:${createHash("sha256").update(keyBlob).digest("base64").replace(/=+$/, "")}`,
		});
		await writeFile(join(dir, "ssh-keyscan"), "#!/bin/sh\necho '# no supported key'\n");
		await expect(identifySshHost(base)).rejects.toThrow("supported SSH host key");
		const secret = "temporary password";
		const target = new SshMachine({
			host: "editor",
			connection: { ...base, authentication: { kind: "password", password: secret } },
		});
		vi.stubEnv("DISPLAY", ":99");
		const launch = await target.prepareTerminal("/srv/editor");
		const helper = launch.environment.SSH_ASKPASS;
		if (!helper) throw new Error("Missing password helper");
		try {
			expect(launch.environment.DISPLAY).toBe(":99");
			expect(JSON.stringify(launch)).not.toContain(secret);
			expect(await readFile(helper, "utf8")).not.toContain(secret);
			expect(launch.argv).toEqual(
				expect.arrayContaining([
					"StrictHostKeyChecking=yes",
					"HostKeyAlias=tome",
					"-p",
					"2022",
					"IdentityAgent=none",
					"-F",
					"none",
				]),
			);
			const env = { ...process.env, ...launch.environment };
			await expect(run(helper, ["Accept unknown key?"], { env })).rejects.toThrow();
			expect((await run(helper, ["Password:"], { env })).stdout).toBe(`${secret}\n`);
			expect((await run(helper, ["Password:"], { env })).stdout).toBe("");
		} finally {
			await launch.close();
		}
		expect(existsSync(helper)).toBe(false);
	},
);

it.skipIf(!posix || spawnSync("ssh-keygen", ["-?"]).error !== undefined)(
	"uses a private temporary identity file and clears it on disposal",
	async () => {
		const { privateKey, publicKey } = await generateSshIdentity();
		expect(publicKey).toContain("ssh-ed25519 ");
		const target = new SshMachine({
			host: "editor",
			connection: { ...base, authentication: { kind: "identity", privateKey } },
		});
		const launch = await target.prepareTerminal("/home/developer");
		const path = launch.argv.at(launch.argv.indexOf("-i") + 1);
		if (!path) throw new Error("Missing key");
		try {
			expect((await stat(path)).mode & 0o777).toBe(0o600);
			expect((await run("ssh-keygen", ["-y", "-f", path])).stdout.trim()).toBe(publicKey);
		} finally {
			await launch.close();
		}
		expect(existsSync(path)).toBe(false);
	},
);

it("cancels a caller while a shared worker is still starting and closes the pending launch on cleanup", async () => {
	let count = 0;
	const env = connectEnvironment({
		cwd: "/project",
		id: "offline",
		start: (signal) =>
			new Promise((_, reject) => {
				count++;
				signal.addEventListener("abort", () => reject(new Error("Closing.")), { once: true });
			}),
	});
	const controller = new AbortController();
	const first = env.exists("file", withAbortSignal(controller.signal, context));
	const next = env.exists("file", context);
	controller.abort();
	await expect(first).resolves.toMatchObject({ ok: false, error: { code: "aborted" } });
	expect(count).toBe(1);
	await env.cleanup();
	await expect(next).resolves.toMatchObject({ ok: false, error: { message: "Closing." } });
});

it.skipIf(!posix || !existsSync(workerPath))(
	"installs without remote Node, rechecks the executable and removes only this verified worker",
	async () => {
		const dir = await directory();
		await writeFile(
			join(dir, "ssh"),
			'#!/bin/sh\nfor cmd do :; done\ncase "$cmd" in *"command -v node"*) printf false; exit;; *"cat > "*) echo upload >> "$HOME/uploads";; esac\nexec /bin/sh -c "$cmd"\n',
			{ mode: 0o700 },
		);
		vi.stubEnv("HOME", dir);
		vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
		const machine = new SshMachine({ host: "lab" });
		for (let i = 0; i < 2; i++) {
			const env = machine.environment(dir);
			try {
				getOrThrow(await env.writeFile("result", `hi ${i}`, context));
				expect(getOrThrow(await env.readTextFile("result", context))).toBe(`hi ${i}`);
			} finally {
				await env.cleanup();
			}
		}
		expect(await readFile(join(dir, "uploads"), "utf8")).toBe("upload\n");
		const folder = join(dir, ".local", "share", "tome", "workers");
		const [hash] = await readdir(folder);
		expect(hash).toMatch(/^[a-f0-9]{64}$/);
		expect(await machine.removeWorker()).toBe(true);
		expect(await machine.removeWorker()).toBe(false);
		expect(await readdir(folder)).toEqual([]);
		expect(await readFile(join(dir, "result"), "utf8")).toBe("hi 1");
	},
);

it.skipIf(!posix || !existsSync(workerPath))(
	"uses a native worker when an installed Node fails its probe and preserves Node-only mode",
	async () => {
		const dir = await directory();
		await writeFile(join(dir, "ssh"), '#!/bin/sh\nfor cmd do :; done\nexec /bin/sh -c "$cmd"\n', { mode: 0o700 });
		await writeFile(join(dir, "node"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
		vi.stubEnv("HOME", dir);
		vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
		const only = new SshMachine({ host: "lab", worker: "node" }).environment(dir);
		try {
			expect((await only.fileInfo(".", context)).ok).toBe(false);
			expect(existsSync(join(dir, ".local"))).toBe(false);
		} finally {
			await only.cleanup();
		}
		const automatic = new SshMachine({ host: "lab" }).environment(dir);
		try {
			expect(getOrThrow(await automatic.fileInfo(".", context)).kind).toBe("directory");
		} finally {
			await automatic.cleanup();
		}
	},
);

it("does not open another SSH connection for stale reader requests", async () => {
	let starts = 0;
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "stale",
		start: () => {
			starts++;
			return spawn(process.execPath, [
				"--conditions=source",
				fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url)),
			]);
		},
	});
	onTestFinished(() => env.cleanup());
	const old = getOrThrow(await env.openTextLineReader("package.json", context));
	await env.cleanup();
	expect(await old.readLine(context)).toMatchObject({ ok: false, error: { code: "invalid" } });
	expect(starts).toBe(1);
	const next = getOrThrow(await env.openTextLineReader("package.json", context));
	await old.close(context);
	expect(getOrThrow(await next.readLine(context))?.text).toBe("{");
	expect(starts).toBe(2);
	await next.close(context);
});

it("distinguishes Android ARM64 from a Linux host with the same kernel name", async () => {
	const probe = (cpu: string, marker: string) => async (command: string) => {
		if (command === "uname -sm") return { stdout: `Linux ${cpu}`, stderr: "" };
		if (command.includes("/system/bin/getprop")) return { stdout: marker, stderr: "" };
		throw new Error("Unexpected probe");
	};
	await expect
		.soft(detectRemoteSystem(probe("aarch64", "android:34")))
		.resolves.toEqual({ platform: "android", arch: "arm64" });
	await expect.soft(detectRemoteSystem(probe("arm64", ""))).resolves.toEqual({ platform: "linux", arch: "arm64" });
	await expect(detectRemoteSystem(probe("x86_64", "android:34"))).rejects.toThrow(/Android/);
	await expect(detectRemoteSystem(probe("aarch64", "android:"))).rejects.toThrow(/Android/);
});

it("provisions only a verified Android artifact and prepares a writable temporary directory", async () => {
	const dir = await directory();
	const body = Buffer.from('#!/bin/sh\nprintf "%s" "$TMPDIR"\n');
	const sha256 = createHash("sha256").update(body).digest("hex");
	const file = "tome-worker-android-arm64";
	const system = { platform: "android", arch: "arm64" } as const;
	await writeFile(join(dir, file), body);
	await writeFile(
		join(dir, "manifest.json"),
		JSON.stringify({
			format: 1,
			protocol: 1,
			artifacts: [{ ...system, file, bytes: body.length, sha256 }],
		}),
	);
	let uploads = 0;
	const env = { HOME: dir, PATH: process.env.PATH };
	const worker = await provisionNativeWorker(
		async (command, options) => {
			if (command === "uname -sm") return { stdout: "Linux aarch64", stderr: "" };
			if (command.includes("/system/bin/getprop")) return { stdout: "android:34", stderr: "" };
			expect(command).toContain(sha256);
			if (options?.input) {
				expect(options.input).toEqual(body);
				uploads++;
			}
			if (!posix) return { stdout: "", stderr: "" };
			const result = spawnSync("/bin/sh", ["-c", command], { input: options?.input, env, encoding: "utf8" });
			expect(result.status, result.stderr).toBe(0);
			return { stdout: result.stdout, stderr: result.stderr };
		},
		"/work",
		{ directory: dir },
	);
	expect(uploads).toBe(1);
	expect(worker.platform).toBe("android");
	expect(worker.command).toContain("TMPDIR");
	expect(worker.removeCommand).toContain(sha256);
	if (posix) {
		const invoke = (extra = {}) => run("/bin/sh", ["-c", worker.command], { env: { ...env, ...extra } });
		const temp = join(dir, ".cache", "tome", "tmp");
		expect((await invoke()).stdout).toBe(temp);
		expect((await stat(temp)).mode & 0o777).toBe(0o700);
		expect((await invoke({ TMPDIR: dir })).stdout).toBe(dir);
		await expect(invoke({ TMPDIR: join(dir, file) })).rejects.toThrow(/writable TMPDIR/);
		await run("/bin/sh", ["-c", worker.removeCommand], { env });
		await expect(invoke()).rejects.toThrow(/failed verification/);
	}
});

it("verifies a Windows artifact, transports bytes over a text channel and launches only after a digest check", async () => {
	const dir = await directory();
	const body = Buffer.from([0, 255, 77, 90, 10]);
	const sha256 = createHash("sha256").update(body).digest("hex");
	const system = { platform: "windows", arch: "arm64" } as const;
	const file = "tome-worker-windows-arm64.exe";
	await writeFile(
		join(dir, "manifest.json"),
		JSON.stringify({ format: 1, protocol: 1, artifacts: [{ ...system, file, bytes: body.length, sha256 }] }),
	);
	await writeFile(join(dir, file), body);
	function script(command: string) {
		return Buffer.from(command.split(" ").at(-1) ?? "", "base64").toString("utf16le");
	}
	let uploaded = false;
	const worker = await provisionNativeWorker(
		async (command, options) => {
			if (command === "uname -sm") throw new Error("uname unavailable");
			const ps = script(command);
			if (ps.includes("OSArchitecture")) return { stdout: "tome-windows:arm64", stderr: "" };
			expect(ps).toContain(sha256);
			if (options?.input) {
				uploaded = true;
				expect(ps).toContain("[Console]::In.ReadLine()");
				expect(Buffer.from(options.input).toString()).toBe(`${body.toString("base64")}\n`);
			}
			return { stdout: "", stderr: "" };
		},
		"C:/work",
		{ directory: dir },
	);
	expect(uploaded).toBe(true);
	expect(script(worker.command)).toContain("Installed worker failed verification");
	expect(script(worker.command)).toContain("Process]::Start");
	expect(script(worker.removeCommand)).toContain("Remove-Item");
	await writeFile(join(dir, file), Buffer.alloc(body.length, 7));
	await expect(nativeWorkerArtifact(system, { directory: dir })).rejects.toThrow("failed verification");
});

it.skipIf(!posix)("rejects a folder for a different OS before staging a native worker", async () => {
	const dir = await directory();
	const artifact = {
		platform: "darwin",
		arch: "amd64",
		file: "tome-worker-darwin-amd64",
		bytes: 3,
		sha256: createHash("sha256").update("abc").digest("hex"),
	};
	await writeFile(join(dir, artifact.file), "abc");
	await writeFile(join(dir, "manifest.json"), JSON.stringify({ format: 1, protocol: 1, artifacts: [artifact] }));
	await writeFile(
		join(dir, "ssh"),
		'#!/bin/sh\nfor cmd do :; done\nif [ "$cmd" = "uname -sm" ]; then echo "Darwin x86_64"; else echo unexpected >> "$MARK_FILE"; fi\n',
		{ mode: 0o700 },
	);
	vi.stubEnv("PATH", dir);
	const mark = join(dir, "staged");
	vi.stubEnv("MARK_FILE", mark);
	const machine = new SshMachine({ host: "work", native: { directory: dir } });
	const env = machine.environment("C:/project");
	try {
		expect(await env.exists(".", context)).toMatchObject({
			ok: false,
			error: { message: expect.stringContaining("folder") },
		});
		expect(existsSync(mark)).toBe(false);
	} finally {
		await env.cleanup();
	}
});

it("stops opening a terminal or command when its owner revokes the machine", async () => {
	const owner = new AbortController();
	const machine = new SshMachine({ host: "work", signal: owner.signal, connection: base });
	const terminal = machine.prepareTerminal("/work");
	const result = machine.exec("pwd");
	owner.abort(new Error("Detached"));
	await expect(Promise.allSettled([terminal, result])).resolves.toEqual([
		{ status: "rejected", reason: owner.signal.reason },
		{ status: "rejected", reason: owner.signal.reason },
	]);
	expect(() => machine.terminal("/work")).toThrow("Detached");
	await expect(machine.forward(8011)).rejects.toThrow("Detached");
});

it.skipIf(!posix)("checks output limits in bytes, reports remote failures and stops a running command", async () => {
	const dir = await directory();
	await writeFile(
		join(dir, "ssh"),
		`#!/bin/sh
for cmd do :; done
case "$cmd" in
ok) exec "${process.execPath}" -e 'process.stdout.write("é".repeat(1048576))';;
large) exec "${process.execPath}" -e 'process.stdout.write("é".repeat(1048577))';;
fail) echo 'Check folder' >&2; exit 19;;
stop) : > "$READY"; exec /bin/sleep 15;;
*) exit 3;;
esac
`,
		{ mode: 0o700 },
	);
	const ready = join(dir, "ready");
	vi.stubEnv("READY", ready);
	vi.stubEnv("PATH", dir);
	const host = new SshMachine({ host: "example" });
	expect((await host.exec("ok")).stdout).toHaveLength(1048576);
	await expect(host.exec("large")).rejects.toThrow("SSH output exceeded");
	await expect(host.exec("fail")).rejects.toThrow("Check folder");
	await expect(host.exec("other")).rejects.toThrow("status 3");
	const controller = new AbortController();
	const stopped = host.exec("stop", controller.signal);
	try {
		await expect.poll(() => existsSync(ready)).toBe(true);
	} finally {
		controller.abort();
		await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
	}
});

it("detects supported and unavailable targets without continuing a cancelled check", async () => {
	const probe = (result: string) => async () => ({ stdout: result, stderr: "" });
	await expect(detectRemoteSystem(probe("tome-windows:x64"))).resolves.toEqual({ platform: "windows", arch: "amd64" });
	await expect(detectRemoteSystem(probe("tome-windows:arm32"))).rejects.toThrow("not supported");
	await expect(detectRemoteSystem(probe("Darwin ppc64"))).rejects.toThrow("No native worker");
	const owner = new AbortController();
	const run = vi.fn(async () => {
		owner.abort();
		throw new Error("connection stopped");
	});
	await expect(detectRemoteSystem(run, owner.signal)).rejects.toThrow("connection stopped");
	expect(run).toHaveBeenCalledTimes(1);
});

it("distinguishes missing builds, incompatible bundles and ambiguous worker selections", async () => {
	const dir = await directory();
	const system = { platform: "windows", arch: "amd64" } as const;
	const load = () => nativeWorkerArtifact(system, { directory: dir });
	const save = (data: unknown) => writeFile(join(dir, "manifest.json"), JSON.stringify(data));
	await expect(load()).rejects.toThrow("No verified native SSH worker is bundled");
	const entry = { ...system, file: "tome-worker-windows-amd64.exe", bytes: 3, sha256: "a".repeat(64) };
	const bundle = { format: 1, protocol: 1, artifacts: [entry] };
	await save({ ...bundle, protocol: 2 });
	await expect(load()).rejects.toThrow("Invalid native SSH worker manifest");
	for (const artifacts of [[], [entry, entry], [{ ...entry, sha256: "x" }], [{ ...entry, file: "bad/name" }]]) {
		await save({ ...bundle, artifacts });
		await expect(load()).rejects.toThrow("No verified native SSH worker is available");
	}
	await save({ ...bundle, artifacts: [{ ...entry, file: "tome-worker-linux-amd64" }] });
	await expect(load()).rejects.toThrow("unexpected artifact path");
});

async function expectPromptClosed(client: Socket, timeout: number) {
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("SSH prompt stayed open")), timeout);
		client.once("close", () => {
			clearTimeout(timer);
			resolve();
		});
		// An aborted prompt may end with a TCP reset instead of EOF.
		client.on("error", (error: NodeJS.ErrnoException) => {
			if (error.code !== "ECONNRESET") reject(error);
		});
	});
	expect(client.bytesRead).toBe(0);
}

it.skipIf(!posix && !existsSync(workerPath))(
	"closes unfinished credential prompts as soon as the SSH session is closed",
	async () => {
		const target = new SshMachine({
			host: "editor",
			connection: { ...base, authentication: { kind: "password", password: "test only" } },
		});
		vi.stubEnv("DISPLAY", undefined);
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		const launch = await target.prepareTerminal("/srv/editor");
		const client = createConnection(Number(launch.environment.TOME_SSH_ASKPASS_PORT), "127.0.0.1");
		try {
			await once(client, "connect");
			expect(launch.environment.DISPLAY).toBe("tome-ssh");
			await Promise.all([expectPromptClosed(client, 1500), launch.close()]);
		} finally {
			client.destroy();
			await launch.close();
		}
	},
);

it("cleans up managed launch files after invalid paths and spawn errors", async () => {
	const root = await directory();
	const temp = posix ? "TMPDIR" : "TEMP";
	const bad = await mkdtemp(join(root, "root%"));
	const host = new SshMachine({ host: "test", connection: base });
	vi.stubEnv(temp, bad);
	await expect(host.prepareTerminal("/work")).rejects.toThrow("temporary SSH directory");
	expect(await readdir(bad)).toEqual([]);
	vi.stubEnv(temp, root);
	await expect(host.exec("malformed\0")).rejects.toThrow(/null bytes/i);
	await expect.poll(() => readdir(root)).toEqual([bad.slice(root.length + 1)]);
});

it.skipIf(!posix)("releases a managed launch revoked while opening a worker or forwarding a port", async () => {
	const root = await directory();
	await writeFile(join(root, "ssh"), "#!/bin/sh\necho 22.19.0\n", { mode: 0o700 });
	vi.stubEnv("PATH", root);
	const prepare = ssh.prepareSsh;
	const prepareSpy = vi.spyOn(ssh, "prepareSsh");
	try {
		for (const phase of ["worker", "forward"] as const) {
			const owner = new AbortController();
			const host = new SshMachine({ host: "editor", connection: base, signal: owner.signal, worker: "node" });
			const release = vi.fn(async () => {});
			prepareSpy.mockImplementation(async (target, mode, command) => {
				if (command !== undefined) return prepare(target, mode, command);
				owner.abort(new Error("Detached while connecting"));
				return { argv: ["ssh"], environment: {}, close: release };
			});
			if (phase === "worker") {
				const env = host.environment(root);
				try {
					expect(await env.exists(".", context)).toMatchObject({ ok: false });
				} finally {
					await env.cleanup();
				}
			} else {
				const forwarded = await host.forward(4040);
				const connection = createConnection(forwarded.port, "127.0.0.1");
				try {
					await once(connection, "close", { signal: AbortSignal.timeout(2000) });
				} finally {
					connection.destroy();
					forwarded.close();
				}
			}
			expect(release).toHaveBeenCalledOnce();
		}
	} finally {
		prepareSpy.mockRestore();
	}
});

for (const arch of ["amd64", "arm64"] as const) {
	it.skipIf(!existsSync(new URL(`../dist/native/tome-worker-windows-${arch}.exe`, import.meta.url)))(
		`prepares the verified Windows ${arch} helper, keeping the passphrase out of the file`,
		async () => {
			const artifact = await nativeWorkerArtifact({ platform: "windows", arch });
			const target = new SshMachine({
				host: "dev",
				connection: {
					...base,
					authentication: { kind: "identity", privateKey: "fixture", passphrase: "test only" },
				},
			});
			vi.stubGlobal(
				"process",
				Object.create(process, {
					platform: { value: "win32" },
					arch: { value: arch === "amd64" ? "x64" : "arm64" },
				}),
			);
			const launch = await target.prepareTerminal("C:/dev").finally(() => vi.unstubAllGlobals());
			const helper = launch.environment.SSH_ASKPASS;
			try {
				if (!helper) throw new Error("Missing Windows prompt");
				expect(helper).toMatch(/askpass\.exe$/);
				expect((await readFile(helper)).equals(artifact.body)).toBe(true);
				expect(JSON.stringify(launch)).not.toContain("test only");
			} finally {
				await launch.close();
			}
			expect(existsSync(helper)).toBe(false);
		},
	);
}

it("prepares a pinned RSA connection with modern signature algorithms and reaps forgotten launch files", async () => {
	const root = await directory();
	vi.stubEnv(posix ? "TMPDIR" : "TEMP", root);
	const key = Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from("ssh-rsa"), Buffer.alloc(32)]);
	const target = new SshMachine({
		host: "build",
		connection: { ...base, hostKey: `ssh-rsa ${key.toString("base64")}` },
	});
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const launch = await target.prepareTerminal("/work");
		expect(launch.argv).toContain("HostKeyAlgorithms=rsa-sha2-512,rsa-sha2-256");
		expect(await readdir(root)).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(45000);
		await vi.waitFor(async () => expect(await readdir(root)).toEqual([]));
		await launch.close();
	} finally {
		vi.useRealTimers();
	}
});

it("reports a local helper startup failure and removes the temporary directory", async () => {
	const root = await directory();
	vi.stubEnv(posix ? "TMPDIR" : "TEMP", root);
	const address = vi.spyOn(Server.prototype, "address").mockReturnValue(null);
	const target = new SshMachine({
		host: "build",
		connection: { ...base, authentication: { kind: "password", password: "test only" } },
	});
	try {
		await expect(target.prepareTerminal("/work")).rejects.toThrow("Could not start the SSH credential helper");
		expect(await readdir(root)).toEqual([]);
	} finally {
		address.mockRestore();
	}
});

it.skipIf(!posix && !existsSync(workerPath))(
	"stops an unfinished login prompt after its idle deadline",
	async () => {
		const target = new SshMachine({
			host: "build",
			connection: { ...base, authentication: { kind: "password", password: "test only" } },
		});
		const launch = await target.prepareTerminal("/work");
		const client = createConnection(Number(launch.environment.TOME_SSH_ASKPASS_PORT), "127.0.0.1");
		try {
			await once(client, "connect");
			client.write("partial");
			await expectPromptClosed(client, 8200);
		} finally {
			client.destroy();
			await launch.close();
		}
	},
	12000,
);

it("closes the waiting preview socket if forwarding cannot be prepared", async () => {
	const preparation = vi.spyOn(ssh, "prepareSsh").mockRejectedValue(new Error("No local temporary folder"));
	const target = new SshMachine({ host: "build", connection: base });
	const forwarded = await target.forward(4000);
	const incoming = createConnection(forwarded.port, "127.0.0.1");
	try {
		await once(incoming, "close", { signal: AbortSignal.timeout(2500) });
		expect(preparation).toHaveBeenCalledOnce();
	} finally {
		incoming.destroy();
		forwarded.close();
		preparation.mockRestore();
	}
});

it("releases callers when a worker has already exited at handoff and reconnects on the next request", async () => {
	let launches = 0;
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "early-disconnect",
		async start() {
			if (++launches === 1) {
				const child = spawn(process.execPath, ["-e", "process.exit(1)"]);
				await once(child, "close");
				return child;
			}
			return spawn(process.execPath, [
				"--conditions=source",
				fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url)),
			]);
		},
	});
	const pending = await Promise.all([env.exists("package.json", context), env.exists("another", context)]);
	for (const result of pending)
		expect(result).toMatchObject({ ok: false, error: { message: "Remote worker disconnected while starting." } });
	expect(launches).toBe(1);
	try {
		expect(getOrThrow(await env.exists("package.json", context))).toBe(true);
		expect(launches).toBe(2);
	} finally {
		await env.cleanup();
	}
}, 15000);

it("keeps a Unicode folder name as one argument for each remote shell", () => {
	const folder = "Zoë's notes/書";
	expect(quotePosix(folder)).toBe("'Zoë'\\''s notes/書'");
	expect(quotePowerShell(folder)).toBe("'Zoë''s notes/書'");
	for (const quote of [quotePosix, quotePowerShell]) {
		expect(() => quote(`${folder}\0archive`)).toThrow("Invalid remote command argument");
	}
});
