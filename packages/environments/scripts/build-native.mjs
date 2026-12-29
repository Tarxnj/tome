import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist", "native");
const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => !["--host", "--optional"].includes(arg))) throw new Error("Expected --host or --optional.");
const go = spawnSync("go", ["version"], { encoding: "utf8", env: { ...process.env, GOTOOLCHAIN: "local" } });
const version = go.stdout?.match(/\bgo(\d+)\.(\d+)(?:\.|\s)/);
const unsupported = version && (Number(version[1]) < 1 || (Number(version[1]) === 1 && Number(version[2]) < 24));
if (go.error?.code === "ENOENT" || unsupported) {
	if (!args.has("--optional")) throw new Error("Go 1.24 or newer is required.");
	rmSync(output, { recursive: true, force: true });
	process.stdout.write(
		"Native SSH worker not built. Run npm run build:native -w @tome/environments with Go 1.24 or newer.\n",
	);
	process.exit(0);
}
if (go.error || go.status !== 0) throw go.error ?? new Error(go.stderr || "Go 1.24 or newer is required.");
const targets = args.has("--host")
	? [[process.platform === "win32" ? "windows" : process.platform, process.arch === "x64" ? "amd64" : process.arch]]
	: [
			...["linux", "darwin", "windows"].flatMap((platform) => ["amd64", "arm64"].map((arch) => [platform, arch])),
			["android", "arm64"],
		];
mkdirSync(dirname(output), { recursive: true });
const staging = mkdtempSync(join(dirname(output), ".native-"));
const previous = `${staging}.previous`;
try {
	const artifacts = [];
	for (const [platform, arch] of targets) {
		const file = `tome-worker-${platform}-${arch}${platform === "windows" ? ".exe" : ""}`;
		const destination = join(staging, file);
		const result = spawnSync(
			"go",
			["build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w -buildid=", "-o", destination, "."],
			{
				cwd: join(root, "native"),
				stdio: "inherit",
				env: {
					...process.env,
					GOOS: platform,
					GOARCH: arch,
					CGO_ENABLED: "0",
					GOTOOLCHAIN: "local",
					GOPROXY: "off",
					GOSUMDB: "off",
				},
			},
		);
		if (result.error) throw result.error;
		if (result.status !== 0) throw new Error(`Native worker build failed for ${platform}/${arch}.`);
		const bytes = readFileSync(destination);
		artifacts.push({
			platform,
			arch,
			file,
			sha256: createHash("sha256").update(bytes).digest("hex"),
			bytes: bytes.byteLength,
		});
	}
	writeFileSync(
		join(staging, "manifest.json"),
		`${JSON.stringify({ format: 1, protocol: 1, artifacts }, null, "\t")}\n`,
	);
	// Change every target and its manifest together, including a switch to just the local worker.
	if (existsSync(output)) renameSync(output, previous);
	try {
		renameSync(staging, output);
	} catch (error) {
		if (existsSync(previous)) renameSync(previous, output);
		throw error;
	}
	rmSync(previous, { recursive: true, force: true });
	process.stdout.write(
		`Built ${artifacts.length} verified SSH worker artifacts in packages/environments/dist/native.\n`,
	);
} finally {
	rmSync(staging, { recursive: true, force: true });
}
