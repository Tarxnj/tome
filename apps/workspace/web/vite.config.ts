import { build as bundle } from "esbuild";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { compressAsset } from "@tome/kit/compression";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Keep HTML entries under Vite's canonical root even when Windows uses a short installation path.
const root = realpathSync.native(import.meta.dirname);
const serverPort = process.env.TOME_PORT ?? "4188";

export default defineConfig({
	root,
	plugins: [
		{
			name: "offline-shell-revision",
			configureServer(server) {
				server.middlewares.use((request, _response, next) => {
					if (request.url === "/offline.js") request.url = "/src/offline.ts";
					next();
				});
			},
			async writeBundle({ dir }) {
				if (!dir) return;
				// The cached page must reconnect without fetching any application chunks.
				await bundle({
					entryPoints: [resolve(root, "src/offline.ts")],
					bundle: true,
					platform: "browser",
					outfile: resolve(dir, "offline.js"),
					charset: "utf8",
					minify: true,
					target: "es2022",
				});
				const integrity: Record<string, string> = {};
				for (const name of ["offline.html", "offline.css", "offline.js", "tome-icon.png"]) {
					const digest = createHash("sha256")
						.update(readFileSync(resolve(dir, name)))
						.digest("base64");
					integrity[`/${name}`] = `sha256-${digest}`;
				}
				const worker = resolve(dir, "phone-worker.js");
				// Notification images can bypass the shell cache and hold up delivery on a slow network.
				const icon = readFileSync(resolve(dir, "tome-icon.png"), "base64");
				const body = readFileSync(worker, "utf8")
					.replace("const shellIntegrity = {};", `const shellIntegrity = ${JSON.stringify(integrity)};`)
					.replace(
						'const notificationIcon = "/tome-icon.png";',
						`const notificationIcon = "data:image/png;base64,${icon}";`,
					);
				// A worker-only upgrade must not overwrite the previous worker's offline cache while installing.
				const hash = createHash("sha256").update(body);
				writeFileSync(
					worker,
					body.replace(
						'const shellRevision = "development";',
						`const shellRevision = "${hash.digest("hex").slice(0, 20)}";`,
					),
				);
			},
		},
		tailwindcss(),
		react(),
		{
			name: "lazy-renderer-assets",
			apply: "build",
			enforce: "pre",
			async transform(code, id) {
				// Cache the parser and C++ preprocessor separately without splitting the app shell.
				if (id.endsWith("/parse5/dist/index.js") || id.endsWith("/@shikijs/langs/dist/cpp-macro.mjs")) {
					this.emitFile({ type: "chunk", id, preserveSignature: false });
				}
				if (id.endsWith("/@shikijs/langs/dist/cpp.mjs")) {
					// Let the minifier remove the nested JSON string escapes.
					return code.replace(/JSON\.parse\((".+")\)/, (_, data) => JSON.parse(data));
				}
				// This grammar is pure data. Keep its lazy loader and skip compiling 790 KB of JS.
				const load = 'import("@shikijs/langs/emacs-lisp")';
				if (!id.includes("/shiki/dist/") || !code.includes(load)) return;
				const file = await this.resolve("@shikijs/langs/emacs-lisp", id);
				if (!file) return;
				const grammar = await import(pathToFileURL(file.id).href);
				const source = JSON.stringify({ default: grammar.default });
				const ref = this.emitFile({ type: "asset", name: "emacs-lisp.json", source });
				return code.replace(
					load,
					`fetch(import.meta.ROLLUP_FILE_URL_${ref}).then(r => {if (!r.ok) throw new Error(r.statusText); return r.json()})`,
				);
			},
		},
		{
			name: "precompress-assets",
			apply: "build",
			async writeBundle({ dir }, bundle) {
				if (!dir) return;
				// Vite rewrites preload imports after generateBundle. Compress the final bytes.
				for (const file of Object.values(bundle)) {
					if (!/^assets\/.*\.(js|css|json)$/.test(file.fileName)) continue;
					const path = resolve(dir, file.fileName);
					const body = readFileSync(path);
					if (body.length < 1536) continue;
					const { br, gzip } = await compressAsset(body);
					writeFileSync(`${path}.br`, br);
					writeFileSync(`${path}.gz`, gzip);
				}
			},
		},
	],
	resolve: {
		alias: {
			"@": resolve(root, "src"),
		},
	},
	server: {
		host: "127.0.0.1",
		port: 5173,
		proxy: {
			"/api": `http://127.0.0.1:${serverPort}`,
			"/.well-known": `http://127.0.0.1:${serverPort}`,
			"/ws": {
				target: `ws://127.0.0.1:${serverPort}`,
				ws: true,
			},
		},
	},
	build: {
		outDir: "dist",
		reportCompressedSize: false,
		rolldownOptions: {
			input: { main: resolve(root, "index.html"), guest: resolve(root, "guest.html") },
		},
		emptyOutDir: true,
		sourcemap: false,
	},
});
