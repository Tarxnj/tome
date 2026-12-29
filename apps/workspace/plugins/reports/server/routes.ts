import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, safeDecodeParam, sendJson } from "@tome/kit/http";
import {
	EditReportSchema,
	ReportDefinitionSchema,
	RunReportSchema,
	type ReportDefinition,
	type ReportSnapshot,
} from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { evaluateReport, reportInput } from "./evaluate.js";
import {
	definitionFor,
	deleteReport,
	latestSnapshot,
	prepareReports,
	recordReport,
	reportDetail,
	reports,
} from "./store.js";

type ReportInput = Awaited<ReturnType<typeof reportInput>>;
type Refresh = Map<string, ReportInput>;

export const reportsApp: AppExtension = {
	name: "saved-reports",
	async start(context) {
		const db = context.db.sqlite;
		await prepareReports(db);
		const stop = new AbortController();
		const { signal } = stop;
		let workers = 0;
		async function compute(definition: ReportDefinition, input: ReportInput) {
			if (workers >= 3) throw new HttpError(429, "Reports are busy. Try again.");
			workers++;
			try {
				return await evaluateReport(definition.code, input, signal);
			} finally {
				workers--;
			}
		}
		async function run(id: string, trigger: number | Refresh) {
			const { definition, revision, fingerprint, serial } = await definitionFor(db, id);
			const automatic = typeof trigger !== "number";
			if (!automatic && revision !== trigger) throw new HttpError(409, "Refresh the report before running it.");
			if (automatic && !definition.automatic) return;
			let input: ReportInput | undefined, snapshot: ReportSnapshot;
			try {
				const key = JSON.stringify([definition.profileId, definition.days, definition.contains]);
				const cached = automatic ? trigger.get(key) : undefined;
				input = cached ?? (await reportInput(context, definition));
				if (automatic) {
					trigger.set(key, input);
					if (fingerprint === input.fingerprint) return;
				}
				snapshot = await compute(definition, input);
			} catch (failure) {
				if (!signal.aborted && failure instanceof HttpError) {
					await db.run(
						`UPDATE tome_app_reports SET error=?,fingerprint=? WHERE id=? AND revision=? AND ${latestSnapshot} IS ?`,
						failure.message,
						failure.status === 400 && input ? input.fingerprint : "",
						id,
						revision,
						serial,
					);
				}
				throw failure;
			}
			return recordReport(db, { kind: "run", id, revision, serial }, definition, input.fingerprint, snapshot);
		}
		let timer: NodeJS.Timeout | undefined;
		let pending: Promise<void> | undefined;
		let dirty = false;
		async function refresh() {
			const ids = await db.all<{ id: string }>(
				"SELECT id FROM tome_app_reports WHERE json_extract(definition,'$.automatic')=1",
			);
			const inputs: Refresh = new Map();
			for (const { id } of ids) {
				if (signal.aborted) break;
				try {
					await run(id, inputs);
				} catch (error) {
					if (!(error instanceof HttpError)) throw error;
					if (error.status === 409) dirty = true;
				}
			}
		}
		function schedule() {
			dirty = true;
			if (pending || timer || signal.aborted) return;
			timer = setTimeout(() => {
				timer = undefined;
				dirty = false;
				pending = refresh()
					.catch(() => process.emitWarning("Automatic reports could not refresh."))
					.finally(() => {
						pending = undefined;
						if (dirty) schedule();
					});
			}, 600);
			timer.unref();
		}
		const unsubscribe = context.events.observe((event) => {
			if (
				[
					"channel.updated",
					"channel.deleted",
					"agents.updated",
					"stream.end",
					"approval.pending",
					"approval.decided",
				].includes(event.type)
			)
				schedule();
		});
		const clock = setInterval(schedule, 60 * 60 * 1000);
		clock.unref();
		schedule();
		return {
			async close() {
				unsubscribe();
				clearInterval(clock);
				clearTimeout(timer);
				stop.abort();
				await pending;
			},
			async handle(request) {
				const { req, res, url, method } = request;
				const match = /^\/api\/reports(?:\/([^/]+)(\/run)?)?$/.exec(url.pathname);
				if (!match) return false;
				if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage reports on the host.");
				const id = match[1] && safeDecodeParam(match[1]);
				if (id === "preview" && (method !== "POST" || match[2]))
					throw new HttpError(405, "Preview takes a new report definition.");
				if (method === "GET" && !id) {
					const profile = url.searchParams.get("profile");
					if (!profile) throw new HttpError(400, "Select a profile.");
					sendJson(res, 200, await reports(db, profile));
				} else if (method === "GET" && id && !match[2]) {
					const read = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
					sendJson(res, 200, await read((tx) => reportDetail(tx, id)));
				} else if (method === "POST" && id && match[2]) {
					const { revision } = parseSchema(RunReportSchema, await readJsonBody(req, 512));
					sendJson(res, 200, await run(id, revision));
				} else if (method === "DELETE" && id && !match[2]) {
					const { revision } = parseSchema(RunReportSchema, {
						revision: Number(url.searchParams.get("revision")),
					});
					await deleteReport(db, id, revision);
					sendJson(res, 200, { ok: true });
				} else if ((method === "POST" && (!id || id === "preview")) || (method === "PUT" && id && !match[2])) {
					const body = await readJsonBody(req, 100 * 1024);
					const edit = method === "PUT" ? parseSchema(EditReportSchema, body) : undefined;
					const definition = edit?.definition ?? parseSchema(ReportDefinitionSchema, body);
					definition.name = definition.name.trim();
					definition.contains = definition.contains.trim();
					const input = await reportInput(context, definition);
					const snapshot = await compute(definition, input);
					if (id === "preview") sendJson(res, 200, snapshot);
					else
						sendJson(
							res,
							edit ? 200 : 201,
							await recordReport(
								db,
								edit && id ? { kind: "edit", id, revision: edit.revision } : { kind: "create" },
								definition,
								input.fingerprint,
								snapshot,
							),
						);
				} else throw new HttpError(405, "Unsupported report operation.");
				return true;
			},
		};
	},
};
