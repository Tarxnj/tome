import { killProcessGroup } from "../../../src/process-group.ts";
import { spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { npmInvocation } from "./node-toolchain.ts";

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

type Stage = [label: string, command: string, args: string[], env?: NodeJS.ProcessEnv];

export class BuildFailure extends Error {
	readonly log: string | undefined;
	constructor(reason: string, log?: string) {
		super(reason + (log ? `\nBuild log: ${log}` : ""));
		this.log = log;
	}
}

async function runStages(release: string, stages: Stage[], desktop?: Stage, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const verbose = process.env.TOME_INSTALL_VERBOSE === "1";
	const scratch = mkdtempSync(join(tmpdir(), "tome-build-"));
	const log = join(scratch, "build.log");
	const fd = verbose ? undefined : openSync(log, "wx", 0o600);
	const status = progress(verbose);
	const active = new Set<number>();
	let failure: string | undefined;
	let stopping: Promise<unknown> | undefined;
	function cancel(reason: string) {
		if (failure) return;
		failure = reason;
		stopping = Promise.all(Array.from(active, killProcessGroup));
	}
	const interrupt = () => cancel("Installation interrupted");
	signal?.addEventListener("abort", interrupt, { once: true });
	process.on("SIGHUP", interrupt);
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	async function run([stage, command, args, env]: Stage) {
		if (failure) return;
		status.show(stage);
		await new Promise<void>((done) => {
			let child: ReturnType<typeof spawn>;
			try {
				child = spawn(command, args, {
					cwd: release,
					env,
					detached: true,
					windowsHide: true,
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
				if (code !== 0) cancel(`${stage} failed (${signal ?? `exit ${code}`})`);
				if (child.pid) active.delete(child.pid);
				done();
			});
		});
	}
	async function host() {
		for (const stage of stages) await run(stage);
		if (!failure && active.size) status.show("Finishing desktop");
	}
	try {
		await Promise.all([host(), desktop && run(desktop)]);
		await stopping;
		if (failure) throw new BuildFailure(failure, verbose ? undefined : log);
	} finally {
		signal?.removeEventListener("abort", interrupt);
		process.off("SIGHUP", interrupt);
		process.off("SIGINT", interrupt);
		process.off("SIGTERM", interrupt);
		status.stop();
		if (fd !== undefined) closeSync(fd);
		if (!failure || verbose || signal?.aborted) rmSync(scratch, { recursive: true, force: true });
	}
}

export function cloneWorkspace(release: string, source: string, update?: { signal?: AbortSignal }) {
	return runStages(
		release,
		[
			[
				"Preparing source",
				"git",
				[
					"clone",
					"--quiet",
					"--depth",
					"1",
					"--no-local",
					...(update ? ["--branch", "main"] : []),
					"--",
					source,
					".",
				],
				{ ...process.env, GIT_TERMINAL_PROMPT: "0" },
			],
		],
		undefined,
		update?.signal,
	);
}

// The native window loads the host over loopback, so it can build alongside the web assets.
export async function buildWorkspace({
	release,
	entry,
	desktop,
	signal,
}: {
	release: string;
	entry: string;
	desktop: boolean;
	signal?: AbortSignal;
}) {
	const flags = ["--prefer-offline", "--ignore-scripts", "--no-fund", "--no-audit"];
	const cache = process.env.CARGO_TARGET_DIR;
	const target = cache ? resolve(cache) : join(release, ".launcher-target");
	const native: Stage = [
		"Building desktop",
		"cargo",
		[
			"build",
			"--profile",
			"launcher",
			"--locked",
			"--manifest-path",
			"apps/workspace/desktop/src-tauri/Cargo.toml",
			"--target-dir",
			target,
		],
		{ ...process.env, TOME_UPDATE_FEED: undefined, TOME_UPDATE_PUBKEY: undefined },
	];
	try {
		await runStages(
			release,
			[
				["Installing dependencies", ...npmInvocation(["ci", "--include=dev", ...flags])],
				["Building workspace", ...npmInvocation(["run", "build"])],
				["Preparing runtime", ...npmInvocation(["prune", "--omit=dev", "--no-save", ...flags])],
				["Checking startup", process.execPath, [entry, "--help"]],
			],
			desktop ? native : undefined,
			signal,
		);
		if (desktop) {
			const extension = process.platform === "win32" ? ".exe" : "";
			copyFileSync(join(target, `launcher/tome-desktop${extension}`), join(release, `desktop-bin${extension}`));
		}
	} finally {
		if (desktop && !cache) rmSync(target, { recursive: true, force: true });
	}
}
