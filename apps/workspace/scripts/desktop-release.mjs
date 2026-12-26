import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const version = process.argv[2];
const feed = URL.parse(process.env.TOME_UPDATE_FEED ?? "");
const pubkey = process.env.TOME_UPDATE_PUBKEY?.trim();
const architectures = { x64: ["amd64", "x86_64"], arm64: ["aarch64", "aarch64"] };
const arch = architectures[process.arch];
if (process.platform !== "linux" || !arch) throw new Error("Use a native x64 or arm64 Linux builder for the AppImage.");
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
const target = resolve(desktop, process.env.CARGO_TARGET_DIR ?? "src-tauri/target");
// The bundler preserves source permissions, including owner-only modes from private checkouts.
process.umask(0o022);
const assets = mkdtempSync(join(tmpdir(), "tome-assets-"));
try {
	const icon = join(assets, "icon.png");
	const notices = join(assets, "THIRD_PARTY_NOTICES.txt");
	const original = "../../THIRD_PARTY_NOTICES.txt";
	writeFileSync(icon, readFileSync(join(desktop, "src-tauri/icons/icon.png")), { mode: 0o644, flag: "wx" });
	writeFileSync(notices, readFileSync(join(desktop, "src-tauri", original)), { mode: 0o644, flag: "wx" });
	const config = {
		version,
		plugins: { updater: { endpoints: [feed.href], pubkey, requireSignedVersion: true } },
		bundle: {
			active: true,
			createUpdaterArtifacts: true,
			icon: [icon],
			resources: { [original]: null, [notices]: "THIRD_PARTY_NOTICES.txt" },
		},
	};
	execFileSync(
		"tauri",
		["build", "--ci", "--bundles", "appimage", "--config", JSON.stringify(config), "--", "--locked"],
		{ cwd: desktop, stdio: "inherit" },
	);
} finally {
	rmSync(assets, { recursive: true, force: true });
}
const folder = join(target, "release/bundle/appimage");
const name = `tome_${version}_${arch[0]}.AppImage`;
const signature = readFileSync(join(folder, `${name}.sig`), "utf8").trim();
const platforms = { [`linux-${arch[1]}`]: { url: new URL(name, feed).href, signature } };
const manifest = join(folder, "latest.json");
writeFileSync(manifest, `${JSON.stringify({ version, platforms }, null, 2)}\n`);
console.log(`AppImage and release manifest ready in ${folder}`);
