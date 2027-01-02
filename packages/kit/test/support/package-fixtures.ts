import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { onTestFinished } from "vitest";

const exec = promisify(execFile);

export async function packageDirectory() {
	const root = await mkdtemp(join(tmpdir(), "tome-package-"));
	onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
	return root;
}

type FixturePackage = {
	name: string;
	version: string;
	files: Record<string, string>;
	dependencies?: Record<string, string>;
	scripts?: Record<string, string>;
	tome?: { apiVersion: 1; entry: string } | { apiVersion: 1; plugins: Record<string, string> };
};

/** A local registry with real tarballs. No external registry is used by these tests. */
export async function packageRegistry(packages: FixturePackage[]) {
	const root = await packageDirectory();
	const archives = new Map<string, Buffer>();
	const manifests = new Map<string, object>();
	const requested: string[] = [];
	const authorization: (string | undefined)[] = [];
	const server = createServer((request, response) => {
		const path = decodeURIComponent((request.url ?? "").slice(1));
		requested.push(path);
		authorization.push(request.headers.authorization);
		const archive = archives.get(path);
		const manifest = manifests.get(path);
		if (archive) {
			response.setHeader("content-type", "application/octet-stream");
			response.end(archive);
		} else if (manifest) {
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify(manifest));
		} else {
			response.statusCode = 404;
			response.end("unknown fixture");
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	onTestFinished(
		() =>
			new Promise<void>((resolve, reject) => {
				server.closeAllConnections();
				server.close((error) => (error ? reject(error) : resolve()));
			}),
	);
	const address = server.address();
	if (!address || typeof address === "string") throw Error("Missing fixture listener");
	const registry = `http://127.0.0.1:${address.port}/`;
	for (const [index, { files, ...manifest }] of packages.entries()) {
		const folder = join(root, String(index));
		const path = join(folder, "package");
		await mkdir(path, { recursive: true });
		await writeFile(join(path, "package.json"), JSON.stringify(manifest));
		for (const [name, source] of Object.entries(files)) {
			await mkdir(dirname(join(path, name)), { recursive: true });
			await writeFile(join(path, name), source);
		}
		const archive = join(folder, "package.tgz");
		await exec("tar", ["-czf", archive, "-C", folder, "package"]);
		const bytes = await readFile(archive);
		const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		const key = `${manifest.name}/-/${manifest.version}.tgz`;
		archives.set(key, bytes);
		const version = { ...manifest, dist: { tarball: `${registry}${key}`, integrity } };
		manifests.set(manifest.name, {
			name: manifest.name,
			"dist-tags": { latest: manifest.version },
			versions: { [manifest.version]: version },
		});
	}
	return { registry, requested, authorization, archives, manifests };
}

export async function packageRepository(
	options: { source?: string; manifest?: object; extra?: Record<string, string> } = {},
) {
	const root = await packageDirectory();
	const repo = join(root, "repo");
	await mkdir(repo);
	const manifest = {
		name: "fixture-plugin",
		version: "1.0.0",
		tome: { apiVersion: 1, entry: "plugin.mjs" },
		...options.manifest,
	};
	await writeFile(join(repo, "package.json"), JSON.stringify(manifest));
	await writeFile(
		join(repo, "package-lock.json"),
		JSON.stringify({
			name: manifest.name,
			version: manifest.version,
			lockfileVersion: 3,
			packages: { "": { name: manifest.name, version: manifest.version } },
		}),
	);
	await writeFile(join(repo, "plugin.mjs"), options.source ?? 'export default { name: "fixture-plugin" };');
	for (const [name, source] of Object.entries(options.extra ?? {})) {
		await mkdir(dirname(join(repo, name)), { recursive: true });
		await writeFile(join(repo, name), source);
	}
	const git = (args: string[]) => exec("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: repo });
	await git(["init", "--template=", "."]);
	await git(["config", "user.name", "Fixture"]);
	await git(["config", "user.email", "fixture@localhost"]);
	await git(["add", "."]);
	await git(["commit", "-m", "fixture"]);
	const { stdout } = await git(["rev-parse", "HEAD"]);
	return { root, repo, commit: stdout.trim(), git };
}
