import { Type } from "typebox";
import { isRecord } from "@tome/core/json";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppFrame, type PreviewInput, type PreviewAction, PreviewActionSchema } from "@tome/shared";
import { publishOutput, type PreviewTarget } from "./output-watcher.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { type ApiRequest, HttpError, sendJson, parseSchema, readJsonBody } from "../../../src/http/http-body.js";
import { killProcessGroup } from "../../../src/security.js";
import { findBrowserBinary, launchChromiumPage } from "../../computer/server/chromium-page.js";
import { forwardForPreview } from "../../execution/server/routes.js";
import { startDevServer } from "./dev-server.js";
import { resolvePreviewEntry, servePreviewAssets } from "./preview-assets.js";

const virtualKeys: Readonly<Record<string, number>> = {
	Enter: 13,
	Backspace: 8,
	Tab: 9,
	Escape: 27,
	Delete: 46,
	ArrowUp: 38,
	ArrowDown: 40,
	ArrowLeft: 37,
	ArrowRight: 39,
};

const expired = () => new HttpError(404, "This preview has ended. Start it again.");
async function openViewer(
	db: TomeDb,
	workspace: string,
	action: Extract<PreviewAction, { action: "start" | "forward" }>,
	machine: string | undefined,
	onExit: () => void,
) {
	const binary = findBrowserBinary();
	if (!binary) throw new HttpError(422, "Install Chromium on the host to run an app.");
	const forward = action.action === "forward" ? forwardForPreview(db, action.port) : undefined;
	if (action.action === "forward" && (!forward || forward.machine !== machine)) throw expired();
	if (action.action === "start" && machine) throw new HttpError(400, "Choose a forwarded project port.");
	const project = action.action === "start" ? await resolvePreviewEntry(db, workspace, action.entry) : undefined;
	const dir = await mkdtemp(join(tmpdir(), "tome-view-"));
	const cleanup: Array<() => void | Promise<void>> = [];
	let closed = false;
	async function close() {
		if (closed) return;
		closed = true;
		await Promise.all(cleanup.reverse().map((stop) => stop()));
		await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() =>
			process.emitWarning("Could not remove a temporary preview folder."),
		);
	}
	try {
		const dev = project?.script
			? await startDevServer(project.root, project.script, db.isolateWorkspaces)
			: undefined;
		if (dev) cleanup.push(dev.close);
		const origin =
			action.action === "forward" ? `http://127.0.0.1:${action.port}` : (dev?.origin ?? "http://preview.invalid");
		const url = `${origin}/${encodeURIComponent(project?.page ?? "")}`;
		const { child, cdp } = await launchChromiumPage(binary, dir, 1100, 760, [
			"--disable-extensions",
			"--disable-background-timer-throttling",
			"--proxy-server=http://127.0.0.1:1",
			`--proxy-bypass-list=<-loopback>${project?.page ? "" : `;${new URL(origin).host}`}`,
		]);
		cleanup.push(() => {
			cdp.close();
			if (child.exitCode === null && child.signalCode === null) return killProcessGroup(child.pid);
		});
		const frame: AppFrame = { title: "", image: "", width: 1100, height: 760, error: "", version: 0 };
		let problem = "";
		const report = (error: unknown) => {
			problem = String(error).slice(0, 1400);
		};
		const assets = project?.page ? servePreviewAssets(cdp, db, project.root, report) : undefined;
		if (assets) cleanup.push(assets.close);
		const send = cdp.send.bind(cdp);
		await send("Page.enable");
		await send("Runtime.enable");
		await send("Page.setDownloadBehavior", { behavior: "deny" });
		await send("Network.setBypassServiceWorker", { bypass: true });
		await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
		cdp.on("Fetch.requestPaused", (params) => {
			const requestId = String(params.requestId);
			async function respond() {
				if (!isRecord(params.request) || typeof params.request.url !== "string") throw expired();
				const target = new URL(params.request.url);
				if (target.origin !== origin && !["data:", "blob:"].includes(target.protocol)) throw expired();
				if (assets && target.origin === origin)
					await send("Fetch.fulfillRequest", { requestId, ...(await assets.load(target)) });
				else await send("Fetch.continueRequest", { requestId });
			}
			void respond()
				.catch(() => send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }))
				.catch(report);
		});
		cdp.on("Page.frameNavigated", () => {
			problem = "";
		});
		cdp.on("Runtime.exceptionThrown", (params) => {
			const details = params.exceptionDetails;
			if (!isRecord(details)) return report("Application error");
			const description = isRecord(details.exception) && details.exception.description;
			if (typeof description === "string" && description) return report(description);
			report(typeof details.text === "string" ? details.text : "Application error");
		});
		cdp.on(
			"Page.javascriptDialogOpening",
			() => void send("Page.handleJavaScriptDialog", { accept: false }).catch(report),
		);
		cdp.on("Page.screencastFrame", (params) => {
			const size = params.metadata;
			if (
				isRecord(size) &&
				size.deviceWidth === frame.width &&
				size.deviceHeight === frame.height &&
				typeof params.data === "string"
			) {
				frame.image = params.data;
				frame.version++;
			}
			void send("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(report);
		});
		async function resize(phone: boolean) {
			frame.image = "";
			frame.width = phone ? 390 : 1100;
			frame.height = phone ? 844 : 760;
			await send("Emulation.setDeviceMetricsOverride", {
				width: frame.width,
				height: frame.height,
				deviceScaleFactor: 1,
				mobile: phone,
			});
			frame.image = await cdp.screenshot(85);
			frame.version++;
		}
		await resize(false);
		await send("Page.startScreencast", {
			format: "jpeg",
			quality: 82,
			maxWidth: 1100,
			maxHeight: 844,
			everyNthFrame: 1,
		});
		await send("Page.navigate", { url });
		const ended = () => closed || cdp.closed || dev?.child.exitCode != null || dev?.child.signalCode != null;
		if (ended()) throw expired();
		cdp.onClose(onExit);
		dev?.child.once("exit", onExit);
		frame.image = "";
		return {
			close,
			async frame(version: number) {
				if (ended() || (action.action === "forward" && forwardForPreview(db, action.port) !== forward))
					throw expired();
				const [title, error] = await cdp.evaluate(
					Type.Tuple([Type.String(), Type.String()]),
					'[document.title,document.querySelector("vite-error-overlay")?.shadowRoot?.querySelector(".message-body")?.textContent?.slice(0,1400)??""]',
					2000,
				);
				if (!frame.image) {
					const capture = await cdp.screenshot(82);
					if (!frame.image) {
						frame.image = capture;
						frame.version++;
					}
				}
				frame.title = title.slice(0, 180);
				frame.error = error || problem;
				return { ...frame, image: frame.version === version ? "" : frame.image };
			},
			async input(input: PreviewAction) {
				switch (input.action) {
					case "reload":
						await send("Page.navigate", { url });
						break;
					case "desktop":
					case "phone":
						await resize(input.action === "phone");
						break;
					case "click":
						for (const type of ["mousePressed", "mouseReleased"])
							await send("Input.dispatchMouseEvent", {
								type,
								x: input.x,
								y: input.y,
								button: "left",
								clickCount: 1,
							});
						break;
					case "scroll":
						await send("Input.dispatchMouseEvent", {
							type: "mouseWheel",
							x: input.x,
							y: input.y,
							deltaX: 0,
							deltaY: input.delta,
						});
						break;
					case "text":
						await send("Input.insertText", { text: input.text });
						break;
					case "key":
						for (const type of ["keyDown", "keyUp"])
							await send("Input.dispatchKeyEvent", {
								type,
								key: input.key,
								code: input.key,
								windowsVirtualKeyCode: virtualKeys[input.key],
							});
						break;
				}
			},
		};
	} catch (error) {
		await close();
		throw error;
	}
}

export function appPreviews(db: TomeDb, target: PreviewTarget) {
	type Session = {
		shareId?: string;
		viewer: ReturnType<typeof openViewer>;
		timer?: ReturnType<typeof setTimeout>;
		entry?: string;
		root: string;
		machine?: string;
	};
	const sessions = new Map<string, Session>();
	async function stop(id: string) {
		const active = sessions.get(id);
		if (!active) return;
		sessions.delete(id);
		clearTimeout(active.timer);
		await active.viewer.then(
			(viewer) => viewer.close(),
			() => {},
		);
	}
	type Launch = Extract<PreviewAction, { action: "start" | "forward" }>;
	function launch(id: string, root: string, machine: string | undefined, input: Launch) {
		if (sessions.has(id)) throw new HttpError(409, "Stop the running preview first.");
		if (sessions.size >= 3) throw new HttpError(409, "Stop an unused preview first.");
		const session: Session = {
			...(input.action === "start" && { shareId: randomUUID() }),
			root,
			...(machine !== undefined && { machine }),
			...(input.action === "start" && input.entry !== undefined && { entry: input.entry }),
			viewer: openViewer(db, root, input, machine, () => {
				if (sessions.get(id) === session) void stop(id);
			}),
		};
		sessions.set(id, session);
		return session;
	}
	async function withViewer<T>(id: string, session: Session, run: (viewer: Awaited<Session["viewer"]>) => Promise<T>) {
		clearTimeout(session.timer);
		session.timer = setTimeout(() => void stop(id), 180000);
		try {
			const viewer = await session.viewer;
			if (session !== sessions.get(id)) throw expired();
			return await run(viewer);
		} catch (error) {
			if (sessions.get(id) === session) await stop(id);
			throw error;
		}
	}
	return {
		stop,
		shareId: (channel: string) => sessions.get(channel)?.shareId,
		async sharedView(
			channel: string,
			shareId: string,
			version: number,
			authorize: () => Promise<void>,
			input?: PreviewInput,
		) {
			const session = sessions.get(channel);
			if (!session || session.shareId !== shareId) throw expired();
			const chat = await db.getChannel(channel);
			const agent = chat && (await db.getAgent(chat.agentId, channel));
			if (!agent || agent.workspaceDir !== session.root || agent.projectMachine) throw expired();
			const viewer = await session.viewer;
			await authorize();
			if (sessions.get(channel) !== session) throw expired();
			if (input) {
				await viewer.input(input);
				return { ok: true };
			}
			const frame = await viewer.frame(version);
			await authorize();
			if (sessions.get(channel) !== session) throw expired();
			return { ...frame, error: "" };
		},
		async open(id: string, entry: string) {
			const chat = await db.getChannel(id);
			const agent = chat && (await db.getAgent(chat.agentId, id));
			if (
				!agent ||
				agent.projectMachine ||
				chat.startedBy !== "user" ||
				!agent.enabledTools.includes("bash") ||
				!agent.enabledTools.includes("preview_app")
			)
				throw new HttpError(403, "App preview requires a local chat with command access.");
			const root = agent.workspaceDir;
			const session = sessions.get(id) ?? launch(id, root, agent.projectMachine, { action: "start", entry });
			if (session.root !== root || session.entry !== entry)
				throw new HttpError(409, "Stop the running preview first.");
			return withViewer(id, session, async (viewer) => {
				const { title, error } = await viewer.frame(-1);
				if (!publishOutput(target, id, root, entry)) throw expired();
				return error ? `Preview error: ${error}` : `Live preview open${title ? `: ${title}` : "."}`;
			});
		},
		async close() {
			await Promise.all([...sessions.keys()].map(stop));
		},
		async handle({ req, res, method, url }: ApiRequest & { device?: string }, id: string, device?: string) {
			const chat = await db.getChannel(id);
			const agent = chat && (await db.getAgent(chat.agentId, id));
			if (!agent) throw expired();
			const input = method === "POST" ? parseSchema(PreviewActionSchema, await readJsonBody(req, 24000)) : undefined;
			if (!input && method !== "GET") throw expired();
			if (input?.action === "stop") {
				await stop(id);
				sendJson(res, 200, { ok: true });
				return;
			}
			let session = sessions.get(id);
			if (input?.action === "start" || input?.action === "forward") {
				if (device) throw new HttpError(403, "Start app previews on the host.");
				session = launch(id, agent.workspaceDir, agent.projectMachine, input);
			}
			if (!input && url.searchParams.has("active")) {
				sendJson(res, 200, { active: !!session });
				return;
			}
			if (!session) throw expired();
			if (session.root !== agent.workspaceDir || session.machine !== agent.projectMachine) {
				await stop(id);
				throw expired();
			}
			await withViewer(id, session, async (viewer) => {
				if (input) {
					await viewer.input(input);
					sendJson(res, 200, { ok: true });
				} else sendJson(res, 200, await viewer.frame(Number(url.searchParams.get("version") ?? -1)));
			});
		},
	};
}
