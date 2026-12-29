import { killProcessGroup } from "../../../src/process-group.js";
import { isRecord } from "@tome/kit/json";
import { launchChromiumPage, findBrowserBinary } from "./chromium-page.js";
import type { ChromiumDevTools } from "./chromium-devtools.js";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { BrowserInputSchema, type ComputerActivityEntry, type ComputerControlState } from "@tome/shared";
import { WebSocket } from "ws";
import { assertPublicHttpUrl } from "../../../src/security.js";
import {
	openTerminal,
	attachTerminalClient,
	type AgentTerminalSession,
	type TerminalState,
	type TerminalAttach,
	type TerminalResume,
} from "./terminal-sessions.js";

const ACTIVITY_MAX = 120;
const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

interface AgentBrowserSession {
	child: ChildProcess;
	cdp: ChromiumDevTools;
	currentUrl: string;
	currentTitle: string;
	pageRequest: number;
	controlRevision: number;
	screencast: Promise<unknown> | null;
	frameNumber: number;
	clients: Set<WebSocket>;
}

interface ControlWaiter {
	resolve: () => void;
	reject: (error: Error) => void;
}

interface AgentComputerState {
	agentId: string;
	workspaceDir: string;
	holder: "agent" | "human";
	closed: boolean;
	controlWaiters: ControlWaiter[];
	terminals: Map<string, TerminalState & { workspaceDir: string }>;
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

function guardInput(session: AgentBrowserSession, signal?: AbortSignal) {
	const revision = session.controlRevision;
	return () => {
		signal?.throwIfAborted();
		if (revision !== session.controlRevision)
			throw new Error("Browser control changed. Check the current page before sending input.");
	};
}

function stopBrowser({ child, cdp }: Pick<AgentBrowserSession, "child" | "cdp">) {
	cdp.close();
	return stopProcess(child);
}

function stopTerminal(state: TerminalState) {
	delete state.starting;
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
		if (state.browser && state.holder !== holder) state.browser.controlRevision++;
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

	#terminalState(agentId: string, workspaceDir: string, channelId?: string) {
		if (this.#isolateWorkspaces && !channelId) throw new Error("A private terminal needs a conversation.");
		const { terminals, closed } = this.#ensureState(agentId, workspaceDir);
		if (closed) throw new Error("Agent computer closed.");
		const key = channelId ?? workspaceDir;
		let state = terminals.get(key);
		if (!state) {
			state = { workspaceDir, terminalClients: new Set(), terminal: null };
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
		environment?: Record<string, string>,
	): AgentTerminalSession {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		return openTerminal(
			state,
			workspaceDir,
			cols,
			rows,
			attach,
			this.#isolateWorkspaces,
			() => this.#onControl(this.getStatus(agentId, workspaceDir)),
			environment,
		);
	}

	#connectTerminal(
		agentId: string,
		folder: string,
		id: string | undefined,
		attach: TerminalAttach,
		state: TerminalState,
	) {
		if (typeof attach !== "function") return this.ensureTerminal(agentId, folder, 100, 28, id, attach);
		if (state.terminal && !state.terminal.child.killed && state.terminal.child.exitCode === null)
			return state.terminal;
		if (state.starting) return state.starting;
		const opening = attach()
			.then((launch) => {
				const cleanup = () =>
					void launch.close().catch(() => process.emitWarning("Could not clean temporary SSH terminal files."));
				try {
					launch.signal?.throwIfAborted();
					if (state.starting !== opening) throw new Error("Terminal was closed during SSH setup.");
					const session = this.ensureTerminal(agentId, folder, 100, 28, id, launch.argv, launch.environment);
					const stop = () => {
						if (state.terminal === session) void this.#closeTerminal(state);
					};
					launch.signal?.addEventListener("abort", stop, { once: true });
					session.child.once("close", () => {
						launch.signal?.removeEventListener("abort", stop);
						cleanup();
					});
					return session;
				} catch (error) {
					cleanup();
					throw error;
				}
			})
			.finally(() => {
				if (state.starting === opening) delete state.starting;
			});
		state.starting = opening;
		return opening;
	}
	attachTerminalSocket(
		agentId: string,
		workspaceDir: string,
		ws: WebSocket,
		channelId?: string,
		attach: TerminalAttach = [],
		from?: TerminalResume,
	): void {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		void attachTerminalClient(
			state,
			ws,
			() => this.#connectTerminal(agentId, workspaceDir, channelId, attach, state),
			from,
		).catch(() => ws.close(1011, "Could not start the terminal."));
	}
	async resetTerminal(agentId: string, workspaceDir: string, channelId?: string, attach: TerminalAttach = []) {
		const state = this.#terminalState(agentId, workspaceDir, channelId);
		await stopTerminal(state);
		if (this.#agents.get(agentId)?.terminals.get(channelId ?? workspaceDir) !== state) return;
		await this.#connectTerminal(agentId, workspaceDir, channelId, attach, state);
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
			const session: AgentBrowserSession = {
				child,
				cdp,
				currentUrl: "about:blank",
				currentTitle: "New Tab",
				pageRequest: 0,
				controlRevision: 0,
				screencast: null,
				frameNumber: 0,
				clients: state.screens,
			};

			await cdp.send("Page.enable");
			await cdp.send("Page.setLifecycleEventsEnabled", { enabled: true });
			await cdp.send("Runtime.enable");
			await cdp.send("Emulation.setDeviceMetricsOverride", {
				width: VIEWPORT_WIDTH,
				height: VIEWPORT_HEIGHT,
				deviceScaleFactor: 1,
				mobile: false,
			});
			await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });

			cdp.on("Fetch.requestPaused", (params) => {
				const requestId = String(params.requestId ?? "");
				const { request } = params;
				const url = isRecord(request) && typeof request.url === "string" ? request.url : "";
				const resourceType = String(params.resourceType ?? "");
				const local =
					url === "about:blank" ||
					((url.startsWith("data:") || url.startsWith("blob:")) && resourceType !== "Document");
				const allowed = local ? Promise.resolve() : assertPublicHttpUrl(url);
				void allowed
					.then(() => cdp.send("Fetch.continueRequest", { requestId }))
					.catch(() => cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }))
					.catch(() => {
						if (!cdp.closed) process.emitWarning("Could not resolve a paused browser request.");
					});
			});

			cdp.on("Page.frameNavigated", (params) => {
				const { frame } = params;
				if (isRecord(frame) && !frame.parentId && typeof frame.url === "string" && frame.url) {
					session.currentUrl = frame.url;
					session.currentTitle = frame.url;
					session.pageRequest++;
					if (params.type === "BackForwardCacheRestore") void this.#refreshPage(state, session);
				}
			});
			cdp.on("Page.domContentEventFired", () => void this.#refreshPage(state, session));
			cdp.on("Page.navigatedWithinDocument", () => void this.#refreshPage(state, session));

			cdp.on("Page.screencastFrame", (params) => {
				const sessionId = Number(params.sessionId ?? 0);
				const data = typeof params.data === "string" ? params.data : "";
				const stream = session.screencast;
				void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {
					if (cdp.closed || !stream || session.screencast !== stream) return;
					for (const socket of session.clients) socket.close(1012, "Restarting the screen stream");
				});
				if (!data || !stream) return;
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
			cdp.onClose(disconnected);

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

	async #refreshPage(state: AgentComputerState, session: AgentBrowserSession, requested?: string): Promise<void> {
		const request = ++session.pageRequest;
		const page = await session.cdp
			.evaluate(
				Type.Object({ url: Type.String(), title: Type.String() }),
				"({url: location.href, title: document.title})",
			)
			.catch(() => undefined);
		if (request !== session.pageRequest) return;
		// A slow navigation can still expose the previous document before the first new frame.
		if (requested && requested !== session.currentUrl && (!page?.url || page.url === session.currentUrl)) {
			session.currentUrl = requested;
			session.currentTitle = requested;
		} else {
			if (page?.url) session.currentUrl = page.url;
			session.currentTitle = page?.title || session.currentUrl;
		}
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
		}
		if (!session.clients.size && session.screencast) {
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
					await session.cdp.dispatchKey(msg);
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
		const before = session.pageRequest;
		await session.cdp.navigate(normalized);
		const state = this.#ensureState(agentId, workspaceDir);
		await this.#refreshPage(state, session, session.pageRequest === before ? normalized : undefined);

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
				const nodes = document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],h1,h2,h3');
				const lines = [];
				for (const el of nodes) {
					const rect = el.getBoundingClientRect();
					const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
					const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
					if (left >= right || top >= bottom || el.checkVisibility?.({ checkOpacity: true }) === false) continue;
					const cx = Math.floor((left + right) / 2), cy = Math.floor((top + bottom) / 2);
					if (!el.contains(document.elementFromPoint(cx, cy))) continue;
					const tag = el.tagName.toLowerCase();
					const name = el.getAttribute('aria-labelledby')?.split(/\\s+/)
						.map(id => document.getElementById(id)?.textContent).join(' ').trim();
					const label = (name || el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.innerText ||
						el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
					if (!label && tag !== 'input' && tag !== 'textarea') continue;
					lines.push(\`[\${tag}] "\${label}" @(\${cx},\${cy})\`);
					if (lines.length === 80) break;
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
		const checkControl = guardInput(session, options.signal);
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
		checkControl();
		await session.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", clickCount: 0 });
		checkControl();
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
		const checkControl = guardInput(session, options.signal);
		const checkFocus = async () => {
			checkControl();
			if (!input.selector) return;
			const focus = await session.cdp.evaluate(
				Type.Boolean(),
				`(() => {
					const target = document.querySelector(${JSON.stringify(input.selector)});
					return target?.contains(document.activeElement) || (target instanceof HTMLLabelElement && target.control === document.activeElement);
				})()`,
			);
			checkControl();
			if (!focus) throw new Error("The selected field does not have focus.");
		};
		if (input.selector) await this.click(agentId, workspaceDir, { selector: input.selector }, options);
		await checkFocus();
		await session.cdp.send("Input.insertText", { text: input.text });
		if (input.submit) {
			await checkFocus();
			await session.cdp.pressKey("Enter");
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
		await session.cdp.pressKey(key);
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
	async closeTerminal(channelOrFolder: string) {
		const closing = [];
		for (const { terminals } of this.#agents.values()) {
			for (const [key, state] of terminals) {
				if (key !== channelOrFolder && state.workspaceDir !== channelOrFolder) continue;
				terminals.delete(key);
				closing.push(this.#closeTerminal(state));
			}
		}
		await Promise.all(closing);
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
