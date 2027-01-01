import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";

function catalogs() {
	const cwd = mkdtempSync(join(tmpdir(), "tome-languages-"));
	onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
	const workspace = join(cwd, "apps/workspace");
	const script = join(workspace, "scripts/check-languages.mjs");
	const folder = join(workspace, "web/src/languages");
	mkdirSync(join(workspace, "scripts"), { recursive: true });
	mkdirSync(join(folder, "fr"), { recursive: true });
	symlinkSync(resolve(import.meta.dirname, "../../../../../node_modules"), join(cwd, "node_modules"), "junction");
	copyFileSync(resolve(import.meta.dirname, "../../../scripts/check-languages.mjs"), script);
	writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
	writeFileSync(join(folder, "catalogs.ts"), "export const languagePacks = { fr: {} };");
	const write = (name: string, data: object) =>
		writeFileSync(
			join(folder, name),
			`throw Error("Catalog executed"); export default ${JSON.stringify(data)} as const;`,
		);
	write("offline.ts", { en: { title: "Offline" }, fr: { title: "Hors ligne" } });
	write("books.ts", { inbox: { greet: "Hello {name}", total: { one: "One", other: "{count} files" }, old: "Back" } });
	write("fr/books.ts", { inbox: { greet: "Salut {name}", total: { other: "{count} fichiers" }, old: "Retour" } });
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd, env });
	git("init", "--quiet", "--template=", "--initial-branch=main");
	return {
		write,
		save() {
			git("add", "apps");
			git("-c", "user.name=test", "-c", "user.email=test@localhost", "commit", "-qm", "Catalogs");
		},
		check: (...args: string[]) =>
			spawnSync(process.execPath, ["--conditions=source", script, ...args], {
				cwd,
				encoding: "utf8",
				env: { ...env, GITHUB_ACTIONS: "" },
			}),
	};
}

it("shows the changed source, parameters and translation and clears only the reviewed key", () => {
	const { write, save, check } = catalogs();
	save();
	write("offline.ts", { en: { title: "Disconnected" }, fr: { title: "Hors ligne" } });
	write("books.ts", {
		inbox: { greet: "Welcome {name}", total: { one: "One file", other: "{count} files" }, old: "Back" },
	});
	const warnings = check();
	expect(warnings.status).toBe(0);
	expect(warnings.stderr).toContain(
		'fr/inbox: stale · greet\n  - en "Hello {name}" · parameters {name}\n  + en "Welcome {name}" · parameters {name}\n    fr "Salut {name}" · parameters {name}',
	);
	expect(warnings.stderr).toContain('one "One file"');
	expect(warnings.stderr).toContain('other "{count} fichiers"');
	expect(warnings.stderr).toContain('fr/offline: stale · title\n  - en "Offline"');
	expect(warnings.stderr).toContain('+ en "Disconnected"');
	write("fr/books.ts", { inbox: { greet: "Bienvenue {name}", total: { other: "{count} fichiers" }, old: "Retour" } });
	const strict = check("--base", "HEAD");
	expect(strict.status).toBe(1);
	expect(strict.stderr).not.toContain("greet");
	expect(strict.stderr).toContain("fr/inbox: stale · total");
	expect(strict.stdout).toContain("0 errors and 2 translations to review");
});

it("shows both sides of placeholder mistakes, removed keys and missing translations", () => {
	const { write, save, check } = catalogs();
	save();
	write("books.ts", {
		inbox: {
			greet: "Welcome {user}",
			total: { other: "{count} files" },
			next: { one: "Next item", other: "Next items" },
		},
	});
	write("fr/books.ts", { inbox: { greet: "Bonjour {item}", total: { other: "{count} fichiers" }, old: "Retour" } });
	const result = check();
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("fr/inbox: placeholders · greet");
	expect(result.stderr).toContain('+ en "Welcome {user}" · parameters {user}');
	expect(result.stderr).toContain('- fr "Salut {name}" · parameters {name}');
	expect(result.stderr).toContain('+ fr "Bonjour {item}" · parameters {item}');
	expect(result.stderr).toContain('fr/inbox: obsolete · old\n  - en "Back"');
	expect(result.stderr).toContain("+ en (absent)");
	expect(result.stderr).toContain(
		'fr/inbox: missing · next\n  - en (absent)\n  + en one "Next item" · other "Next items" · parameters {count} (plural selector)',
	);
	expect(result.stdout).toContain("3 errors");
	expect(result.stderr).toContain("fr/inbox: stale · total");
});

it("shows source and translator changes even when a catalog passes", () => {
	const { write, save, check } = catalogs();
	write("fr/labels.ts", { Open: "Ouvrir", Previous: "Précédent" });
	save();
	write("fr/labels.ts", { Open: "Ouvrez", Next: "Suivant" });
	write("books.ts", {
		inbox: { greet: "Welcome {name}", total: { one: "One", other: "{count} files" }, old: "Back" },
	});
	write("fr/books.ts", { inbox: { greet: "Bienvenue {name}", total: { other: "{count} fichiers" }, old: "Retour" } });
	const diff = check("--changes", "fr", "--base", "HEAD");
	expect(diff.status, diff.stderr).toBe(0);
	expect(diff.stdout).toContain('fr: changed · Open\n    en "Open"');
	expect(diff.stdout).toContain('fr: removed · Previous\n  - en "Previous"');
	expect(diff.stdout).toContain("fr: added · Next\n  - en (absent)");
	expect(diff.stdout).toContain('fr/inbox: changed · greet\n  - en "Hello {name}"');
	expect(diff.stdout).toContain('+ fr "Bienvenue {name}"');
	expect(diff.stdout).not.toContain("fichiers");
	expect(check("--changes", "bad").status).toBe(1);
});

it("checks current catalogs without history and rejects an unavailable explicit revision", () => {
	const { write, check } = catalogs();
	expect(check().status).toBe(0);
	const missing = check("--base", "missing-revision");
	expect(missing.status).toBe(1);
	expect(missing.stderr).toContain("Cannot read translation base");
	write("offline.ts", { en: { title: "Offline" }, fr: {} });
	const result = check();
	expect(result.status).toBe(1);
	expect(result.stderr).toContain('fr/offline: missing · title\n    en "Offline"');
	expect(result.stderr).not.toContain("- en");
});

it("still rejects an invalid plural when a source edit would otherwise only warn", () => {
	const { write, save, check } = catalogs();
	save();
	write("books.ts", {
		inbox: { greet: "Welcome {name}", total: { twoo: "Two files", other: "{count} files" }, old: "Back" },
	});
	const invalid = check();
	expect(invalid.status).toBe(1);
	expect(invalid.stderr).toContain("fr/inbox: Invalid plural form for total");
	expect(invalid.stderr).toContain("fr/inbox: stale · greet");
});

it("quotes label text and keeps control characters out of the terminal", () => {
	const { write, check } = catalogs();
	write("fr/labels.ts", { "Open\n{file}": "\x1b[31mOuvrir {path}" });
	const invalid = check();
	expect(invalid.status).toBe(1);
	expect(invalid.stderr).toContain("fr: placeholders · Open\\n{file}");
	expect(invalid.stderr).toContain('fr "\\u001b[31mOuvrir {path}" · parameters {path}');
	expect(invalid.stderr).not.toContain("\x1b");
});
