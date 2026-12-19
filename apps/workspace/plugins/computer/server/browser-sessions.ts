import { isRecord } from "@tome/core/json";
import { launchChromiumPage, findBrowserBinary } from "./chromium-page.js";
import { isolatedCommand } from "../../../src/workers/workspace-isolation.js";
import type { ChromiumDevTools } from "./chromium-devtools.js";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { Check } from "typebox/value";
import {
	BrowserInputSchema,
	TerminalInputSchema,
	type ComputerActivityEntry,
	type ComputerControlState,
} from "@tome/shared";
import { WebSocket } from "ws";
import { assertPublicHttpUrl, killProcessGroup, scrubbedChildEnv } from "../../../src/security.js";

const PTY_SCROLLBACK_MAX = 128 * 1024;
const ACTIVITY_MAX = 120;
const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

const PYTHON_PTY_BRIDGE = `
import fcntl, os, pty, select, signal, struct, sys, termios, time

shell = os.environ.get("SHELL") or "/bin/bash"
if not os.path.exists(shell):
    shell = "/bin/sh"

master, slave = pty.openpty()
cols = int(os.environ.get("TOME_PTY_COLS", "100"))
rows = int(os.environ.get("TOME_PTY_ROWS", "28"))
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

pid = os.fork()
if pid == 0:
    os.close(master)
    os.setsid()
    try:
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    except Exception:
        pass
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    if slave > 2:
        os.close(slave)
    if len(sys.argv)>1:
        os.execvp(sys.argv[1],sys.argv[1:])
    os.execvp(shell, [shell, "-i"])
    os._exit(1)

os.close(slave)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
buf = bytearray()
stop = False

def _handle_stop(_signum, _frame):
    global stop
    stop = True

signal.signal(signal.SIGTERM, _handle_stop)
signal.signal(signal.SIGHUP, _handle_stop)
signal.signal(signal.SIGINT, _handle_stop)

def cleanup():
    try:
        os.killpg(pid, signal.SIGTERM)
    except Exception:
        pass
    deadline = time.monotonic() + 0.35
    while time.monotonic() < deadline:
        try:
            ended, _ = os.waitpid(pid, os.WNOHANG)
            if ended == pid:
                break
        except ChildProcessError:
            break
        time.sleep(0.03)
    else:
        try:
            os.killpg(pid, signal.SIGKILL)
        except Exception:
            pass
    try:
        os.close(master)
    except Exception:
        pass

try:
    while not stop:
        try:
            rlist, _, _ = select.select([stdin_fd, master], [], [], 0.25)
        except InterruptedError:
            continue
        if master in rlist:
            try:
                data = os.read(master, 8192)
            except OSError:
                break
            if not data:
                break
            os.write(stdout_fd, data)
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 8192)
            if not chunk:
                break
            buf.extend(chunk)
            while len(buf) >= 5:
                kind = buf[0]
                length = struct.unpack(">I", buf[1:5])[0]
                if len(buf) < 5 + length:
                    break
                payload = bytes(buf[5:5+length])
                del buf[:5+length]
                if kind == 0:
                    os.write(master, payload)
                elif kind == 1 and len(payload) == 4:
                    c, r = struct.unpack(">HH", payload)
                    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
                    try:
                        os.killpg(pid, signal.SIGWINCH)
                    except Exception:
                        pass
        ended, _ = os.waitpid(pid, os.WNOHANG)
        if ended == pid:
            break
finally:
    cleanup()
`;

interface AgentTerminalSession {
	child: ChildProcess;
	scrollback: Buffer;
	cols: number;
	rows: number;
}

interface AgentBrowserSession {
	child: ChildProcess;
	cdp: ChromiumDevTools;
	currentUrl: string;
	currentTitle: string;
	titleRequest: number;
	screencast: Promise<unknown> | null;
	frameNumber: number;
	clients: Set<WebSocket>;
}

interface ControlWaiter {
	resolve: () => void;
	reject: (error: Error) => void;
}

interface TerminalState {
	terminalClients: Set<WebSocket>;
	terminal: AgentTerminalSession | null;
}
interface AgentComputerState {
	agentId: string;
	workspaceDir: string;
	holder: "agent" | "human";
	closed: boolean;
	controlWaiters: ControlWaiter[];
	terminals: Map<string, TerminalState>;
	browser: AgentBrowserSession | null;
	screens: Set<WebSocket>;
	browserStarting: Promise<AgentBrowserSession> | null;
	browserStopping: Promise<void> | null;
	browserFailed?: boolean;
	activity: ComputerActivityEntry[];
}

async function stopProcess(child: ChildProcess) {
	if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise<void>((done) => child.once("exit", () => done()));
	await killProcessGroup(child.pid);
	await exited;
}

function stopBrowser({ child, cdp }: Pick<AgentBrowserSession, "child" | "cdp">) {
	cdp.close();
	return stopProcess(child);
}

function stopTerminal(state: TerminalState) {
	const session = state.terminal;
	state.terminal = null;
	return session ? stopProcess(session.child) : undefined;
}

/** Manages browser sessions used for agent actions and interactive control. */
export class ComputerManager {
	readonly #dataDir: string;
	readonly #isolateWorkspaces: boolean;
	readonly #browserBin: string | null;
	readonly #onActivity: (entry: ComputerActivityEntry) => void;
	readonly #onControl: (state: ComputerControlState) => void;
	readonly #agents = new Map<string, AgentComputerState>();

	constructor(options: {
		isolateWorkspaces?: boolean;
		dataDir: string;
		onActivity: (entry: ComputerActivityEntry) => void;
		onControl: (state: ComputerControlState) => void;
	}) {
		this.#dataDir = options.dataDir;
		this.#isolateWorkspaces = options.isolateWorkspaces ?? false;
		this.#browserBin = findBrowserBinary();
		this.#onActivity = options.onActivity;
		this.#onControl = options.onControl;
	}

	#browserStatus(state: AgentComputerState): ComputerControlState["browserStatus"] {
		if (!this.#browserBin) return "missing";
		if (state.browser && !state.browser.cdp.closed) return "ready";
		return state.browserFailed ? "failed" : "unverified";
	}

	get browserStatus(): ComputerControlState["browserStatus"] {
		if (!this.#browserBin) return "missing";
		let failed = false;
		for (const state of this.#agents.values()) {
			const status = this.#browserStatus(state);
			if (status === "ready") return status;
			if (status === "failed") failed = true;
		}
		return failed ? "failed" : "unverified";
	}

	get browserAvailable(): boolean {
		return this.browserStatus === "ready";
	}

	#ensureState(agentId: string, workspaceDir = ""): AgentComputerState {
		let state = this.#agents.get(agentId);
		if (!state) {
			state = {
				agentId,
				workspaceDir: "",
				holder: "agent",
				closed: false,
				controlWaiters: [],
				terminals: new Map(),
				browser: null,
				screens: new Set(),
				browserStarting: null,
				browserStopping: null,
				activity: [],
			};
			this.#agents.set(agentId, state);
		}
		if (workspaceDir && state.workspaceDir !== workspaceDir) {
			mkdirSync(workspaceDir, { recursive: true });
			state.workspaceDir = workspaceDir;
		}
		return state;
	}

	getStatus(agentId: string, workspaceDir: string): ComputerControlState {
		const state = this.#ensureState(agentId, workspaceDir);
		const browserStatus = this.#browserStatus(state);
		return {
			agentId,
			holder: state.holder,
			browserStatus,
			browserRunning: browserStatus === "ready",
			browserAvailable: browserStatus === "ready",
			currentUrl: state.browser?.currentUrl ?? null,
			currentTitle: state.browser?.currentTitle ?? null,
			terminalRunning: [...state.terminals.values()].some(({ terminal }) => terminal && !terminal.child.killed),
			workspaceDir: state.workspaceDir,
		};
	}

	getActivity(agentId: string): ComputerActivityEntry[] {
		return [...(this.#agents.get(agentId)?.activity ?? [])];
	}

	recordActivity(entry: Omit<ComputerActivityEntry, "id" | "at">): ComputerActivityEntry {
		const full: ComputerActivityEntry = {
			...entry,
			id: `act-${randomUUID().slice(0, 10)}`,
			at: Date.now(),
		};
		const { activity } = this.#ensureState(entry.agentId);
		activity.push(full);
		if (activity.length > ACTIVITY_MAX) activity.splice(0, activity.length - ACTIVITY_MAX);
		this.#onActivity(full);
		return full;
	}

	setControl(agentId: string, workspaceDir: string, holder: "agent" | "human"): ComputerControlState {
		const state = this.#ensureState(agentId, workspaceDir);
		state.holder = holder;
		if (holder === "agent" && state.controlWaiters.length > 0) {
			const waiters = state.controlWaiters.splice(0);
			for (const w of waiters) w.resolve();
		}
		const status = this.getStatus(agentId, workspaceDir);
		this.#onControl(status);
		return status;
	}

	async waitForAgentControl(agentId: string, workspaceDir: string, signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted();
		const state = this.#ensureState(agentId, workspaceDir);
		if (state.holder === "agent") return;
		await new Promise<void>((resolve, reject) => {
			const waiter: ControlWaiter = {
				resolve: () => {
					signal?.removeEventListener("abort", onAbort);
					resolve();
				},
				reject: (err) => {
					signal?.removeEventListener("abort", onAbort);
					reject(err);
				},
			};
			const onAbort = () => {
				const idx = state.controlWaiters.indexOf(waiter);
				if (idx >= 0) state.controlWaiters.splice(idx, 1);
				reject(new Error("Aborted while human held control."));
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			state.controlWaiters.push(waiter);
		});
	}

	#sendPtyFrame(child: ChildProcess, kind: 0 | 1, payload: Buffer): void {
		if (!child.stdin || child.killed || !child.stdin.writable) return;
		if (process.platform === "win32") {
			if (kind === 0) child.stdin.write(payload.toString("utf8").replace(/\r\n?|\n/g, "\r\n"));
			return;
		}
		const header = Buffer.allocUnsafe(5);
		header.writeUInt8(kind, 0);
		header.writeUInt32BE(payload.length, 1);
		child.stdin.write(Buffer.concat([header, payload]));
	}

	#terminalState(agentId: string, workspaceDir: string, channelId?: string) {
		if (this.#isolateWorkspaces && !channelId) throw new Error("A private terminal needs a conversation.");
		const { terminals, closed } = this.#ensureState(agentId, workspaceDir);
		if (closed) throw new Error("Agent computer closed.");
		const key = channelId ?? "";
		let state = terminals.get(key);
		if (!state) {
			state = { terminalClients: new Set(), terminal: null };
			terminals.set(key, state);
		}
		return state;
	}
	ensureTerminal(
		agentId: string,
		workspaceDir: string,
		cols = 100,
		rows = 28,
		channelId?: string,
		attach: readonly string[] = [],
	): AgentTerminalSession {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		if (state.terminal && !state.terminal.child.killed && state.terminal.child.exitCode === null) {
			return state.terminal;
		}
		mkdirSync(workspaceDir, { recursive: true });
		const command =
			process.platform === "win32"
				? attach.length
					? attach
					: [process.env.ComSpec || "cmd.exe", "/d"]
				: ["python3", "-u", "-c", PYTHON_PTY_BRIDGE, ...attach];
		const [bin, ...args] = this.#isolateWorkspaces ? isolatedCommand(workspaceDir, command) : command;
		if (!bin) throw new Error("Missing terminal command.");
		const child = spawn(bin, args, {
			cwd: workspaceDir,
			detached: process.platform !== "win32",
			windowsHide: true,
			env: {
				...scrubbedChildEnv(),
				TERM: "xterm-256color",
				COLORTERM: "truecolor",
				TOME_PTY_COLS: String(cols),
				TOME_PTY_ROWS: String(rows),
			},
			stdio: ["pipe", "pipe", "pipe"],
		});

		const session: AgentTerminalSession = {
			child,
			scrollback: Buffer.alloc(0),
			cols,
			rows,
		};
		state.terminal = session;

		child.stdin?.on("error", () => child.kill());
		child.on("error", (err) => {
			if (state.terminal !== session) return;
			state.terminal = null;
			const notice = Buffer.from(`\r\n\x1b[31m[terminal unavailable: ${err.message}]\x1b[0m\r\n`);
			for (const ws of state.terminalClients) {
				if (ws.readyState === WebSocket.OPEN) ws.send(notice, { binary: true });
			}
		});

		const emitOutput = (chunk: Buffer) => {
			if (state.terminal !== session) return;
			const combined = Buffer.concat([session.scrollback, chunk]);
			session.scrollback =
				combined.length > PTY_SCROLLBACK_MAX ? combined.subarray(combined.length - PTY_SCROLLBACK_MAX) : combined;
			for (const ws of state.terminalClients) {
				if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 2 * 1024 * 1024) {
					ws.send(chunk, { binary: true });
				}
			}
		};
		child.stdout?.on("data", emitOutput);
		if (process.platform === "win32") child.stderr?.on("data", emitOutput);
		else child.stderr?.resume();

		child.on("exit", () => {
			if (state.terminal === session) {
				state.terminal = null;
				const notice = Buffer.from("\r\n\x1b[90m[shell exited — press any key to restart]\x1b[0m\r\n");
				for (const ws of state.terminalClients) {
					if (ws.readyState === WebSocket.OPEN) {
						ws.send(notice, { binary: true });
					}
				}
				this.#onControl(this.getStatus(agentId, workspaceDir));
			}
		});

		this.#onControl(this.getStatus(agentId, workspaceDir));
		return session;
	}

	attachTerminalSocket(
		agentId: string,
		workspaceDir: string,
		ws: WebSocket,
		channelId?: string,
		attach: readonly string[] = [],
	): void {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		const session = this.ensureTerminal(agentId, workspaceDir, 100, 28, channelId, attach);
		state.terminalClients.add(ws);

		if (session.scrollback.length > 0 && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: "snapshot", data: session.scrollback.toString("utf8") }));
		}
		if (ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: "ready" }));
		}

		ws.on("message", (raw) => {
			try {
				if (!state.terminalClients.has(ws)) return;
				const msg: unknown = JSON.parse(raw.toString());
				if (!Check(TerminalInputSchema, msg)) return ws.close(1007, "Invalid terminal message");
				const current = this.ensureTerminal(agentId, workspaceDir, 100, 28, channelId, attach);
				if (msg.type === "input") {
					this.#sendPtyFrame(current.child, 0, Buffer.from(msg.data, "utf8"));
				} else if (msg.cols >= 10 && msg.rows >= 4) {
					const cols = Math.min(400, msg.cols);
					const rows = Math.min(200, msg.rows);
					current.cols = cols;
					current.rows = rows;
					const payload = Buffer.allocUnsafe(4);
					payload.writeUInt16BE(cols, 0);
					payload.writeUInt16BE(rows, 2);
					this.#sendPtyFrame(current.child, 1, payload);
				}
			} catch (error) {
				if (error instanceof SyntaxError) ws.close(1007, "Invalid terminal message");
				else ws.close(1011, "Terminal input failed");
			}
		});

		const detach = () => state.terminalClients.delete(ws);
		ws.on("close", detach);
		ws.on("error", detach);
	}

	async resetTerminal(agentId: string, workspaceDir: string, channelId?: string, attach?: readonly string[]) {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		await stopTerminal(state);
		if (this.#agents.get(agentId)?.terminals.get(channelId ?? "") !== state) return;
		this.ensureTerminal(agentId, workspaceDir, 100, 28, channelId, attach);
		for (const ws of state.terminalClients) {
			if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "reset" }));
		}
	}

	#browserDisconnected(state: AgentComputerState, session: AgentBrowserSession): void {
		if (state.closed || state.browser !== session) return;
		state.browser = null;
		state.screens = new Set();
		state.browserStopping = stopBrowser(session);
		for (const ws of session.clients) ws.close(1012, "Browser disconnected");
		this.setControl(state.agentId, state.workspaceDir, "agent");
	}

	async ensureBrowser(agentId: string, workspaceDir: string): Promise<AgentBrowserSession> {
		const state = this.#ensureState(agentId, workspaceDir);
		if (state.closed) throw new Error("Agent computer closed.");
		if (state.browser) {
			if (!state.browser.cdp.closed) return state.browser;
			this.#browserDisconnected(state, state.browser);
		}
		if (state.browserStarting) return state.browserStarting;
		if (!this.#browserBin) {
			throw new Error("Chromium or Google Chrome is not installed on this machine.");
		}

		const startPromise = this.#launchBrowser(state, this.#browserBin);
		state.browserStarting = startPromise;
		try {
			return await startPromise;
		} catch (error) {
			if (!state.closed) {
				state.browserFailed = true;
				this.#onControl(this.getStatus(agentId, workspaceDir));
			}
			throw error;
		} finally {
			if (state.browserStarting === startPromise) state.browserStarting = null;
		}
	}

	async #launchBrowser(state: AgentComputerState, executable: string): Promise<AgentBrowserSession> {
		// A disconnected browser can still hold the profile lock until its process exits.
		if (state.browserStopping) {
			await state.browserStopping;
			state.browserStopping = null;
			if (state.closed) throw new Error("Agent computer closed.");
		}
		const profileDir = join(this.#dataDir, "browsers", state.agentId);
		mkdirSync(profileDir, { recursive: true, mode: 0o700 });

		const { child, cdp } = await launchChromiumPage(executable, profileDir, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
		try {
			const activeCdp = cdp;
			const session: AgentBrowserSession = {
				child,
				cdp: activeCdp,
				currentUrl: "about:blank",
				currentTitle: "New Tab",
				titleRequest: 0,
				screencast: null,
				frameNumber: 0,
				clients: state.screens,
			};

			await activeCdp.send("Page.enable");
			await activeCdp.send("Page.setLifecycleEventsEnabled", { enabled: true });
			await activeCdp.send("Runtime.enable");
			await activeCdp.send("Emulation.setDeviceMetricsOverride", {
				width: VIEWPORT_WIDTH,
				height: VIEWPORT_HEIGHT,
				deviceScaleFactor: 1,
				mobile: false,
			});
			await activeCdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });

			activeCdp.on("Fetch.requestPaused", (params) => {
				const requestId = String(params.requestId ?? "");
				const { request } = params;
				const url = isRecord(request) && typeof request.url === "string" ? request.url : "";
				const resourceType = String(params.resourceType ?? "");
				const local =
					url === "about:blank" ||
					((url.startsWith("data:") || url.startsWith("blob:")) && resourceType !== "Document");
				const allowed = local ? Promise.resolve() : assertPublicHttpUrl(url);
				void allowed
					.then(() => activeCdp.send("Fetch.continueRequest", { requestId }))
					.catch(() => activeCdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }))
					.catch(() => {
						if (!activeCdp.closed) process.emitWarning("Could not resolve a paused browser request.");
					});
			});

			activeCdp.on("Page.frameNavigated", (params) => {
				const { frame } = params;
				if (isRecord(frame) && !frame.parentId && typeof frame.url === "string" && frame.url) {
					session.currentUrl = frame.url;
					session.currentTitle = frame.url;
					session.titleRequest++;
					if (params.type === "BackForwardCacheRestore") void this.#refreshTitle(state, session);
				}
			});
			activeCdp.on("Page.domContentEventFired", () => void this.#refreshTitle(state, session));

			activeCdp.on("Page.screencastFrame", (params) => {
				const sessionId = Number(params.sessionId ?? 0);
				const data = typeof params.data === "string" ? params.data : "";
				void activeCdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {
					if (activeCdp.closed || !session.screencast) return;
					for (const socket of session.clients) socket.close(1012, "Restarting the screen stream");
				});
				if (!data || !session.screencast) return;
				session.frameNumber++;
				const payload = JSON.stringify({
					type: "frame",
					data,
					width: VIEWPORT_WIDTH,
					height: VIEWPORT_HEIGHT,
					url: session.currentUrl,
					title: session.currentTitle,
				});
				for (const ws of session.clients) {
					if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1024 * 1024) {
						ws.send(payload);
					}
				}
			});

			const disconnected = () => this.#browserDisconnected(state, session);
			child.once("exit", disconnected);
			activeCdp.onClose(disconnected);

			if (session.clients.size > 0) {
				await this.#syncScreencast(session);
			}
			if (state.closed || cdp.closed) throw new Error("Agent computer was closed during browser startup.");
			state.browserFailed = false;
			state.browser = session;
			this.#onControl(this.getStatus(state.agentId, state.workspaceDir));
			return session;
		} catch (error) {
			await stopBrowser({ child, cdp });
			throw error;
		}
	}

	async #refreshTitle(state: AgentComputerState, session: AgentBrowserSession): Promise<void> {
		const request = ++session.titleRequest;
		const title = await session.cdp.evaluate(Type.String(), "document.title").catch(() => "");
		if (request !== session.titleRequest) return;
		session.currentTitle = title || session.currentUrl;
		if (!state.closed && state.browser === session)
			this.#onControl(this.getStatus(state.agentId, state.workspaceDir));
	}

	async #syncScreencast(session: AgentBrowserSession): Promise<void> {
		if (session.cdp.closed) return;
		if (session.clients.size > 0) {
			session.screencast ??= session.cdp.send("Page.startScreencast", {
				format: "jpeg",
				quality: 75,
				maxWidth: VIEWPORT_WIDTH,
				maxHeight: VIEWPORT_HEIGHT,
				everyNthFrame: 1,
			});
			const start = session.screencast;
			try {
				await start;
			} catch (error) {
				if (session.screencast === start) session.screencast = null;
				throw error;
			}
		} else if (session.screencast) {
			session.screencast = null;
			await session.cdp.send("Page.stopScreencast").catch(() => {
				if (!session.cdp.closed) process.emitWarning("Could not stop browser screen streaming.");
			});
		}
	}

	async attachScreenSocket(agentId: string, workspaceDir: string, ws: WebSocket): Promise<void> {
		const state = this.#ensureState(agentId, workspaceDir);
		let closed = false;
		state.screens.add(ws);
		const cleanupSocket = () => {
			if (closed) return;
			closed = true;
			if (state.closed || !state.screens.delete(ws)) return;
			if (state.browser && !state.screens.size) void this.#syncScreencast(state.browser);
			if (state.screens.size === 0 && state.holder === "human") {
				this.setControl(agentId, workspaceDir, "agent");
			}
		};
		ws.on("close", cleanupSocket);
		ws.on("error", cleanupSocket);

		const sendStatus = () => {
			if (!closed && ws.readyState === WebSocket.OPEN)
				ws.send(JSON.stringify({ type: "status", state: this.getStatus(agentId, workspaceDir) }));
		};
		sendStatus();

		const showError = (error: unknown) => {
			if (!closed && ws.readyState === WebSocket.OPEN) {
				ws.send(
					JSON.stringify({
						type: "error",
						message: error instanceof Error ? error.message : "Browser action failed.",
					}),
				);
			}
		};
		ws.on("message", async (raw) => {
			try {
				if (closed || state.closed || state.holder !== "human") return;
				const msg: unknown = JSON.parse(raw.toString());
				if (!Check(BrowserInputSchema, msg)) throw new Error("Invalid browser input.");
				const session = await this.ensureBrowser(agentId, workspaceDir);
				if (closed || state.closed || state.holder !== "human" || !session.clients.has(ws)) return;
				const { type } = msg;
				if (type === "mouse") {
					const action = msg.action ?? "mouseMoved";
					const x = Math.max(0, Math.min(VIEWPORT_WIDTH, msg.x ?? 0));
					const y = Math.max(0, Math.min(VIEWPORT_HEIGHT, msg.y ?? 0));
					await session.cdp.send("Input.dispatchMouseEvent", {
						type: action,
						x,
						y,
						button: msg.button ?? "left",
						buttons: msg.buttons ?? 0,
						clickCount: msg.clickCount ?? 1,
					});
				} else if (type === "wheel") {
					await session.cdp.send("Input.dispatchMouseEvent", {
						type: "mouseWheel",
						x: msg.x ?? VIEWPORT_WIDTH / 2,
						y: msg.y ?? VIEWPORT_HEIGHT / 2,
						deltaX: msg.deltaX ?? 0,
						deltaY: msg.deltaY ?? 0,
					});
				} else if (type === "key") {
					const action = msg.action ?? "keyDown";
					await session.cdp.send("Input.dispatchKeyEvent", {
						type: action,
						key: msg.key,
						code: msg.code,
						text: msg.text,
						modifiers: msg.modifiers ?? 0,
					});
				} else if (type === "navigate") {
					await this.navigate(agentId, workspaceDir, msg.url, { asHuman: true });
				} else if (type === "back") {
					await session.cdp.send("Runtime.evaluate", { expression: "history.back()" });
				} else if (type === "forward") {
					await session.cdp.send("Runtime.evaluate", { expression: "history.forward()" });
				} else if (type === "reload") {
					await session.cdp.send("Page.reload", {});
				}
			} catch (error) {
				showError(error);
			}
		});

		if (this.#browserBin) {
			try {
				const session = await this.ensureBrowser(agentId, workspaceDir);
				if (closed || ws.readyState !== WebSocket.OPEN) return;
				sendStatus();
				const before = session.frameNumber;
				await this.#syncScreencast(session);
				if (closed || ws.readyState !== WebSocket.OPEN) {
					cleanupSocket();
					return;
				}
				if (session.frameNumber === before) {
					const snap = await this.captureScreenshotBase64(agentId, workspaceDir, { asHuman: true });
					if (session.frameNumber === before && !closed && ws.readyState === WebSocket.OPEN) {
						ws.send(
							JSON.stringify({
								type: "frame",
								data: snap,
								width: VIEWPORT_WIDTH,
								height: VIEWPORT_HEIGHT,
								url: session.currentUrl,
								title: session.currentTitle,
							}),
						);
					}
				}
			} catch (error) {
				sendStatus();
				showError(error);
			}
		}
	}

	async #browserForAction(
		agentId: string,
		workspaceDir: string,
		options: { signal?: AbortSignal; asHuman?: boolean },
	) {
		if (options.asHuman) return this.ensureBrowser(agentId, workspaceDir);
		await this.waitForAgentControl(agentId, workspaceDir, options.signal);
		const session = await this.ensureBrowser(agentId, workspaceDir);
		await this.waitForAgentControl(agentId, workspaceDir, options.signal);
		return session;
	}

	async navigate(
		agentId: string,
		workspaceDir: string,
		rawUrl: string,
		options: { asHuman?: boolean; channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<{ url: string; title: string }> {
		const trimmed = rawUrl.trim();
		const normalized = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
		await assertPublicHttpUrl(normalized);

		const session = await this.#browserForAction(agentId, workspaceDir, options);
		const priorUrl = session.currentUrl;
		await session.cdp.navigate(normalized);
		const state = this.#ensureState(agentId, workspaceDir);
		if (session.currentUrl === priorUrl) {
			session.currentUrl = normalized;
		}
		await this.#refreshTitle(state, session);

		if (!options.asHuman) {
			this.recordActivity({
				agentId,
				channelId: options.channelId ?? null,
				kind: "browser",
				step: "Opened page",
				subject: session.currentUrl,
				output: session.currentTitle || session.currentUrl,
			});
		}
		return { url: session.currentUrl, title: session.currentTitle };
	}

	async readPage(
		agentId: string,
		workspaceDir: string,
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<{ url: string; title: string; text: string }> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		const value = await session.cdp.evaluate(
			Type.Object({ url: Type.String(), title: Type.String(), text: Type.String() }),
			`(() => ({
					url: location.href,
					title: document.title,
					text: (document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").slice(0, 16000)
				}))()`,
		);
		const text = value.text.trim();
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Read page",
			subject: value.url || session.currentUrl,
			output: text.slice(0, 800),
		});
		return {
			url: value.url || session.currentUrl,
			title: value.title || session.currentTitle,
			text,
		};
	}

	async snapshotPage(
		agentId: string,
		workspaceDir: string,
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		const out = await session.cdp.evaluate(
			Type.String(),
			`(() => {
				const nodes = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],h1,h2,h3'));
				const lines = [];
				for (const el of nodes.slice(0, 80)) {
					const rect = el.getBoundingClientRect();
					if (rect.width <= 0 || rect.height <= 0) continue;
					const tag = el.tagName.toLowerCase();
					const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
					if (!label && tag !== 'input' && tag !== 'textarea') continue;
					const cx = Math.round(rect.left + rect.width / 2);
					const cy = Math.round(rect.top + rect.height / 2);
					lines.push(\`[\${tag}] "\${label}" @(\${cx},\${cy})\`);
				}
				return \`URL: \${location.href}\\nTitle: \${document.title}\\nElements:\\n\${lines.join('\\n')}\`;
			})()`,
		);
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Inspected page",
			subject: session.currentUrl,
			output: out.slice(0, 800),
		});
		return out;
	}

	async captureScreenshotBase64(
		agentId: string,
		workspaceDir: string,
		options: { signal?: AbortSignal; asHuman?: boolean } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		return session.cdp.screenshot(80);
	}

	async click(
		agentId: string,
		workspaceDir: string,
		target: { x?: number; y?: number; selector?: string },
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		let x = target.x;
		let y = target.y;
		if (target.selector) {
			const point = await session.cdp.evaluate(
				Type.Union([Type.Object({ x: Type.Number(), y: Type.Number() }), Type.Literal(false), Type.Null()]),
				`(() => {
						const el = document.querySelector(${JSON.stringify(target.selector)});
						if (!el) return null;
						el.scrollIntoView({ block: 'center', inline: 'center' });
						const r = el.getBoundingClientRect();
						const x = r.left + r.width / 2, y = r.top + r.height / 2;
						if (!r.width || !r.height || !el.contains(document.elementFromPoint(x, y))) return false;
						return { x, y };
					})()`,
			);
			if (point === false) throw new Error("The selected element is hidden or covered.");
			if (!point) throw new Error(`Element not found for selector "${target.selector}".`);
			x = point.x;
			y = point.y;
		}
		if (typeof x !== "number" || typeof y !== "number") {
			throw new Error("Provide either (x, y) coordinates or a CSS selector.");
		}
		await this.waitForAgentControl(agentId, workspaceDir, options.signal);
		await session.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", clickCount: 0 });
		await this.waitForAgentControl(agentId, workspaceDir, options.signal);
		await session.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
		await session.cdp.send("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x,
			y,
			button: "left",
			clickCount: 1,
		});
		const summary = target.selector ? `Clicked "${target.selector}" at (${x}, ${y})` : `Clicked (${x}, ${y})`;
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Clicked on page",
			subject: target.selector ?? `(${x}, ${y})`,
			output: summary,
		});
		return summary;
	}

	async typeText(
		agentId: string,
		workspaceDir: string,
		input: { text: string; selector?: string; submit?: boolean },
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		const checkFocus = async () => {
			await this.waitForAgentControl(agentId, workspaceDir, options.signal);
			if (!input.selector) return;
			const focus = await session.cdp.evaluate(
				Type.Boolean(),
				`(() => {
					const target = document.querySelector(${JSON.stringify(input.selector)});
					return target?.contains(document.activeElement) || (target instanceof HTMLLabelElement && target.control === document.activeElement);
				})()`,
			);
			options.signal?.throwIfAborted();
			if (!focus) throw new Error("The selected field does not have focus.");
		};
		if (input.selector) await this.click(agentId, workspaceDir, { selector: input.selector }, options);
		await checkFocus();
		await session.cdp.send("Input.insertText", { text: input.text });
		if (input.submit) {
			await checkFocus();
			await session.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r" });
			await session.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
		}
		const summary = `Typed ${input.text.length} character(s)${input.submit ? " and pressed Enter" : ""}`;
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Typed on page",
			subject: input.selector ?? session.currentUrl,
			output: summary,
		});
		return summary;
	}

	async pressKey(
		agentId: string,
		workspaceDir: string,
		key: string,
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		await session.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key });
		await session.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Pressed key",
			subject: key,
			output: `Pressed ${key}`,
		});
		return `Pressed ${key}`;
	}

	async scroll(
		agentId: string,
		workspaceDir: string,
		deltaX: number,
		deltaY: number,
		options: { channelId?: string | null; signal?: AbortSignal } = {},
	): Promise<string> {
		const session = await this.#browserForAction(agentId, workspaceDir, options);
		await session.cdp.send("Input.dispatchMouseEvent", {
			type: "mouseWheel",
			x: VIEWPORT_WIDTH / 2,
			y: VIEWPORT_HEIGHT / 2,
			deltaX,
			deltaY,
		});
		this.recordActivity({
			agentId,
			channelId: options.channelId ?? null,
			kind: "browser",
			step: "Scrolled page",
			subject: `${deltaX}, ${deltaY}`,
			output: `Scrolled by (${deltaX}, ${deltaY})`,
		});
		return `Scrolled by (${deltaX}, ${deltaY})`;
	}

	#closeTerminal(state: TerminalState) {
		for (const ws of state.terminalClients) ws.close();
		state.terminalClients.clear();
		return stopTerminal(state);
	}
	async closeTerminal(channelId: string) {
		for (const { terminals } of this.#agents.values()) {
			const state = terminals.get(channelId);
			if (state) {
				terminals.delete(channelId);
				await this.#closeTerminal(state);
			}
		}
	}
	async closeAgent(agentId: string) {
		const state = this.#agents.get(agentId);
		if (!state) return;
		state.closed = true;
		const waiters = state.controlWaiters.splice(0);
		for (const w of waiters) w.reject(new Error("Agent computer closed."));
		const terminals = Array.from(state.terminals.values(), (terminal) => this.#closeTerminal(terminal));
		for (const ws of state.screens) ws.close();
		if (state.browserStarting) await Promise.allSettled([state.browserStarting]);
		if (state.browserStopping) await state.browserStopping;
		if (state.browser) await stopBrowser(state.browser);
		await Promise.all(terminals);
		if (this.#agents.get(agentId) === state) this.#agents.delete(agentId);
	}

	async close() {
		await Promise.all([...this.#agents.keys()].map((id) => this.closeAgent(id)));
	}
}
