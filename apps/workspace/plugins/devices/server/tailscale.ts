import { systemErrorCode } from "../../../src/system-error.js";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpError } from "@tome/spine/http";
import { TailscaleApprovalSchema, trySchema, type TailscaleSettings, type TailscaleAction } from "@tome/shared";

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
			return new SetupError(
				"service",
				"Open Tailscale on this computer. On Linux with systemd, run the command below and try again.",
			);
		if (/access denied/i.test(output) && output.includes("--operator"))
			return new SetupError(
				"operator",
				"This account can’t manage Tailscale Serve. Ask the computer administrator to check operator access.",
			);
	}
	return new Error(fallback);
}

function environment() {
	const { PATH, HOME, XDG_RUNTIME_DIR, SystemRoot, LOCALAPPDATA } = process.env;
	return { PATH, HOME, XDG_RUNTIME_DIR, SystemRoot, LOCALAPPDATA };
}

async function inspect(args: string[]): Promise<unknown> {
	try {
		const { stdout } = await run("tailscale", [...args, "--json"], {
			env: environment(),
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

function occupied(value: unknown, checking: boolean): boolean {
	if (!value || typeof value !== "object") return false;
	if (!checking && "TCP" in value && value.TCP && typeof value.TCP === "object" && "443" in value.TCP) return true;
	if (
		"AllowFunnel" in value &&
		value.AllowFunnel &&
		typeof value.AllowFunnel === "object" &&
		Object.values(value.AllowFunnel).some(Boolean)
	)
		return true;
	return (
		"Foreground" in value &&
		!!value.Foreground &&
		typeof value.Foreground === "object" &&
		Object.values(value.Foreground).some((entry) => occupied(entry, checking))
	);
}

async function privateOrigin(checking: boolean) {
	const state = await inspect(["status"]);
	if (!state || typeof state !== "object" || !("BackendState" in state))
		throw new Error("Could not check Tailscale on this computer.");
	switch (state.BackendState) {
		case "NeedsLogin":
			throw new SetupError(
				"login",
				"Tailscale is installed. Sign in on this computer with the same account you use on your phone, then return here.",
			);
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
	const config = await inspect(["serve", "status"]);
	if (!config || typeof config !== "object" || occupied(config, checking))
		throw new Error("Tailscale port 443 is in use or Funnel is enabled. Existing routes were left unchanged.");
	return `https://${dns.toLowerCase().replace(/\.$/, "")}`;
}

class ServeApproval extends Error {
	constructor(readonly url: string | undefined) {
		super("Allow HTTPS for this computer in Tailscale. Then try again.");
	}
}

// A foreground Serve session belongs to this process. Never reset the user's other routes.
function waitForServe(child: ChildProcess, origin: string, target: string) {
	return new Promise<void>((resolve, reject) => {
		const finish = (error?: Error) => {
			clearTimeout(timer);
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
	#child: ChildProcess | undefined;
	#retry?: NodeJS.Timeout;
	#closed = false;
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

	#schedule(delay: number) {
		clearTimeout(this.#retry);
		if (!this.#closed) this.#retry = setTimeout(() => void this.update({ enabled: true }), delay).unref();
	}

	update(action: TailscaleAction) {
		const next = this.#queue.then(async () => {
			if (this.#closed) return;
			if ("sharing" in action) {
				if (this.settings.status !== "connected")
					throw new HttpError(409, "Connect Tailscale before changing invitations.");
				const { origin } = this.#saved();
				writeFileSync(this.#file, JSON.stringify({ origin, sharing: action.sharing }), { mode: 0o600 });
				this.settings = { status: "connected", sharing: action.sharing };
				return;
			}
			clearTimeout(this.#retry);
			if (!action.enabled) {
				rmSync(this.#file, { force: true });
				await this.#release();
				this.settings = { status: "off" };
				return;
			}
			const active = this.#child;
			if (!active) this.settings = { status: "connecting" };
			try {
				const origin = await privateOrigin(Boolean(active));
				const saved = existsSync(this.#file) ? this.#saved() : undefined;
				if (saved && saved.origin !== origin)
					throw new Error("The Tailscale address changed. Disconnect before connecting a different address.");
				if (active) return;
				const port = await this.open(origin);
				const target = `http://127.0.0.1:${port}`;
				const child = spawn("tailscale", ["serve", "--https=443", target], {
					env: environment(),
					stdio: ["ignore", "pipe", "pipe"],
				});
				this.#child = child;
				await waitForServe(child, origin, target);
				if (child.exitCode !== null || child.signalCode !== null) throw new Error("Tailscale Serve stopped.");
				if (!saved)
					writeFileSync(this.#file, JSON.stringify({ origin, sharing: false }), { flag: "wx", mode: 0o600 });
				this.settings = { status: "connected", sharing: saved?.sharing ?? false };
				child.once("close", () => {
					if (this.#child !== child) return;
					this.settings = {
						status: "unavailable",
						saved: true,
						message: "Tailscale Serve stopped. Retrying shortly.",
					};
					this.#queue = this.#queue.then(async () => {
						if (this.#child === child) {
							await this.#release();
							this.#schedule(5000);
						}
					});
				});
			} catch (error) {
				await this.#release();
				const saved = existsSync(this.#file);
				this.settings = {
					status: "unavailable",
					...(saved ? { saved: true } : {}),
					...(error instanceof SetupError ? { setup: error.setup } : {}),
					...(error instanceof ServeApproval && error.url ? { approvalUrl: error.url } : {}),
					message: error instanceof Error ? error.message : "Could not connect to Tailscale.",
				};
				if (saved) this.#schedule(30000);
			}
		});
		this.#queue = next.catch(() => undefined);
		return next;
	}

	#saved() {
		const value: unknown = JSON.parse(readFileSync(this.#file, "utf8"));
		if (!value || typeof value !== "object" || !("origin" in value) || typeof value.origin !== "string")
			throw new Error("Disconnect and set up Tailscale again.");
		return { origin: value.origin, sharing: "sharing" in value && value.sharing === true };
	}

	async #release() {
		const child = this.#child;
		this.#child = undefined;
		if (child?.pid && child.exitCode === null && child.signalCode === null) {
			const done = new Promise<void>((resolve) => child.once("close", () => resolve()));
			child.kill("SIGINT");
			const timeout = setTimeout(() => child.kill("SIGKILL"), 2000).unref();
			await done;
			clearTimeout(timeout);
		}
		await this.stop();
	}

	async close() {
		this.#closed = true;
		clearTimeout(this.#retry);
		await this.#queue;
		await this.#release();
	}
}
