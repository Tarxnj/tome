import { spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

function progress(verbose: boolean) {
	const out = process.stderr;
	const animate = !verbose && out.isTTY && process.env.TERM !== "dumb" && !process.env.NO_COLOR;
	const start = performance.now();
	let stage = "";
	let frame = 0;
	const draw = () => {
		const elapsed = Math.floor((performance.now() - start) / 1000);
		const width = out.columns || 80;
		const label = stage.slice(0, Math.max(1, width - 16));
		out.write(`\r\x1b[2K  \x1b[38;5;115m${"◐◓◑◒".charAt(frame++ % 4)}\x1b[0m  ${label}   \x1b[2m${elapsed}s\x1b[0m`);
	};
	const clock = animate ? setInterval(draw, 150) : undefined;
	return {
		show(label: string) {
			stage = label;
			if (animate) draw();
			else out.write(`  ·  ${stage}\n`);
		},
		stop() {
			clearInterval(clock);
			if (animate) out.write("\r\x1b[2K");
		},
	};
}

// The native window loads the host over loopback, so it can build alongside the web assets.
export async function buildWorkspace({
	release,
	entry,
	desktop,
}: {
	release: string;
	entry: string;
	desktop: boolean;
}) {
	const verbose = process.env.TOME_INSTALL_VERBOSE === "1";
	const scratch = mkdtempSync(join(tmpdir(), "tome-build-"));
	const log = join(scratch, "build.log");
	const fd = verbose ? undefined : openSync(log, "wx", 0o600);
	const status = progress(verbose);
	const active = new Set<number>();
	let failure: string | undefined;
	function cancel(reason: string) {
		failure ??= reason;
		for (const pid of active) {
			try {
				process.kill(-pid, "SIGTERM");
			} catch (error) {
				if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
			}
		}
	}
	const interrupt = () => cancel("Installation interrupted");
	process.on("SIGHUP", interrupt);
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	async function run(stage: string, command: string, args: string[]) {
		if (failure) return;
		status.show(stage);
		await new Promise<void>((done) => {
			let child: ReturnType<typeof spawn>;
			try {
				child = spawn(command, args, {
					cwd: release,
					detached: true,
					stdio: ["ignore", fd ?? "inherit", fd ?? "inherit"],
				});
			} catch (error) {
				cancel(`${stage} failed (${error instanceof Error ? error.message : String(error)})`);
				done();
				return;
			}
			if (child.pid) active.add(child.pid);
			child.once("error", (error) => cancel(`${stage} failed (${error.message})`));
			child.once("close", (code, signal) => {
				if (child.pid) active.delete(child.pid);
				if (code !== 0) cancel(`${stage} failed (${signal ?? `exit ${code}`})`);
				done();
			});
		});
	}
	async function host() {
		const flags = ["--prefer-offline", "--ignore-scripts", "--no-fund", "--no-audit"];
		await run("Installing dependencies", "npm", ["ci", "--include=dev", ...flags]);
		await run("Building workspace", "npm", ["run", "build"]);
		await run("Preparing runtime", "npm", ["prune", "--omit=dev", ...flags]);
		await run("Checking startup", process.execPath, [entry, "--help"]);
		if (!failure && active.size) status.show("Finishing desktop");
	}
	const cache = process.env.CARGO_TARGET_DIR;
	const target = cache ? resolve(cache) : join(release, ".launcher-target");
	try {
		const tasks = [host()];
		if (desktop) {
			tasks.push(
				run("Building desktop", "cargo", [
					"build",
					"--profile",
					"launcher",
					"--locked",
					"--manifest-path",
					"apps/workspace/desktop/src-tauri/Cargo.toml",
					"--target-dir",
					target,
				]),
			);
		}
		await Promise.all(tasks);
		if (failure) throw new Error(failure + (verbose ? "" : `\nBuild log: ${log}`));
		if (desktop) copyFileSync(join(target, "launcher/tome-desktop"), join(release, "desktop-bin"));
	} finally {
		process.off("SIGHUP", interrupt);
		process.off("SIGINT", interrupt);
		process.off("SIGTERM", interrupt);
		status.stop();
		if (fd !== undefined) closeSync(fd);
		if (!failure || verbose) rmSync(scratch, { recursive: true, force: true });
		if (desktop && !cache) rmSync(target, { recursive: true, force: true });
	}
}
