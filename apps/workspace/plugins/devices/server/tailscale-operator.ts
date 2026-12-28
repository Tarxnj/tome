import { execFile } from "node:child_process";
import { userInfo } from "node:os";
import { promisify } from "node:util";
import { executable, findOnPath } from "../../../src/executables.js";

const run = promisify(execFile);
const tailscale = "/usr/bin/tailscale";
const pkexec = "/usr/bin/pkexec";
const env = { PATH: "/usr/bin:/bin" };

export async function operatorSetup(signal?: AbortSignal): Promise<"prompt" | "terminal" | undefined> {
	if (process.platform !== "linux") return;
	if (findOnPath(["tailscale"]) !== tailscale) return "terminal";
	try {
		// Offer a change only if no other account already manages this machine.
		const { stdout } = await run(tailscale, ["debug", "prefs"], { env, signal, timeout: 5000 });
		const prefs: unknown = JSON.parse(stdout);
		if (!prefs || typeof prefs !== "object" || !("WantRunning" in prefs) || prefs.WantRunning !== true) return;
		if ("OperatorUser" in prefs && prefs.OperatorUser !== "") return;
	} catch {
		return;
	}
	return (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && executable(pkexec) ? "prompt" : "terminal";
}

export async function requestOperator(signal: AbortSignal): Promise<"approved" | "terminal" | undefined> {
	if (signal.aborted) return;
	const setup = await operatorSetup(signal);
	if (setup !== "prompt" || signal.aborted) return setup === "terminal" ? "terminal" : undefined;
	try {
		await run(pkexec, ["--disable-internal-agent", tailscale, "set", `--operator=${userInfo().username}`], {
			env,
			signal,
			timeout: 60_000,
		});
		return "approved";
	} catch {
		return "terminal";
	}
}
