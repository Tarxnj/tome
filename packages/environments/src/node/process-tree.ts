import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { toError } from "../execution-env.ts";

/** Stop a Windows process tree or a detached Unix command group. */
export function terminate(child: ChildProcess): void {
	if (child.pid === undefined) return;
	if (process.platform === "win32") {
		let attempted = false;
		const fallback = () => {
			if (attempted || child.exitCode !== null || child.signalCode !== null || child.killed) return;
			attempted = true;
			try {
				child.kill("SIGKILL");
			} catch (error) {
				// The process handle can close before Node delivers the exit event.
				if (error instanceof Error && "code" in error && (error.code === "EBADF" || error.code === "ESRCH")) return;
				process.emitWarning(`Failed to stop child process ${child.pid}: ${toError(error).message}`);
			}
		};
		try {
			const killer = spawn(
				join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
				["/F", "/T", "/PID", String(child.pid)],
				{ stdio: "ignore", detached: true, windowsHide: true },
			);
			killer.once("error", fallback);
			killer.once("exit", (code) => {
				if (code !== 0) fallback();
			});
		} catch {
			fallback();
		}
	} else {
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	}
}
