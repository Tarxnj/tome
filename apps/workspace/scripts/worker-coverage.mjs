import { renameSync, writeFileSync } from "node:fs";
import { register, registerHooks } from "node:module";
import { join } from "node:path";
import { isMainThread } from "node:worker_threads";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url).href;
const worker = process.execArgv.includes("tsx") || process.execArgv.includes(import.meta.resolve("tsx"));
const { createInstrumenter } = worker || !isMainThread ? await import("@vitest/istanbul-lib-instrument") : {};

if (isMainThread && worker) {
	await import("tsx");
	// Match tsx's switch to synchronous hooks so coverage sees the compiled module and its source map.
	const [major, minor, patch] = process.versions.node.split(".").map(Number);
	const sync =
		major >= 26 ||
		(major === 25 && minor >= 1) ||
		(major === 24 && (minor > 11 || (minor === 11 && patch >= 1))) ||
		(major === 22 && (minor > 22 || (minor === 22 && patch >= 3)));
	if (sync) registerHooks({ load: (url, context, next) => instrument(url, next(url, context)) });
	else register(import.meta.url);
	process.on("exit", () => {
		if (globalThis.__coverage__) {
			const path = join(process.env.TOME_TEST_COVERAGE, `${process.pid}.json`);
			const pending = `${path}.tmp`;
			writeFileSync(pending, JSON.stringify(globalThis.__coverage__));
			renameSync(pending, path);
		}
	});
}

export async function load(url, context, next) {
	return instrument(url, await next(url, context));
}

function instrument(url, loaded) {
	if (!url.startsWith(root) || !/^(cli\.ts|(src|plugins\/[^/]+\/server)\/.*\.ts)$/.test(url.slice(root.length)))
		return loaded;
	const source = loaded.source.toString();
	const encoded = source.match(/sourceMappingURL=data:application\/json[^,]*,([^\s]+)/)?.[1];
	if (!encoded) throw new Error(`Worker source map missing for ${url}`);
	const map = JSON.parse(Buffer.from(encoded, "base64").toString());
	const instrumenter = createInstrumenter({ esModules: true });
	return { ...loaded, source: instrumenter.instrumentSync(source, fileURLToPath(url), map) };
}
