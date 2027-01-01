import { killProcessGroup } from "../../../src/process-group.js";
import { setTimeout as delay } from "node:timers/promises";
import { Type } from "typebox";
import { imageDimensions } from "@tome/images";
import { isRecord } from "@tome/kit/json";
import { randomInt, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppFrame, type PreviewInput, type PreviewAction, PreviewActionSchema, previewLimits } from "@tome/shared";
import { publishOutput, type PreviewTarget } from "./output-watcher.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { type ApiRequest, HttpError, sendJson, parseSchema, readJsonBody } from "@tome/kit/http";
import { findBrowserBinary, launchChromiumPage } from "../../computer/server/chromium-page.js";
import { portForwards } from "../../execution/server/port-forwards.js";
import { previewReloads } from "./preview-saves.js";
import { spawnDevServer } from "./dev-server.js";
import { resolvePreviewEntry, servePreviewAssets } from "./preview-assets.js";

type Launch = Extract<PreviewAction, { action: "start" | "forward" }>;
class StaleInput extends HttpError {}
const expired = () => new HttpError(404, "This preview has ended. Start it again.");
async function openViewer(
	db: TomeDb,
	workspace: string,
	action: Launch,
	nextVersion: () => number,
	assigned: () => boolean,
	onExit: () => void,
	reloads: ReturnType<typeof previewReloads>,
) {
	const binary = findBrowserBinary();
	if (!binary) throw new HttpError(422, "Install Chromium on the host to run an app.");
	const project = action.action === "start" ? await resolvePreviewEntry(db, workspace, action.entry) : undefined;
	const dir = await mkdtemp(join(tmpdir(), "tome-view-"));
	const cleanup: Array<() => void | Promise<void>> = [];
	let closed = false;
	async function close() {
		if (closed) return;
		closed = true;
		for (const stop of cleanup.reverse()) {
			try {
				await stop();
			} catch {
				process.emitWarning("A preview process or watcher could not be stopped.");
			}
		}
		await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() =>
			process.emitWarning("Could not remove a temporary preview folder."),
		);
	}
	try {
		const checkSession = () => {
			if (!assigned()) throw expired();
		};
		checkSession();
		const dev = project?.script
			? await spawnDevServer(project.root, project.script, db.isolateWorkspaces, checkSession)
			: undefined;
		if (dev) {
			cleanup.push(dev.close);
			checkSession();
		}
		const saves = project?.script ? reloads.watch(project.root) : undefined;
		if (saves) cleanup.push(saves.close);
		const origin =
			action.action === "forward" ? `http://127.0.0.1:${action.port}` : (dev?.origin ?? "http://preview.invalid");
		const url = `${origin}/${encodeURIComponent(project?.page ?? "")}`;
		let desktop = { width: 1100, height: 760 };
		const phone = { width: 390, height: 844 };
		const viewport = action.viewport ?? "desktop";
		const size = viewport === "phone" ? phone : desktop;
		const { child, cdp } = await launchChromiumPage(binary, dir, size.width, size.height, [
			"--disable-extensions",
			"--disable-background-timer-throttling",
			"--proxy-server=http://127.0.0.1:1",
			`--proxy-bypass-list=<-loopback>${project?.page ? "" : `;${new URL(origin).host}`}`,
		]);
		cleanup.push(() => {
			if (child.exitCode === null && child.signalCode === null) return killProcessGroup(child.pid);
		});
		function ensureCurrent() {
			if (closed || cdp.closed || dev?.child.exitCode != null || dev?.child.signalCode != null || !assigned())
				throw expired();
		}
		cleanup.push(() => cdp.close());
		// Compile the project while Chromium starts. Never probe the project if the browser failed.
		if (dev) await dev.waitUntilReady();
		ensureCurrent();
		const frame: AppFrame = {
			title: "",
			image: "",
			...size,
			viewport,
			viewportId: nextVersion(),
			error: "",
			version: 0,
		};
		const readers = new Set<() => void>();
		function notify() {
			for (const resume of readers) resume();
		}
		cleanup.push(notify);
		function waitForChange(version: number, response: ApiRequest["res"]) {
			if (version !== frame.version || closed || response.destroyed || !frame.image) return;
			return new Promise<void>((resolve) => {
				const resume = () => {
					clearTimeout(timeout);
					readers.delete(resume);
					response.off("close", resume);
					resolve();
				};
				// The heartbeat also picks up title-only changes that do not repaint the page.
				const timeout = setTimeout(resume, 900);
				readers.add(resume);
				response.once("close", resume);
			});
		}
		function matchesViewport(image: string) {
			// Chromium can report the new viewport before its last old-size picture arrives.
			// Read just the JPEG header for the common case, including animated pages.
			const size =
				imageDimensions(Buffer.from(image.slice(0, 1024), "base64"), "image/jpeg") ??
				imageDimensions(Buffer.from(image, "base64"), "image/jpeg");
			return size?.width === frame.width && size.height === frame.height;
		}
		function show(image: string) {
			frame.image = image;
			frame.version = nextVersion();
			notify();
		}
		let problem = "";
		let failedModule: string | undefined;
		const report = (error: unknown) => {
			problem = String(error).slice(0, 1400);
			notify();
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
				ensureCurrent();
				if (!isRecord(params.request) || typeof params.request.url !== "string") throw expired();
				const target = new URL(params.request.url);
				if (target.origin !== origin && !["data:", "blob:"].includes(target.protocol)) throw expired();
				if (target.origin === origin && ["Document", "Script", "Stylesheet"].includes(String(params.resourceType)))
					saves?.request(target.pathname);
				if (failedModule && target.pathname.endsWith(failedModule) && params.resourceType === "Script") {
					failedModule = undefined;
					notify();
				}
				if (assets && target.origin === origin)
					await send("Fetch.fulfillRequest", {
						requestId,
						...(await assets.load(target, params.resourceType === "Document")),
					});
				else await send("Fetch.continueRequest", { requestId });
			}
			void respond()
				.catch(() => send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }))
				.catch(report);
		});
		const firstPage = Promise.withResolvers<void>();
		cdp.on("Page.frameNavigated", ({ frame }) => {
			if (isRecord(frame) && frame.parentId) return;
			firstPage.resolve();
			problem = "";
			failedModule = undefined;
		});
		// Vite catches some failed imports and leaves the old page on screen without an error overlay.
		if (!assets)
			cdp.on("Runtime.consoleAPICalled", ({ type, args }) => {
				if (type !== "error" || !Array.isArray(args)) return;
				const [source, message] = args;
				if (
					!isRecord(source) ||
					source.value !== "[vite]" ||
					!isRecord(message) ||
					typeof message.value !== "string"
				)
					return;
				const path = /^Failed to reload (\/\S+?)\.(?:\s|$)/.exec(message.value)?.[1];
				if (!path) return;
				failedModule = path.split("?")[0];
				notify();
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
		const captureIdleMs = 2000;
		let lastRead: number | undefined;
		function capture() {
			lastRead = performance.now();
			return send("Page.startScreencast", {
				format: "jpeg",
				quality: 82,
				maxWidth: previewLimits.maxWidth,
				maxHeight: previewLimits.maxHeight,
				everyNthFrame: 1,
			});
		}
		cdp.on("Page.screencastFrame", (params) => {
			void send("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(report);
			if (lastRead === undefined) return;
			// Two missed heartbeats leave the app running but stop encoding unseen frames.
			if (performance.now() - lastRead > captureIdleMs && !readers.size) {
				lastRead = undefined;
				frame.image = "";
				void send("Page.stopScreencast").catch(report);
				return;
			}
			const size = params.metadata;
			if (
				isRecord(size) &&
				size.deviceWidth === frame.width &&
				size.deviceHeight === frame.height &&
				typeof params.data === "string" &&
				params.data !== frame.image &&
				matchesViewport(params.data)
			)
				show(params.data);
		});
		let picture: Promise<void> | undefined;
		async function resize() {
			const { width, height } = frame.viewport === "phone" ? phone : desktop;
			// A new layout must never wait for a capture from the previous one.
			picture = undefined;
			frame.image = "";
			frame.width = width;
			frame.height = height;
			await applyViewport();
		}
		function applyViewport() {
			return send("Emulation.setDeviceMetricsOverride", {
				width: frame.width,
				height: frame.height,
				deviceScaleFactor: 1,
				mobile: frame.viewport === "phone",
			});
		}
		async function readDuringNavigation<T>(read: () => Promise<T>) {
			try {
				return await read();
			} catch {
				// Navigation can replace the page during a read. Never repeat an input.
				ensureCurrent();
				return read();
			}
		}
		function readInfo() {
			return cdp.evaluate(
				Type.Tuple([Type.String(), Type.String()]),
				'[document.title,document.querySelector("vite-error-overlay")?.shadowRoot?.querySelector(".message-body")?.textContent?.slice(0,1400)??""]',
				2000,
			);
		}

		async function initialPicture() {
			if (!picture) {
				// One retry and the first capture share the idle budget.
				const pending = readDuringNavigation(() => cdp.screenshot(82, captureIdleMs / 2))
					.catch(() => undefined)
					.then(async (image) => {
						if (closed) return;
						const current = picture === pending;
						if (current) picture = undefined;
						// Chromium can restore the captured viewport after a resize. Keep the newest frame and its size.
						if (!current || (image && !matchesViewport(image))) await applyViewport().catch(report);
						else if (image && !frame.image) show(image);
					});
				picture = pending;
			}
			await Promise.race([picture, delay(200, undefined, { ref: false })]);
			ensureCurrent();
		}
		let sampledAt: number | undefined;
		let overlay = "";
		let sample = 0;
		let pending: Promise<void> | undefined;
		async function updateInfo() {
			const id = ++sample;
			const [title, error] = await readDuringNavigation(readInfo);
			if (id !== sample || closed) return;
			sampledAt = performance.now();
			const label = title.slice(0, 180);
			if (frame.title !== label || overlay !== error) {
				frame.title = label;
				overlay = error;
				notify();
			}
		}
		await resize();
		await capture();
		await send("Page.navigate", { url });
		// The navigate reply can arrive before the page attaches to the renderer.
		await Promise.race([firstPage.promise, delay(250, undefined, { ref: false })]);
		ensureCurrent();
		cdp.onClose(onExit);
		dev?.child.once("exit", onExit);
		frame.image = "";
		return {
			close,
			waitForChange,
			async frame(version: number) {
				ensureCurrent();
				if (lastRead === undefined) await capture();
				lastRead = performance.now();
				const joining = version < 0 || !frame.image;
				if (!pending && (joining || sampledAt === undefined || lastRead - sampledAt >= 200)) {
					const immediate = joining || sampledAt === undefined || version === frame.version;
					const reading = updateInfo()
						.catch(() => {
							// The last label stays valid for the existing picture. Retry on a later sample.
							if (pending === reading) sampledAt = performance.now();
						})
						.finally(() => {
							if (pending === reading) pending = undefined;
						});
					pending = reading;
					// A busy page can keep drawing while its main thread is unable to answer.
					if (immediate) await Promise.race([reading, delay(30, undefined, { ref: false })]);
				}
				ensureCurrent();
				if (!frame.image) await initialPicture();
				frame.error =
					overlay ||
					problem ||
					(failedModule ? "The latest update failed. Preview may still show an older version." : "");
				return { ...frame, image: frame.version === version ? "" : frame.image };
			},
			async input(input: PreviewAction) {
				ensureCurrent();
				if (input.action !== "fit" && "viewportId" in input && input.viewportId !== frame.viewportId)
					throw new StaleInput(409, "The preview changed. Check the current view before sending input.");
				switch (input.action) {
					case "reload":
						await send("Page.navigate", { url });
						break;
					case "desktop":
					case "phone":
						frame.viewport = input.action;
						frame.viewportId = nextVersion();
						await resize();
						break;
					case "fit":
						// Delayed observations must not override another view or a newly opened app.
						if (
							frame.viewport !== "desktop" ||
							input.viewportId !== frame.viewportId ||
							(input.width === frame.width && input.height === frame.height)
						)
							return;
						desktop = { width: input.width, height: input.height };
						await resize();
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
							deltaX: input.deltaX ?? 0,
							deltaY: input.delta,
						});
						break;
					case "text":
						await send("Input.insertText", { text: input.text });
						break;
					case "key":
						await cdp.pressKey(input.key);
						break;
				}
				if (input.action !== "scroll") {
					++sample;
					pending = undefined;
					sampledAt = undefined;
				}
				notify();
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
		assigned: () => boolean;
		viewer: ReturnType<typeof openViewer>;
		timer?: ReturnType<typeof setTimeout>;
		entry?: string;
		root: string;
		machine?: string;
	};
	const reloads = previewReloads();
	const sessions = new Map<string, Session>();
	const pending = new Set<{ id: string }>();
	const closing = new Map<string, Promise<void>>();
	let version = randomInt(1, 2 ** 48);
	const nextVersion = () => ++version;
	async function lookup(id: string, req?: ApiRequest["req"]) {
		const request = { id };
		pending.add(request);
		try {
			const input = req ? parseSchema(PreviewActionSchema, await readJsonBody(req, 24000)) : undefined;
			const stopped = closing.get(id);
			if (stopped) await stopped;
			const chat = await db.getChannel(id);
			const agent = chat && (await db.getAgent(chat.agentId, id));
			return { input, chat, agent, request };
		} catch (error) {
			pending.delete(request);
			throw error;
		}
	}
	async function stop(id: string) {
		for (const item of pending) if (item.id === id) pending.delete(item);
		const active = sessions.get(id);
		if (!active) return closing.get(id);
		sessions.delete(id);
		clearTimeout(active.timer);
		const stopped = active.viewer
			.then(
				(viewer) => viewer.close(),
				() => {},
			)
			.finally(() => closing.delete(id));
		closing.set(id, stopped);
		return stopped;
	}
	function launch(id: string, root: string, machine: string | undefined, input: Launch) {
		if (sessions.has(id)) throw new HttpError(409, "Stop the running preview first.");
		if (sessions.size + closing.size >= 3) throw new HttpError(409, "Stop an unused preview first.");
		const port = input.action === "forward" ? input.port : undefined;
		const forward = port !== undefined ? portForwards(db)?.get(port) : undefined;
		if (port !== undefined && (!forward || forward.machine !== machine)) throw expired();
		if (input.action === "start" && machine) throw new HttpError(400, "Choose a forwarded project port.");
		const assigned = (): boolean =>
			sessions.get(id) === session && (port === undefined || portForwards(db)?.get(port) === forward);
		const onExit = () => {
			if (sessions.get(id) === session) void stop(id);
		};
		const session: Session = {
			assigned,
			root,
			...(machine !== undefined && { machine }),
			...(input.action === "start" && { shareId: randomUUID(), entry: input.entry }),
			viewer: openViewer(db, root, input, nextVersion, assigned, onExit, reloads),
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
			if (!(error instanceof StaleInput) && sessions.get(id) === session) await stop(id);
			throw error;
		}
	}
	return {
		stop,
		settleWrite: reloads.settleWrite,
		shareId: (channel: string) => sessions.get(channel)?.shareId,
		async sharedView(
			channel: string,
			shareId: string,
			version: number,
			authorize: () => Promise<void>,
			input?: PreviewInput,
			watch?: ApiRequest["res"],
		) {
			const session = sessions.get(channel);
			if (!session || session.shareId !== shareId) throw expired();
			const checkAccess = async () => {
				const chat = await db.getChannel(channel);
				const agent = chat && (await db.getAgent(chat.agentId, channel));
				await authorize();
				if (sessions.get(channel) !== session) throw expired();
				if (!agent || agent.workspaceDir !== session.root || agent.projectMachine) {
					await stop(channel);
					throw expired();
				}
			};
			const viewer = await session.viewer;
			// Loading the browser can outlast an invitation. Recheck before work and after each workspace lookup.
			await authorize();
			await checkAccess();
			if (input) {
				await viewer.input(input);
				return { ok: true };
			}
			if (watch) await viewer.waitForChange(version, watch);
			const frame = await viewer.frame(version);
			await checkAccess();
			return { ...frame, error: "" };
		},
		async open(id: string, entry: string) {
			const { chat, agent, request } = await lookup(id);
			if (!pending.delete(request)) throw expired();
			if (
				!agent ||
				agent.projectMachine ||
				chat?.startedBy !== "user" ||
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
			pending.clear();
			await Promise.all([...closing.values(), ...Array.from(sessions.keys(), stop)]);
		},
		async handle({ req, res, method, url }: ApiRequest & { device?: string }, id: string, device?: string) {
			if (method !== "POST" && method !== "GET") throw expired();
			const version = Number(url.searchParams.get("version") ?? -1);
			if (method === "GET" && version >= 0 && url.searchParams.get("wait") === "1") {
				const watching = sessions.get(id);
				if (!watching) throw expired();
				await (await watching.viewer).waitForChange(version, res);
				if (res.destroyed) return;
				if (sessions.get(id) !== watching) throw expired();
			}
			const { agent, input, request } = await lookup(id, method === "POST" ? req : undefined);
			if (!pending.delete(request) || !agent) throw expired();
			if (device && input?.action === "fit")
				throw new HttpError(403, "Only the host can fit a preview to its panel.");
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
			if (
				session &&
				(session.root !== agent.workspaceDir || session.machine !== agent.projectMachine || !session.assigned())
			) {
				await stop(id);
				session = undefined;
			}
			if (!input && url.searchParams.has("active")) {
				sendJson(res, 200, { active: !!session });
				return;
			}
			if (!session) throw expired();
			await withViewer(id, session, async (viewer) => {
				if (input) {
					await viewer.input(input);
					sendJson(res, 200, { ok: true });
				} else sendJson(res, 200, await viewer.frame(version));
			});
		},
	};
}
