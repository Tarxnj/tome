import { it } from "vitest";

it("exercises linked machines and subagent navigation", async () => {
	await import("./machines-browser.mjs");
}, 90000);

it("exercises project changes, linked worktrees, service reload and large conversations", async () => {
	await import("./projects-browser.mjs");
}, 90_000);

it("exercises settings, account connections and commands in a separate workspace", async () => {
	await import("./settings-browser.mjs");
}, 90_000);

it("exercises the desktop workspace with coverage enabled", async () => {
	await import("./chat-browser.mjs");
}, 180_000);

it("exercises the phone workspace with coverage enabled", async () => {
	await import("./phone-browser.mjs");
}, 180_000);
