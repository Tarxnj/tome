import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const deploy = dirname(fileURLToPath(import.meta.url));
const root = resolve(deploy, "../../..");
const [hostname, directory] = process.argv.slice(2);
if (
	process.argv.length !== 4 ||
	!directory ||
	!hostname ||
	hostname.length > 253 ||
	!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)
) {
	throw new Error("Use node apps/workspace/deploy/prepare-host.mjs assistant.example.org <new-directory>.");
}

const target = resolve(directory);
const app = join(target, "opt/tome");
const copy = (name) => {
	const from = join(root, name);
	cpSync(from, join(app, name), {
		recursive: true,
		filter(path) {
			const entry = lstatSync(path);
			if (!entry.isDirectory() && !entry.isFile()) throw new Error(`Expected a build file or directory: ${path}`);
			return true;
		},
	});
};

function configure(template, name) {
	const file = join(target, "etc", name);
	mkdirSync(dirname(file), { recursive: true });
	const source = readFileSync(join(deploy, template), "utf8");
	writeFileSync(file, source.replaceAll("assistant.example.org", hostname), {
		mode: name.endsWith(".env") ? 0o600 : 0o644,
	});
}

for (const entry of ["apps/workspace/server/dist/cli.js", "apps/workspace/web/dist/index.html"]) {
	if (!existsSync(join(root, entry))) throw new Error("Run npm run build in a clean checkout first.");
}
mkdirSync(target, { mode: 0o700 });
try {
	for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt", "package.json", "package-lock.json"]) copy(file);
	const { workspaces } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	for (const folder of workspaces) {
		copy(join(folder, "package.json"));
		const { bin } = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));
		for (const script of Object.values(bin ?? {})) copy(join(folder, script));
		for (const item of ["dist", "LICENSE", "THIRD_PARTY_NOTICES.txt"]) {
			if (existsSync(join(root, folder, item))) copy(join(folder, item));
		}
	}
	execFileSync("npm", ["ci", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"], {
		cwd: app,
		stdio: "inherit",
	});
	configure("host.env.example", "tome/host.env");
	configure("Caddyfile", "caddy/Caddyfile");
	configure("tome.service", "systemd/system/tome.service");
	console.log(`Prepared ${hostname} in ${target}. Use a fresh VM and private disk for this owner.`);
} catch (error) {
	rmSync(target, { force: true, recursive: true });
	throw error;
}
