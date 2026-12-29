import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bundleHost } from "./desktop-host.ts";

const version = process.argv[2];
const feed = URL.parse(process.env.TOME_UPDATE_FEED ?? "");
const pubkey = process.env.TOME_UPDATE_PUBKEY?.trim();
const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch];
const formats = {
	linux: { id: "linux", bundle: "appimage", directory: "appimage", extension: ".AppImage", icon: "png" },
	darwin: { id: "darwin", bundle: "app", directory: "macos", extension: ".app.tar.gz", icon: "icns" },
	win32: { id: "windows", bundle: "nsis", directory: "nsis", extension: "-setup.exe", icon: "ico" },
};
const format = formats[process.platform];
if (!format || !arch) throw new Error("Use a native x64 or arm64 Linux, macOS or Windows builder.");
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Specify a release version such as 1.0.1.");
if (
	feed?.protocol !== "https:" ||
	feed.username ||
	feed.password ||
	feed.search ||
	feed.hash ||
	!feed.pathname.endsWith("/latest.json")
)
	throw new Error("Set TOME_UPDATE_FEED to an HTTPS address ending in /latest.json.");
if (!pubkey || !process.env.TAURI_SIGNING_PRIVATE_KEY)
	throw new Error("Supply TOME_UPDATE_PUBKEY and TAURI_SIGNING_PRIVATE_KEY in the release environment.");

const desktop = resolve(import.meta.dirname, "../desktop");
const root = resolve(desktop, "../../..");
const target = resolve(desktop, process.env.CARGO_TARGET_DIR ?? "src-tauri/target");
const folder = join(target, "release/bundle", format.directory);
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const platform = `${format.id}-${arch}`;
process.umask(0o022);
const assets = mkdtempSync(join(tmpdir(), "tome-assets-"));
try {
	const icon = join(assets, `icon.${format.icon}`);
	const notices = join(assets, "THIRD_PARTY_NOTICES.txt");
	const original = "../../THIRD_PARTY_NOTICES.txt";
	writeFileSync(icon, readFileSync(join(desktop, `src-tauri/icons/icon.${format.icon}`)), { mode: 0o644, flag: "wx" });
	writeFileSync(notices, readFileSync(join(desktop, "src-tauri", original)), { mode: 0o644, flag: "wx" });
	const host = join(assets, "host");
	await bundleHost({ root, destination: host, version, commit });
	const config = {
		version,
		plugins: { updater: { endpoints: [feed.href], pubkey, requireSignedVersion: true } },
		bundle: {
			active: true,
			createUpdaterArtifacts: true,
			icon: [icon],
			resources: { [original]: null, [notices]: "THIRD_PARTY_NOTICES.txt", [host]: "host" },
		},
	};
	const file = join(assets, "build.json");
	writeFileSync(file, JSON.stringify(config), { flag: "wx" });
	const args = ["build", "--ci", "--bundles", format.bundle, "--config", file, "--", "--locked"];
	const options = { cwd: desktop, stdio: "inherit", windowsHide: true };
	if (process.env.TOME_TAURI_CLI)
		execFileSync(process.execPath, [resolve(process.env.TOME_TAURI_CLI), ...args], options);
	else if (process.platform === "win32") execFileSync("cargo", ["tauri", ...args], options);
	else execFileSync("tauri", args, options);
} finally {
	rmSync(assets, { recursive: true, force: true });
}
const files = readdirSync(folder).filter(
	(name) =>
		name.endsWith(format.extension) &&
		existsSync(join(folder, `${name}.sig`)) &&
		(process.platform === "darwin" || name.includes(`_${version}_`)),
);
if (files.length !== 1) throw new Error("Expected one signed desktop update. Use a clean build folder.");
const name = files[0];
const signature = readFileSync(join(folder, `${name}.sig`), "utf8").trim();
if (!signature) throw new Error("The desktop update has no signature.");
const platforms = { [platform]: { url: new URL(encodeURIComponent(name), feed).href, signature } };
const manifest = join(folder, "latest.json");
writeFileSync(manifest, `${JSON.stringify({ version, platforms }, null, 2)}\n`);
console.log(`Desktop artifact and ${platform} manifest ready in ${folder}`);
