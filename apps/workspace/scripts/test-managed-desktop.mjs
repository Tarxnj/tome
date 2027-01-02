// Exercise the committed source in an isolated home. The update origin is a local Git checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import {
	checkSourceUpdate,
	installApp,
	installPaths,
	installedAt,
	removeInstall,
	rollbackApp,
} from "../plugins/installation/server/install.ts";
import { hostEntry, selectedRelease } from "../plugins/installation/server/platform.ts";
import { checkDesktopHost } from "./desktop-host.ts";

const root = resolve(import.meta.dirname, "../../..");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "tome-build-")));
const checkout = join(scratch, "checkout");
const paths = installPaths(scratch);
const remote = "https://github.com/example/tome-test.git";
const desktop = !process.argv.includes("--web");
const git = (...args) => execFileSync("git", args, { cwd: scratch, encoding: "utf8" }).trim();

async function inspect() {
	const release = selectedRelease(paths);
	const app = join(release, "apps/workspace");
	assert.ok(installedAt(paths, app));
	for (const asset of ["index.html", "guest.html", "offline.js", "phone-worker.js"]) {
		assert.ok(lstatSync(join(app, "web/dist", asset)).size > 0, `Missing workspace asset ${asset}`);
	}
	assert.equal(git("-C", release, "rev-parse", "HEAD"), git("-C", checkout, "rev-parse", "HEAD"));
	if (desktop) {
		assert.ok(existsSync(paths.menu) && existsSync(paths.desktop));
		assert.ok(lstatSync(join(release, process.platform === "win32" ? "desktop-bin.exe" : "desktop-bin")).size > 0);
	}
	const windows = process.platform === "win32";
	const entry = windows ? join(paths.root, "bin/tome.mjs") : paths.bin;
	const help = execFileSync(process.execPath, [entry, "--help"], { cwd: scratch, encoding: "utf8" });
	assert.match(help, /tome rollback/);
	await checkDesktopHost({ node: process.execPath, entry });
	return app;
}

try {
	process.env.GIT_CONFIG_GLOBAL = join(scratch, "gitconfig");
	process.env.GIT_CONFIG_NOSYSTEM = "1";
	process.env.GIT_CONFIG_COUNT = "0";
	process.env.GIT_ALLOW_PROTOCOL = "file";
	process.env.GIT_TERMINAL_PROMPT = "0";
	process.env.TOME_INSTALL_VERBOSE = "1";
	process.env.CARGO_TARGET_DIR ||= join(scratch, "target");
	git("config", "--global", "core.longpaths", "true");
	git("clone", "--no-local", "--quiet", "--depth=1", "--", root, checkout);
	git("-C", checkout, "checkout", "--quiet", "-B", "main");
	git("-C", checkout, "remote", "set-url", "origin", remote);
	git("config", "--global", `url.${pathToFileURL(checkout).href}.insteadOf`, remote);
	await installApp(paths, undefined, checkout, desktop);
	const first = await inspect();
	const file = join(paths.data, "saved.sqlite");
	const db = new DatabaseSync(file);
	db.exec("CREATE TABLE notes(text TEXT); INSERT INTO notes VALUES ('saved')");
	db.close();
	await installApp(paths, first);
	assert.equal(join(selectedRelease(paths), "apps/workspace"), first);
	const installed = git("-C", checkout, "rev-parse", "HEAD");
	assert.deepEqual(await checkSourceUpdate(paths, first), { repository: remote, installed, latest: installed });
	git(
		"-C",
		checkout,
		"-c",
		"user.name=Desktop",
		"-c",
		"user.email=test@example.invalid",
		"commit",
		"-q",
		"--allow-empty",
		"-m",
		"Check an update",
	);
	const offer = await checkSourceUpdate(paths, first);
	assert.deepEqual(offer, { repository: remote, installed, latest: git("-C", checkout, "rev-parse", "HEAD") });
	let building = false;
	await installApp(paths, first, checkout, desktop, {
		...offer,
		building() {
			building = true;
		},
		async beforeActivate() {
			assert.equal(building, true);
			assert.ok(installedAt(paths, first));
		},
	});
	const second = await inspect();
	assert.notEqual(first, second);
	const extra = join(first, "unexpected.js");
	writeFileSync(extra, "test");
	assert.throws(() => rollbackApp(paths, second));
	rmSync(extra);
	const changed = new DatabaseSync(file);
	changed.exec("CREATE TABLE new_table (id INTEGER)");
	changed.close();
	assert.throws(() => rollbackApp(paths, second), /schema changed/);
	const restored = new DatabaseSync(file);
	restored.exec("DROP TABLE new_table");
	restored.close();
	rollbackApp(paths, second);
	assert.ok(installedAt(paths, first));
	await checkDesktopHost({ node: process.execPath, entry: join(selectedRelease(paths), hostEntry) });
	removeInstall(paths, first, "remove");
	for (const path of [paths.current, paths.bin, paths.desktop, paths.menu])
		assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined, path);
	assert.deepEqual(
		readdirSync(paths.root).filter((name) => name.startsWith("release-")),
		[],
	);
	assert.equal(readFileSync(join(paths.data, ".tome-data"), "utf8"), "managed");
	const kept = new DatabaseSync(file, { readOnly: true });
	assert.equal(kept.prepare("SELECT text FROM notes").get().text, "saved");
	kept.close();
	console.log(
		"Installed, started, upgraded, rejected unsafe rollbacks, rolled back and removed tome with saved data intact.",
	);
} finally {
	rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
