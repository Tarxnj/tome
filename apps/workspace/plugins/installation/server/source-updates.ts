import { setTimeout as delay } from "node:timers/promises";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { SourceUpdateActionSchema, type SourceUpdateStatus } from "@tome/shared";
import { appRoot } from "../../../src/app-paths.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { BuildFailure } from "./build.js";
import { checkSourceUpdate, installApp, installPaths, SourceChanged } from "./install.js";

const checkInterval = 6 * 60 * 60 * 1000;

export function sourceUpdates(ready: () => Promise<boolean>, restart: () => Promise<void>): AppExtension {
	return {
		name: "source-updates",
		start() {
			const paths = installPaths();
			let status: SourceUpdateStatus = { state: "idle" };
			let pending: { stop: AbortController; done: Promise<void> } | undefined;
			let nextCheck = 0;

			function start(run: (signal: AbortSignal) => Promise<void>) {
				const stop = new AbortController();
				const done = run(stop.signal).finally(() => {
					pending = undefined;
				});
				pending = { stop, done };
			}
			async function check(signal: AbortSignal) {
				status = { state: "checking" };
				nextCheck = Date.now() + checkInterval;
				try {
					const offer = await checkSourceUpdate(paths, appRoot, signal);
					status = { ...offer, state: offer.installed === offer.latest ? "current" : "available" };
				} catch {
					status = { state: "failed", reason: "check" };
				}
			}
			function install(commit: string) {
				if (status.state !== "available" || status.latest !== commit)
					throw new HttpError(409, "Check for updates again before installing.");
				const offer = status;
				start(async (signal) => {
					const whenIdle = async () => {
						signal.throwIfAborted();
						while (!(await ready())) {
							status = { ...offer, state: "waiting" };
							await delay(1000, undefined, { signal });
						}
						signal.throwIfAborted();
					};
					try {
						status = { ...offer, state: "waiting" };
						await whenIdle();
						status = { ...offer, state: "fetching" };
						await installApp(paths, appRoot, undefined, undefined, {
							...offer,
							signal,
							building() {
								status = { ...offer, state: "building" };
							},
							beforeActivate: whenIdle,
						});
					} catch (error) {
						status = signal.aborted
							? offer
							: {
									state: "failed",
									reason: error instanceof SourceChanged ? "changed" : "install",
									...(error instanceof BuildFailure && error.log && { log: error.log }),
								};
						return;
					}
					if (signal.aborted) return;
					status = { ...offer, state: "restarting" };
					// Host shutdown drains this plugin, so it cannot be part of the pending build.
					setImmediate(() => {
						if (signal.aborted) return;
						void restart().catch(() => {
							status = { state: "failed", reason: "restart" };
						});
					});
				});
			}
			return {
				async handle({ method, url, req, res, device }) {
					if (url.pathname !== "/api/installation/updates" || (method !== "GET" && method !== "POST"))
						return false;
					if (device) throw new HttpError(403, "Manage the app on the host.");
					if (method === "POST") {
						const action = parseSchema(SourceUpdateActionSchema, await readJsonBody(req, 1024));
						if (action.action === "poll") {
							if (
								!pending &&
								(status.state === "idle" ||
									status.state === "current" ||
									status.state === "available" ||
									(status.state === "failed" && status.reason === "check")) &&
								Date.now() >= nextCheck
							)
								start(check);
						} else if (action.action === "cancel") {
							if (!pending || status.state === "checking" || status.state === "restarting")
								throw new HttpError(409, "No update to cancel.");
							pending.stop.abort();
							await pending.done;
						} else {
							if (pending || status.state === "restarting")
								throw new HttpError(409, "An update is already in progress.");
							if (action.action === "install") install(action.commit);
							else start(check);
						}
					}
					sendJson(res, method === "POST" && pending ? 202 : 200, status);
					return true;
				},
				async close() {
					pending?.stop.abort();
					await pending?.done;
				},
			};
		},
	};
}
