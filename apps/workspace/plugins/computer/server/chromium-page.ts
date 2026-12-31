import { cancelStream } from "@tome/ai/utils/abort";
import { killProcessGroup } from "../../../src/process-group.js";
import { isRecord } from "@tome/kit/json";
import { spawn } from "node:child_process";
import { executable, findOnPath } from "../../../src/executables.js";
import { join, resolve } from "node:path";
import { scrubbedChildEnv } from "../../../src/security.js";
import { ChromiumDevTools } from "./chromium-devtools.js";

export function findBrowserBinary(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | null {
	if (env.TOME_BROWSER_PATH) {
		const override = resolve(env.TOME_BROWSER_PATH);
		return executable(override) ? override : null;
	}
	const windows = platform === "win32";
	const defaults = windows
		? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].flatMap((root) =>
				root ? [join(root, "Google/Chrome/Application/chrome.exe")] : [],
			)
		: [
				"/usr/bin/chromium",
				"/usr/bin/chromium-browser",
				"/usr/bin/google-chrome",
				"/usr/bin/google-chrome-stable",
				"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
				"/Applications/Chromium.app/Contents/MacOS/Chromium",
			];
	const found = defaults.find(executable);
	if (found) return found;
	const names = windows
		? ["chrome.exe", "chromium.exe"]
		: ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"];
	return findOnPath(names, env, platform);
}

export async function launchChromiumPage(
	binary: string,
	profileDir: string,
	width: number,
	height: number,
	extra: string[] = [],
) {
	const args = [
		...extra,
		"--headless=new",
		"--remote-debugging-port=0",
		// Chromium exits when the host end of the pipe (fds 3 and 4) closes, even after a crash.
		"--remote-debugging-pipe",
		"--remote-debugging-address=127.0.0.1",
		`--window-size=${width},${height}`,
		"--disable-gpu",
		"--disable-dev-shm-usage",
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-background-networking",
		...(process.env.TOME_BROWSER_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
		`--user-data-dir=${profileDir}`,
		"about:blank",
	];
	const env = scrubbedChildEnv();
	// Linux reserves 108 bytes including the terminator for Chromium's local socket.
	if (
		process.platform === "linux" &&
		env.TMPDIR &&
		Buffer.byteLength(`${env.TMPDIR}/org.chromium.Chromium.XXXXXX/SingletonSocket`) >= 108
	) {
		env.TMPDIR = "/tmp";
	}
	const child = spawn(binary, args, {
		detached: true,
		env,
		stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
	});

	// A cold launch can spend most of its time before announcing the port.
	// Tab discovery and the socket handshake share the same deadline.
	const startupMs = 30_000;
	const deadline = performance.now() + startupMs;
	function remainingMs() {
		const remaining = Math.ceil(deadline - performance.now());
		if (remaining <= 0) throw new Error("Timed out starting Chromium.");
		return remaining;
	}
	try {
		const devToolsUrl = await new Promise<string>((resolve, reject) => {
			let stderr = "";
			const cleanupListeners = () => {
				clearTimeout(timer);
				child.stderr?.off("data", onStderr);
				child.off("error", onError);
				child.off("exit", onExit);
			};
			const timer = setTimeout(() => {
				cleanupListeners();
				const detail = stderr.slice(-400).trim();
				reject(new Error(detail ? `Timed out starting Chromium: ${detail}` : "Timed out starting Chromium."));
			}, startupMs);

			const onStderr = (chunk: Buffer) => {
				stderr = (stderr + chunk.toString("utf8")).slice(-8192);
				const match = stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/);
				if (match?.[1]) {
					cleanupListeners();
					child.stderr?.resume();
					resolve(match[1]);
				}
			};
			const onError = (err: Error) => {
				cleanupListeners();
				reject(err);
			};
			const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
				cleanupListeners();
				const reason = stderr.split("\n").find((line) => line.includes("FATAL:")) ?? stderr.trim();
				reject(new Error(`Chromium exited prematurely (${signal ?? code}): ${reason.slice(0, 400)}`));
			};
			child.stderr?.on("data", onStderr);
			child.once("error", onError);
			child.once("exit", onExit);
		});

		const port = new URL(devToolsUrl).port;
		let pageWsUrl: string | undefined;
		let lastError: unknown;
		for (let attempt = 0; attempt < 15; attempt++) {
			if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(150, remainingMs())));
			const signal = AbortSignal.timeout(Math.min(2_000, remainingMs()));
			try {
				const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal });
				if (!res.ok) {
					cancelStream(res.body);
					throw new Error(`Chromium target discovery returned HTTP ${res.status}`);
				}
				const targets: unknown = await res.json();
				if (!Array.isArray(targets)) throw new Error("Invalid Chromium target list.");
				for (const target of targets) {
					if (!isRecord(target) || target.type !== "page") continue;
					const url = target.webSocketDebuggerUrl;
					if (typeof url === "string" && url) {
						pageWsUrl = url;
						break;
					}
				}
				if (pageWsUrl) break;
			} catch (error) {
				lastError = error;
			}
		}
		if (!pageWsUrl) {
			throw new Error("Could not find a Chromium page target.", { cause: lastError });
		}

		return { child, cdp: await ChromiumDevTools.connect(pageWsUrl, remainingMs()) };
	} catch (error) {
		if (child.exitCode === null && child.signalCode === null) await killProcessGroup(child.pid);
		throw error;
	}
}
