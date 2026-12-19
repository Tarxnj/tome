import { readFileSync } from "node:fs";

const { packages } = JSON.parse(readFileSync(new URL("../../../package-lock.json", import.meta.url), "utf8"));
const notices = readFileSync(new URL("../THIRD_PARTY_NOTICES.txt", import.meta.url), "utf8");
const npmSection = notices.split("Rust crates for the Linux desktop")[0];
const inventory = new Set(
	[...npmSection.matchAll(/^(\S+) (\d+\.[^ ]+) {3}/gm)].map(([, name, version]) => `${name}@${version}`),
);
const required = new Set();
for (const [path, pkg] of Object.entries(packages)) {
	if (pkg.dev || pkg.link || !path.includes("node_modules/")) continue;
	const name = pkg.name ?? path.split("node_modules/").at(-1);
	if (name.startsWith("@tome/")) continue;
	required.add(`${name}@${pkg.version}`);
}
const missing = [...required].filter((item) => !inventory.has(item));
const stale = [...inventory].filter((item) => !required.has(item));
if (missing.length) throw new Error(`Missing from THIRD_PARTY_NOTICES.txt — ${missing.join(", ")}`);
if (stale.length) throw new Error(`No longer in package-lock.json — ${stale.join(", ")}`);
