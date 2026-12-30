import { existsSync, writeFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { removeInstall } from "../server/install.ts";
import { installPaths, removeWindowsLaunchers, writeWindowsLaunchers } from "../server/platform.ts";
import { activateRelease } from "../server/release-state.ts";

const save = vi.hoisted(() => vi.fn<(file: string, args: string[]) => void>());
vi.mock("node:child_process", () => ({ execFileSync: save }));

async function fixture() {
	const home = await mkdtemp(join(tmpdir(), "tome user's home "));
	const paths = installPaths(home, "win32");
	onTestFinished(async () => {
		save.mockReset();
		await rm(home, { recursive: true, force: true });
	});
	const write = (file: string, args: string[]) => {
		expect(file).toMatch(/powershell\.exe$/i);
		const script = args.at(-1);
		const shortcut = script?.match(/CreateShortcut\('((?:''|[^'])+)'\)/)?.[1];
		if (!shortcut) throw new Error("No shortcut path");
		expect(script).toContain(paths.desktop.replaceAll("'", "''"));
		writeFileSync(shortcut.replaceAll("''", "'"), "menu contents");
	};
	save.mockImplementation(write);
	return { paths, write, backup: join(paths.root, "shortcut.lnk") };
}

it.each(["desktop", "web"])("removes only the Start menu files published by a %s install", async (mode) => {
	const { paths, backup } = await fixture();
	const release = join(paths.root, "release-1");
	const app = join(release, "apps/workspace");
	await mkdir(app, { recursive: true });
	await mkdir(paths.data);
	await writeFile(join(paths.data, ".tome-data"), "managed");
	await writeFile(join(release, ".tome-install"), "managed");
	writeWindowsLaunchers(paths, mode === "desktop");
	activateRelease(paths, "release-1");
	if (mode === "desktop") {
		await writeFile(join(release, "desktop-bin.exe"), "window");
		await rm(paths.desktop);
	} else {
		await mkdir(dirname(paths.menu), { recursive: true });
		await writeFile(paths.desktop, "my command");
		await writeFile(paths.menu, "my shortcut");
		await writeFile(backup, "my shortcut");
	}
	removeInstall(paths, app, "remove");
	if (mode === "desktop") {
		expect(existsSync(paths.menu)).toBe(false);
		expect(existsSync(backup)).toBe(false);
		writeWindowsLaunchers(paths, true);
		expect(await readFile(paths.menu, "utf8")).toBe("menu contents");
	} else {
		expect(await readFile(paths.desktop, "utf8")).toBe("my command");
		expect(await readFile(paths.menu, "utf8")).toBe("my shortcut");
		expect(await readFile(backup, "utf8")).toBe("my shortcut");
	}
});

it("cleans up even if Windows reports failure immediately after saving the shortcut, then accepts a retry", async () => {
	const { paths, backup, write } = await fixture();
	save.mockImplementationOnce((...args) => {
		write(...args);
		throw new Error("shortcut failed to commit");
	});
	expect(() => writeWindowsLaunchers(paths, true)).toThrow("failed to commit");
	expect(existsSync(backup)).toBe(false);
	expect(await readdir(dirname(paths.bin))).toEqual([]);
	expect(await readdir(paths.root)).toEqual(["bin"]);
	writeWindowsLaunchers(paths, true);
	expect(await readFile(paths.menu, "utf8")).toBe("menu contents");
	removeWindowsLaunchers(paths, true);
	expect(existsSync(paths.menu)).toBe(false);
	expect(existsSync(backup)).toBe(false);
});

it("leaves a conflicting Start menu entry in place and removes only shortcuts it still owns", async () => {
	const { paths, backup } = await fixture();
	await mkdir(dirname(paths.menu), { recursive: true });
	await writeFile(paths.menu, "mine");
	expect(() => writeWindowsLaunchers(paths, true)).toThrow();
	expect(await readFile(paths.menu, "utf8")).toBe("mine");
	expect(existsSync(backup)).toBe(false);
	await rm(paths.menu);
	await writeFile(backup, "personal");
	expect(() => writeWindowsLaunchers(paths, true)).toThrow(/already exists/);
	expect(await readFile(backup, "utf8")).toBe("personal");
	await rm(backup);
	writeWindowsLaunchers(paths, true);
	await writeFile(paths.menu, "replacement");
	removeWindowsLaunchers(paths, true);
	expect(await readFile(paths.menu, "utf8")).toBe("replacement");
	expect(existsSync(backup)).toBe(false);
	expect(existsSync(paths.bin)).toBe(false);
});
