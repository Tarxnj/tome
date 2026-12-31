import { closeOnSocketFailure } from "./socket-lifetime.ts";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { win32 } from "node:path";
import { connectBackup, connectEnvironment, startWorker } from "./ssh-environment.ts";
import { aliasArgs, checkSshTarget, launchSsh, prepareSsh, releaseSsh, runSsh, stopSsh } from "./ssh-access.ts";
import { provisionNativeWorker, quotePosix, quotePowerShell, removeNativeWorker } from "./native-worker.ts";

import type { SshMachineOptions } from "./ssh-options.ts";

type TerminalOptions = { tmuxSession: string; attachOnly?: string };
const interactive = ["-tt", "-e", "none"];

function checkFolder(cwd: string) {
	if ((!cwd.startsWith("/") && !/^[a-z]:[\\/]/i.test(cwd)) || cwd.includes("\0"))
		throw new Error("Expected an absolute remote folder.");
}
function interactiveCommand(cwd: string, options?: TerminalOptions) {
	checkFolder(cwd);
	const name = options?.tmuxSession;
	if (options && (!name || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(name)))
		throw new Error("Invalid terminal session.");
	if (!cwd.startsWith("/")) {
		if (options) throw new Error("tmux is unavailable in a Windows workspace.");
		const path = quotePowerShell(win32.normalize(cwd));
		const script = `try { Set-Location -LiteralPath ${path} -ErrorAction Stop } catch { Write-Error -ErrorRecord $_; exit 1 }`;
		return `powershell.exe -NoLogo -NoProfile -NoExit -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
	}
	if (options?.attachOnly !== undefined) {
		if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(options.attachOnly)) throw new Error("Invalid terminal session.");
		return `cd ${quotePosix(cwd)} && exec tmux -L tome-${name} -f /dev/null attach-session -t =${options.attachOnly}`;
	}
	const shell = name ? `tmux -L tome-${name} new-session -A -c "$PWD" -s ${name}` : '"$SHELL" -i';
	return `cd ${quotePosix(cwd)} && exec ${shell}`;
}

/** Open a configured alias or a pinned SSH connection. No prompt runs on the host process. */
export class SshMachine {
	readonly #options: SshMachineOptions;
	constructor(options: SshMachineOptions) {
		checkSshTarget(options);
		const { signal, ...saved } = options;
		this.#options = structuredClone(saved);
		if (signal) this.#options.signal = signal;
	}
	/** The owner may revoke a machine, including open terminal sessions. */
	get signal() {
		return this.#options.signal;
	}
	#signal(signal?: AbortSignal) {
		const lifetime = this.#options.signal;
		return lifetime && signal ? AbortSignal.any([lifetime, signal]) : (lifetime ?? signal);
	}
	#run = (command: string, options?: { input?: Uint8Array; signal?: AbortSignal | undefined }) =>
		runSsh(this.#options, command, { ...options, signal: this.#signal(options?.signal) });

	async #start(cwd: string, opening: AbortSignal, installed: (command?: string) => void) {
		const mode = this.#options.worker ?? "auto";
		const signal = this.#signal(opening);
		signal?.throwIfAborted();
		let node = false;
		if (mode !== "native" && cwd.startsWith("/")) {
			const probe = await this.#run(
				"if command -v node >/dev/null 2>&1; then node -p process.versions.node || :; fi",
				{
					signal,
				},
			);
			const version = /^(\d+)\.(\d+)\.(\d+)$/.exec(probe.stdout.trim());
			if (version) {
				const major = Number(version[1]),
					minor = Number(version[2]),
					patch = Number(version[3]);
				node =
					(major > 22 || (major === 22 && minor >= 19)) &&
					(major !== 26 || minor > 15 || (minor === 15 && patch >= 1));
			}
		}
		if (!node && mode === "node")
			throw new Error("The remote Node.js runtime is unavailable or unsupported. Choose the automatic worker.");
		const body = node ? await readFile(new URL("../../dist/node/ssh-worker.cjs", import.meta.url)) : undefined;
		const native = node ? undefined : await provisionNativeWorker(this.#run, cwd, this.#options.native, signal);
		signal?.throwIfAborted();
		const launch = await prepareSsh(this.#options, ["-T"]);
		if (signal?.aborted) {
			releaseSsh(launch);
			signal.throwIfAborted();
		}
		const child = body
			? startWorker(body, (loader) => launchSsh(launch, `node -e ${quotePosix(loader)}`))
			: launchSsh(launch, native?.command);
		installed(native?.command);
		this.#track(child);
		return child;
	}
	#track(child: ReturnType<typeof launchSsh>) {
		const lifetime = this.#options.signal;
		if (lifetime) {
			const stop = () => stopSsh(child);
			lifetime.addEventListener("abort", stop, { once: true });
			child.once("close", () => lifetime.removeEventListener("abort", stop));
		}
	}
	#session(cwd: string) {
		checkFolder(cwd);
		let installed: string | undefined;
		return {
			id: `ssh:${this.#options.host}`,
			cwd,
			lifetime: this.signal,
			start: (signal: AbortSignal) =>
				this.#start(cwd, signal, (command) => {
					installed = command;
				}),
			attach: async () => {
				this.signal?.throwIfAborted();
				if (!installed) throw new Error("No native terminal worker is available.");
				const launch = await prepareSsh(this.#options, ["-T"], `${installed} --terminal-attach`);
				if (this.signal?.aborted) {
					releaseSsh(launch);
					this.signal.throwIfAborted();
				}
				const child = launchSsh(launch);
				this.#track(child);
				return child;
			},
		};
	}
	/** Start on first use. The default selects a native worker for Windows and Unix hosts without a supported Node runtime. */
	environment(cwd: string) {
		return connectEnvironment(this.#session(cwd));
	}
	/** Create an immutable store in an existing private folder on this machine. */
	backupStore(directory: string) {
		return connectBackup(this.#session(directory));
	}
	/** Remove only the current, verified build. This does not delete workspaces or backups. */
	removeWorker(signal?: AbortSignal) {
		return removeNativeWorker(this.#run, this.#options.native ?? {}, signal);
	}
	/** Argument vector for an alias configured by the owner in OpenSSH. */
	terminal(cwd: string, options?: TerminalOptions) {
		this.#options.signal?.throwIfAborted();
		return ["ssh", ...interactive, ...aliasArgs(this.#options), interactiveCommand(cwd, options)];
	}
	/** Apply the returned environment to this terminal only, then call close when it exits. */
	async prepareTerminal(cwd: string, options?: TerminalOptions) {
		this.#options.signal?.throwIfAborted();
		const launch = await prepareSsh(this.#options, interactive, interactiveCommand(cwd, options));
		if (this.#options.signal?.aborted) {
			releaseSsh(launch);
			this.#options.signal.throwIfAborted();
		}
		return { ...launch, signal: this.#options.signal };
	}
	/** Run an explicitly authorized command under the remote account. */
	exec(command: string, signal?: AbortSignal) {
		return this.#run(command, { signal });
	}

	async #tunnel(port: number, socket: Socket) {
		const request = await prepareSsh(this.#options, ["-W", `127.0.0.1:${port}`]);
		if (socket.destroyed || this.#options.signal?.aborted) {
			releaseSsh(request);
			socket.destroy();
			return;
		}
		const tunnel = launchSsh(request);
		const disconnect = () => socket.destroy();
		tunnel.once("error", disconnect);
		tunnel.once("close", disconnect);
		tunnel.stdin.on("error", disconnect);
		tunnel.stdout.on("error", disconnect);
		tunnel.stderr.resume();
		socket.once("close", () => stopSsh(tunnel));
		socket.pipe(tunnel.stdin);
		tunnel.stdout.pipe(socket);
	}
	/** Allocate a loopback port for a service on the target's loopback interface. */
	async forward(port: number) {
		if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid destination port.");
		const lifetime = this.#options.signal;
		lifetime?.throwIfAborted();
		const sockets = new Set<Socket>();
		const listener = createServer((socket) => {
			sockets.add(socket);
			socket.once("close", () => sockets.delete(socket));
			closeOnSocketFailure(socket);
			void this.#tunnel(port, socket).catch(() => socket.destroy());
		});
		listener.listen(0, "127.0.0.1");
		await once(listener, "listening");
		const close = () => {
			lifetime?.removeEventListener("abort", close);
			for (const socket of sockets) socket.destroy();
			if (listener.listening) listener.close();
		};
		const address = listener.address();
		if (lifetime?.aborted || !address || typeof address === "string") {
			close();
			throw new Error("No local TCP address.");
		}
		lifetime?.addEventListener("abort", close, { once: true });
		return { port: address.port, close };
	}
}
