import { systemErrorCode } from "../../../src/system-error.js";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { isRecord } from "@tome/spine/json";
import { HttpError } from "@tome/spine/http";
import { TailscaleApprovalSchema, trySchema, type TailscaleSettings, type TailscaleAction } from "@tome/shared";
import { operatorSetup, requestOperator } from "./tailscale-operator.js";

const run = promisify(execFile);

type Setup = NonNullable<Extract<TailscaleSettings, { status: "unavailable" }>["setup"]>;

class SetupError extends Error {
	constructor(
		readonly setup: Setup,
		message: string,
	) {
		super(message);
	}
}

// Match the CLI's diagnosis without exposing command output, local paths or sign-in links.
function cliFailure(output: unknown, fallback: string) {
	if (typeof output === "string") {
		if (/failed to connect to local tailscaled/i.test(output))
			return new SetupError("service", "Start Tailscale on this computer, then try again.");
		if (/access denied/i.test(output) && output.includes("--operator"))
			return new SetupError(
				"operator",
				"Ask an administrator to allow this account to manage Tailscale on this computer.",
			);
	}
	return new Error(fallback);
}

async function setupDetails(setup: Setup, signal: AbortSignal) {
	const linuxSetup =
		setup === "operator"
			? await operatorSetup(signal)
			: process.platform === "linux" && ["login", "stopped", "service"].includes(setup)
				? "terminal"
				: undefined;
	return { setup, ...(linuxSetup && { linuxSetup }) };
}

function environment() {
	const { PATH, HOME, XDG_RUNTIME_DIR, SystemRoot, LOCALAPPDATA } = process.env;
	return { PATH, HOME, XDG_RUNTIME_DIR, SystemRoot, LOCALAPPDATA };
}

async function inspect(args: string[], signal: AbortSignal): Promise<unknown> {
	try {
		const { stdout } = await run("tailscale", [...args, "--json"], {
			env: environment(),
			signal,
			timeout: 5000,
			maxBuffer: 4 * 1024 * 1024,
		});
		return JSON.parse(stdout);
	} catch (error) {
		if (systemErrorCode(error) === "ENOENT")
			throw new SetupError("install", "Install Tailscale with its command line tools and sign in on both devices.");
		throw cliFailure(
			error instanceof Error && "stderr" in error ? error.stderr : undefined,
			"Start Tailscale and check that this account can use Tailscale Serve.",
		);
	}
}

function checkServe(config: unknown, hostname: string, target?: string) {
	// The CLI can report a foreground service separately from persistent routes.
	const pending = [config];
	let matches: boolean | undefined;
	for (const service of pending) {
		if (!isRecord(service)) throw new Error("Could not check Tailscale on this computer.");
		if (isRecord(service.Foreground)) pending.push(...Object.values(service.Foreground));
		const publicRoute = isRecord(service.AllowFunnel) && Object.values(service.AllowFunnel).some(Boolean);
		const listener = isRecord(service.TCP) ? service.TCP["443"] : undefined;
		if (publicRoute || (listener !== undefined && (!target || matches !== undefined)))
			throw new Error("Tailscale port 443 is in use or Funnel is enabled. Existing routes were left unchanged.");
		if (listener === undefined) continue;
		const site = isRecord(service.Web) && service.Web[`${hostname}:443`];
		const root = isRecord(site) && isRecord(site.Handlers) && site.Handlers["/"];
		matches = isRecord(listener) && listener.HTTPS === true && isRecord(root) && root.Proxy === target;
	}
	if (target && !matches) throw new Error("The private route to tome is missing or has changed. Try reconnecting.");
}

async function privateHostname(signal: AbortSignal) {
	const state = await inspect(["status"], signal);
	if (!state || typeof state !== "object" || !("BackendState" in state))
		throw new Error("Could not check Tailscale on this computer.");
	switch (state.BackendState) {
		case "NeedsLogin":
			throw new SetupError("login", "Sign in to the same Tailscale network on this computer and your phone.");
		case "Stopped":
			throw new SetupError("stopped", "Turn on Tailscale on this computer and your phone.");
		case "NeedsMachineAuth":
			throw new SetupError("device", "Ask your network administrator to approve this computer in Tailscale.");
		case "Starting":
			throw new SetupError("starting", "Wait for Tailscale to finish connecting, then try again.");
		case "Running":
			break;
		default:
			throw new Error("Check the Tailscale connection on this computer.");
	}
	const self = "Self" in state && state.Self;
	const dns = self && typeof self === "object" && "DNSName" in self && self.DNSName;
	if (typeof dns !== "string" || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net\.?$/i.test(dns))
		throw new Error("Enable MagicDNS in Tailscale and try again.");
	return dns.toLowerCase().replace(/\.$/, "");
}

class ServeApproval extends Error {
	constructor(readonly url: string | undefined) {
		super("Allow HTTPS for this computer in Tailscale. Then try again.");
	}
}

// A foreground Serve session belongs to this process. Never reset the user's other routes.
function waitForServe(child: ChildProcess, origin: string, target: string, signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const finish = (error?: Error) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", cancel);
			child.off("close", failed);
			child.stdout?.off("data", read);
			child.stderr?.off("data", read);
			if (error) reject(error);
			else resolve();
		};
		const timer = setTimeout(
			() => finish(new Error("Check that HTTPS and Serve are enabled in the Tailscale admin console.")),
			10000,
		);
		let output = "";
		const failed = () =>
			finish(cliFailure(output, "Tailscale Serve stopped. Check HTTPS and Serve permissions on this computer."));
		const cancel = () => finish(new Error("Host shutting down"));
		signal.addEventListener("abort", cancel, { once: true });
		child.once("error", failed);
		child.once("close", failed);
		function read(text: string) {
			output = (output + text).slice(-8192);
			const link = output.match(/https:\/\/login\.tailscale\.com\/f\/serve\S*(?=\s)/)?.[0];
			if (link) return finish(new ServeApproval(trySchema(TailscaleApprovalSchema, link).data));
			const lines = output.split(/\r?\n/);
			lines.pop();
			if (
				lines.includes("Available within your tailnet:") &&
				(lines.includes(origin) || lines.includes(`${origin}/`)) &&
				(lines.includes(`|-- proxy ${target}`) || lines.includes(`|-- / proxy ${target}`))
			)
				finish();
		}
		child.stdout?.setEncoding("utf8").on("data", read);
		child.stderr?.setEncoding("utf8").on("data", read);
	});
}

export class TailscalePhone {
	settings: TailscaleSettings = { status: "off" };
	readonly #file: string;
	#serve: { child: ChildProcess; target: string } | undefined;
	#retry: NodeJS.Timeout | undefined;
	readonly #shutdown = new AbortController();
	#queue = Promise.resolve();

	constructor(
		directory: string,
		private readonly open: (origin: string) => Promise<number>,
		private readonly stop: () => Promise<void>,
	) {
		this.#file = join(directory, "tailscale.json");
	}

	restore() {
		if (!existsSync(this.#file)) return;
		this.settings = { status: "connecting" };
		this.#schedule(0);
	}

	#enqueue(action: (signal: AbortSignal) => Promise<void>) {
		const { signal } = this.#shutdown;
		const next = this.#queue.then(async () => {
			if (!signal.aborted) await action(signal);
		});
		this.#queue = next.catch(() => undefined);
		return next;
	}

	#cancelRetry() {
		clearTimeout(this.#retry);
		this.#retry = undefined;
	}

	#schedule(delay: number) {
		this.#cancelRetry();
		if (this.#shutdown.signal.aborted) return;
		const retry = setTimeout(() => {
			void this.#enqueue(async (signal) => {
				// A disconnect may already be queued behind a Linux approval prompt.
				if (this.#retry === retry && !this.#serve && existsSync(this.#file)) await this.#connect(signal);
			});
		}, delay).unref();
		this.#retry = retry;
	}

	update(action: TailscaleAction) {
		return this.#enqueue(async (signal) => {
			if ("sharing" in action) {
				if (this.settings.status !== "connected")
					throw new HttpError(409, "Connect Tailscale before changing invitations.");
				const { origin } = this.#saved();
				this.#save(origin, action.sharing, "w");
				this.settings = { status: "connected", sharing: action.sharing };
				return;
			}
			if ("requestOperator" in action) {
				const state = this.settings;
				if (state.status !== "unavailable" || state.setup !== "operator" || state.linuxSetup !== "prompt")
					throw new HttpError(409, "Connect Tailscale before requesting operator access.");
				const result = await requestOperator(signal);
				if (signal.aborted) return;
				if (result !== "approved") {
					const { linuxSetup: _previous, ...issue } = state;
					this.settings = result ? { ...issue, linuxSetup: result } : issue;
					return;
				}
			}
			this.#cancelRetry();
			if ("enabled" in action && !action.enabled) {
				try {
					rmSync(this.#file, { force: true });
				} catch {
					await this.#release();
					this.#cancelRetry();
					this.settings = {
						status: "unavailable",
						setup: "disconnect",
						saved: true,
						message:
							"Phone access stopped, but tome could reconnect after a restart. Check the host data folder and disconnect again.",
					};
					return;
				}
				if (await this.#release()) this.settings = { status: "off" };
				return;
			}
			await this.#connect(signal);
		});
	}

	async #connect(signal: AbortSignal) {
		const active = this.#serve;
		if (!active) this.settings = { status: "connecting" };
		try {
			const hostname = await privateHostname(signal);
			const origin = `https://${hostname}`;
			if (signal.aborted) return;
			const saved = existsSync(this.#file) ? this.#saved() : undefined;
			if (saved && saved.origin !== origin)
				throw new Error("The Tailscale address changed. Disconnect before connecting a different address.");
			checkServe(await inspect(["serve", "status"], signal), hostname, active?.target);
			if (signal.aborted || active) return;
			const port = await this.open(origin);
			if (signal.aborted) return;
			const target = `http://127.0.0.1:${port}`;
			const child = spawn("tailscale", ["serve", "--https=443", target], {
				env: environment(),
				stdio: ["ignore", "pipe", "pipe"],
			});
			this.#serve = { child, target };
			await waitForServe(child, origin, target, signal);
			if (signal.aborted) return;
			if (child.exitCode !== null || child.signalCode !== null) throw new Error("Tailscale Serve stopped.");
			if (!saved) this.#save(origin, false, "wx");
			this.settings = { status: "connected", sharing: saved?.sharing ?? false };
			child.once("close", () => {
				if (this.#serve?.child !== child) return;
				this.settings = {
					status: "unavailable",
					saved: true,
					message: "Tailscale Serve stopped. Retrying shortly.",
				};
				void this.#enqueue(async () => {
					if (this.#serve?.child === child && (await this.#release())) this.#schedule(5000);
				});
			});
		} catch (error) {
			if (signal.aborted || !(await this.#release())) return;
			const saved = existsSync(this.#file);
			this.settings = {
				status: "unavailable",
				...(saved ? { saved: true } : {}),
				...(error instanceof SetupError ? await setupDetails(error.setup, signal) : {}),
				...(error instanceof ServeApproval && error.url ? { approvalUrl: error.url } : {}),
				message: error instanceof Error ? error.message : "Could not connect to Tailscale.",
			};
			if (saved) this.#schedule(30000);
		}
	}

	#save(origin: string, sharing: boolean, flag: "w" | "wx") {
		try {
			writeFileSync(this.#file, JSON.stringify({ origin, sharing }), { flag, mode: 0o600 });
		} catch {
			throw new HttpError(503, "Could not save Tailscale settings. Check the host data folder and try again.");
		}
	}

	#saved() {
		let value: unknown;
		try {
			value = JSON.parse(readFileSync(this.#file, "utf8"));
		} catch {
			value = undefined;
		}
		if (!value || typeof value !== "object" || !("origin" in value) || typeof value.origin !== "string")
			throw new Error("Disconnect and set up Tailscale again.");
		return { origin: value.origin, sharing: "sharing" in value && value.sharing === true };
	}

	async #release() {
		const child = this.#serve?.child;
		this.#serve = undefined;
		if (child?.pid && child.exitCode === null && child.signalCode === null) {
			const done = new Promise<void>((resolve) => child.once("close", () => resolve()));
			child.kill("SIGINT");
			const timeout = setTimeout(() => child.kill("SIGKILL"), 2000).unref();
			await done;
			clearTimeout(timeout);
		}
		try {
			await this.stop();
			return true;
		} catch (error) {
			if (this.#shutdown.signal.aborted) throw error;
			const saved = existsSync(this.#file);
			this.settings = {
				status: "unavailable",
				...(saved && { saved: true }),
				message: "Could not finish closing the phone listener. Check the host data folder and try again.",
			};
			if (saved) this.#schedule(30000);
			return false;
		}
	}

	async close() {
		this.#shutdown.abort();
		this.#cancelRetry();
		await this.#queue;
		await this.#release();
	}
}
