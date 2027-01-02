import { EventEmitter, once } from "node:events";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { WorkspaceReportSchema, type WorkspaceReport } from "@tome/shared";
import type { AppContext, HostRequest } from "../../../src/extensions/app-registry.js";

type Views = AppContext["runtime"]["views"];

// An acknowledgement belongs to the exact set of controls the desktop received.
// A newly opened tab cannot hide an earlier render failure in the same revision.
export class WorkspaceReports {
	readonly #reports = new Map<string, WorkspaceReport>();
	readonly #received = new EventEmitter();

	async receive({ req, res, device }: HostRequest, runtime: AppContext["runtime"]) {
		if (device !== undefined) throw new HttpError(403, "Only the local desktop can report workspace status.");
		const report = parseSchema(WorkspaceReportSchema, await readJsonBody(req, 1024));
		const { workspaces, revision } = runtime.views;
		if (report.revision !== revision || !workspaces?.some((view) => view.name === report.name))
			throw new HttpError(409, "The workspace changed.");
		for (const [name, item] of this.#reports) if (item.revision !== revision) this.#reports.delete(name);
		if (this.#reports.get(report.name)?.state !== "failed" || report.state === "failed") {
			this.#reports.set(report.name, report);
			this.#received.emit(`view:${report.name}`);
		}
		sendJson(res, 200, { ok: true });
	}

	read(views: Views, name: string) {
		if (!views.workspaces?.some((view) => view.name === name)) return;
		const report = this.#reports.get(name);
		if (report?.revision !== views.revision) return { state: "pending" } as const;
		const { name: _, revision: __, ...check } = report;
		return check;
	}

	async inspect(views: Views, name: string, signal: AbortSignal) {
		const current = this.read(views, name);
		if (current?.state !== "pending") return current;
		const deadline = AbortSignal.timeout(1500);
		try {
			await once(this.#received, `view:${name}`, { signal: AbortSignal.any([signal, deadline]) });
		} catch (error) {
			signal.throwIfAborted();
			if (!deadline.aborted) throw error;
		}
		return this.read(views, name);
	}
}
