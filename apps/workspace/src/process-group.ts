import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { systemErrorCode } from "./system-error.ts";

/** Stop a process group started for a workspace command. */
export function killProcessGroup(pid: number | undefined): void | Promise<void> {
	if (!pid || !Number.isSafeInteger(pid) || pid <= 1) return;
	if (process.platform === "win32") {
		// The launcher can own several shells. Wait until their children release the workspace.
		const command = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
		return new Promise<void>((done) => {
			execFile(command, ["/F", "/T", "/PID", String(pid)], { windowsHide: true, timeout: 5000 }, (error) => {
				if (error && error.code !== 128) process.emitWarning("Could not stop a workspace process tree.");
				done();
			});
		});
	}
	// Never retry against a standalone PID after a detached group exits.
	if (sendToGroup(pid, "SIGTERM")) return drainGroup(pid);
}

// The leader may exit before its children. Keep the deadline alive until the group is gone.
async function drainGroup(pid: number) {
	const deadline = performance.now() + 1200;
	do {
		await delay(40);
		if (!sendToGroup(pid, 0)) return;
	} while (performance.now() < deadline);
	sendToGroup(pid, "SIGKILL");
}

function sendToGroup(pid: number, signal: NodeJS.Signals | 0) {
	try {
		return process.kill(-pid, signal);
	} catch (error) {
		if (systemErrorCode(error) !== "ESRCH") process.emitWarning("Could not stop a workspace process.");
		return false;
	}
}
