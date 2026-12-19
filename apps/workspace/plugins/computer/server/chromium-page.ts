import { isRecord } from "@tome/core/json";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { killProcessGroup, scrubbedChildEnv } from "../../../src/security.js";
import { ChromiumDevTools } from "./chromium-devtools.js";

export function findBrowserBinary(): string | null {
	const candidates = [
		process.env.TOME_BROWSER_PATH,
		...(process.platform === "win32"
			? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
					.filter((path): path is string => !!path)
					.map((path) => join(path, "Google/Chrome/Application/chrome.exe"))
			: []),
		"/usr/bin/chromium",
		"/usr/bin/chromium-browser",
		"/usr/bin/google-chrome",
		"/usr/bin/google-chrome-stable",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
	].filter((p): p is string => Boolean(p));

	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	for (const cmd of ["chromium", "chromium-browser", "google-chrome"]) {
		const found = spawnSync("which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
		if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
	}
	return null;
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
	const child = spawn(binary, args, {
		detached: true,
		env: scrubbedChildEnv(),
		stdio: ["ignore", "ignore", "pipe"],
	});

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
				reject(new Error(`Timed out starting Chromium: ${stderr.slice(-400)}`));
			}, 15_000);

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
			if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 150));
			try {
				const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2_000) });
				if (!res.ok) {
					await res.body?.cancel();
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

		return { child, cdp: await ChromiumDevTools.connect(pageWsUrl) };
	} catch (error) {
		if (child.exitCode === null && child.signalCode === null) await killProcessGroup(child.pid);
		throw error;
	}
}
