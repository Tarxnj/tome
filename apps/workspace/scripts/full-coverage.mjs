import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { build } from "vite";
import { createInstrumenter } from "@vitest/istanbul-lib-instrument";
import { createSourceMapStore } from "@vitest/istanbul-lib-source-maps";
import coverage from "istanbul-lib-coverage";
const { createCoverageMap } = coverage;

const root = resolve("web");
const inBrowser = (file) =>
	file === "web/public/phone-worker.js" || file.startsWith("web/src/") || /^plugins\/[^/]+\/web\//.test(file);
const inShared = (file) => file.startsWith("src/contracts/") || /^plugins\/[^/]+\/[^/]+\.ts$/.test(file);
const relativeFile = (file) => relative(process.cwd(), file).replaceAll("\\", "/");
const output = resolve("coverage/full");
const scratch = mkdtempSync(join(tmpdir(), "tome-coverage-"));
const childHook = new URL("./worker-coverage.mjs", import.meta.url);
const initial = {};
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
try {
	await build({
		root,
		logLevel: "error",
		build: { sourcemap: "hidden", outDir: join(scratch, "dist") },
		plugins: [
			{
				name: "measure-browser",
				enforce: "post",
				transform(code, id) {
					if (!inBrowser(relativeFile(id)) || !/\.tsx?$/.test(id)) return;
					const instrument = createInstrumenter({
						esModules: true,
						produceSourceMap: true,
						coverageGlobalScope: "globalThis",
						coverageGlobalScopeFunc: false,
					});
					const body = instrument.instrumentSync(code, id, this.getCombinedSourcemap());
					initial[id] = instrument.lastFileCoverage();
					return { code: body, map: instrument.lastSourceMap() };
				},
			},
		],
	});
	execFileSync(
		process.execPath,
		[
			"../../node_modules/vitest/vitest.mjs",
			"run",
			"--coverage",
			"--coverage.reporter=json",
			`--coverage.reportsDirectory=${output}`,
			"--maxWorkers=4",
		],
		{
			stdio: "inherit",
			env: {
				...process.env,
				TOME_TEST_COVERAGE: scratch,
				NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${childHook.href}`,
			},
		},
	);
	const instrumented = createCoverageMap(initial);
	const snapshots = readdirSync(scratch).filter((name) => name.endsWith(".json"));
	for (const name of snapshots) {
		const files = read(join(scratch, name));
		if (name.endsWith(".page.json")) {
			for (const file of Object.keys(files)) {
				if (!Object.hasOwn(initial, file)) throw new Error(`Unknown browser coverage source: ${file}`);
				files[file] = { ...initial[file], ...files[file] };
			}
		}
		instrumented.merge(files);
	}
	const mapped = await createSourceMapStore().transformCoverage(instrumented);
	const host = createCoverageMap(read(join(output, "coverage-final.json")));
	const lines = {};
	for (const report of [host, mapped]) {
		for (const file of report.files()) {
			lines[file] ??= {};
			const values = lines[file];
			for (const [line, hits] of Object.entries(report.fileCoverageFor(file).getLineCoverage())) {
				values[line] = Math.max(values[line] ?? 0, hits);
			}
		}
	}
	for (const entry of [
		"web/src/workspace-shell.tsx",
		"web/src/offline.ts",
		"plugins/agents/web/new-profile.tsx",
		"src/workers/session-worker.ts",
	]) {
		if (!Object.values(lines[resolve(entry)] ?? {}).some(Boolean)) throw new Error(`Missing coverage for ${entry}`);
	}
	writeFileSync(join(output, "lines.json"), JSON.stringify(lines, null, 2));
	for (const [label, include] of [
		["Browser", inBrowser],
		[
			"Host",
			(file) =>
				file === "cli.ts" || (file.startsWith("src/") && !inShared(file)) || /^plugins\/[^/]+\/server\//.test(file),
		],
		["Shared", inShared],
		["Tokens", (file) => file.startsWith("tokens/src/")],
		["Overall", () => true],
	]) {
		const hits = Object.entries(lines)
			.filter(([file]) => include(relativeFile(file)))
			.flatMap(([, entries]) => Object.values(entries));
		if (!hits.length) throw new Error(`Missing coverage for ${label}`);
		const covered = hits.filter(Boolean).length;
		const percent = Math.floor((10_000 * covered) / hits.length) / 100;
		console.log(label, `${covered}/${hits.length}`, `${percent.toFixed(2)}% lines`);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
