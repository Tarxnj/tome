import { projectApprovalDefault, type ToolPolicyMode } from "../contract.js";
import { describe, expect, it } from "vitest";
import { approvalReason, approvalScope, matchesApprovalRule } from "../server/policy.js";

it("uses the stricter default for every profile and project combination", () => {
	const byRestriction: ToolPolicyMode[] = ["auto_approve", "ask_destructive", "ask_always"];
	for (const [i, profile] of byRestriction.entries()) {
		for (const [j, project] of byRestriction.entries()) {
			expect(projectApprovalDefault(profile, project)).toBe(byRestriction[Math.max(i, j)]);
		}
	}
});

describe("approval defaults after standing rules", () => {
	const defaults = {
		agentMode: "ask_destructive",
		chatMode: null,
		askFirst: true,
		remote: false,
		sandboxed: false,
		readOnlyChild: false,
		broaderDelegation: false,
	} as const;
	it("allows inspection and asks for changes, elevated delegation and external calls", () => {
		for (const tool of ["read", "list_agents", "delegate_to_agent"])
			expect(approvalReason(tool, defaults)).toBeUndefined();
		expect(approvalReason("write", defaults)).toBeDefined();
		expect(approvalReason("delegate_to_agent", { ...defaults, broaderDelegation: true })).toBeDefined();
		expect(approvalReason("spawn_subagent", { ...defaults, readOnlyChild: true })).toBeUndefined();
		expect(approvalReason("mcp__app__write", { ...defaults, agentMode: "auto_approve" })).toBeDefined();
	});
	it("runs local actions automatically while retaining checks at trust boundaries", () => {
		const automatic = { ...defaults, askFirst: false };
		for (const tool of ["write", "edit", "bash", "computer_click"])
			expect(approvalReason(tool, automatic)).toBeUndefined();
		for (const tool of ["save_tool", "save_skill", "mcp__app__write", "a2a_call_agent"])
			expect(approvalReason(tool, automatic)).toBeDefined();
		expect(approvalReason("write", { ...automatic, remote: true })).toBeDefined();
		expect(approvalReason("delegate_to_agent", { ...automatic, broaderDelegation: true })).toBeDefined();
	});
	it("applies explicit chat settings over agent defaults", () => {
		expect(approvalReason("read", { ...defaults, chatMode: "ask_always" })).toBeDefined();
		expect(approvalReason("mcp__app__write", { ...defaults, chatMode: "auto_approve" })).toBeUndefined();
		expect(approvalReason("write", { ...defaults, chatMode: "ask_destructive", askFirst: false })).toBeDefined();
	});
});

describe("approval scope", () => {
	const workspace = "/workspace";
	it("distinguishes a specific shell invocation from a reusable executable scope", () => {
		const scope = approvalScope("bash", { command: "git status" }, workspace);
		expect(scope).toMatch(/^bash:sha256:[a-f0-9]{64}$/);
		expect(scope).toBe(approvalScope("bash", { command: " git status " }, workspace));
		expect(scope).not.toBe(approvalScope("bash", { command: "git log" }, workspace));
		expect(approvalScope("bash", { command: "echo hello" }, workspace)).toBe("echo");
	});
	it("keeps shell languages and working folders separate", () => {
		const args = { command: "Get-Date" };
		const script = approvalScope("powershell", args, workspace);
		expect(script).toMatch(/^powershell:sha256:[a-f0-9]{64}$/);
		expect(script).not.toEqual(approvalScope("powershell", args, "/other"));
		expect(script).not.toEqual(approvalScope("powershell", { command: "Get-Location" }, workspace));
		expect(script).not.toEqual(approvalScope("bash", args, workspace));
		for (const shell of ["pwsh", "powershell.exe", "PowerShell", "pwsh.exe"]) {
			expect(approvalScope("bash", { command: `${shell} -Command Get-Date` }, workspace)).toMatch(/^bash:sha256:/);
		}
	});
	it.each([
		["web_fetch", { url: "https://Example.org/notes" }, "example.org"],
		["computer_navigate", { url: "bookmarks" }, "bookmarks"],
		["write", { path: "/workspace/notes.txt" }, "notes.txt"],
		["edit", { file_path: "/workspace/draft*" }, "draft*"],
		["send_file", {}, "*"],
		["mcp__calendar__events", {}, "mcp__calendar"],
		["a2a_call_agent", { peer: " Work " }, "work"],
		["delegate_to_agent", { agent: "   " }, "*"],
		["spawn_subagent", { role: " Editor " }, "editor"],
		["spawn_subagent", { role: " " }, "subagent"],
		["workspace_label", {}, "*"],
	] as const)("derives %s scope for %o", (tool, args, scope) => {
		expect(approvalScope(tool, args, workspace)).toBe(scope);
	});
	it("scopes browser controls to the visible site", () => {
		expect(approvalScope("computer_click", {}, workspace, "https://example.org/path")).toBe("example.org");
		expect(approvalScope("computer_scroll", {}, workspace, "")).toBe("browser");
		expect(approvalScope("computer_key", {}, workspace, "about:blank")).toBe("browser");
		expect(approvalScope("computer_type", {}, workspace, "invalid")).toBe("browser");
	});

	it("keeps exact grants literal and honors manually selected prefix patterns", () => {
		const rule = {
			agentId: "editor",
			toolName: "write",
			scopePattern: "draft*",
			decision: "allow",
			scopeMatch: "exact",
		} as const;
		expect(matchesApprovalRule(rule, "editor", "write", "draft*")).toBe(true);
		expect(matchesApprovalRule(rule, "editor", "write", "draft.txt")).toBe(false);
		expect(matchesApprovalRule(rule, "reader", "write", "draft*")).toBe(false);
		expect(matchesApprovalRule(rule, "editor", "read", "draft*")).toBe(false);
		expect(matchesApprovalRule({ ...rule, scopeMatch: "pattern" }, "editor", "write", "draft.txt")).toBe(true);
	});
	it.each([
		["bash", { command: "git status" }],
		["powershell", { command: "Get-Date" }],
		["codemode", { code: "return 42" }],
		["widget_action", { request: { widget: "seat-counter", name: "set", value: 5 } }],
	] as const)("requires an exact %s grant and permits broad denials", (name, args) => {
		const rule = {
			agentId: "*",
			toolName: "*",
			scopePattern: "*",
			decision: "allow",
			scopeMatch: "pattern",
		} as const;
		const hash = approvalScope(name, args, workspace);
		expect(matchesApprovalRule(rule, "editor", name, hash)).toBe(false);
		expect(matchesApprovalRule({ ...rule, scopePattern: hash }, "editor", name, hash)).toBe(true);
		expect(matchesApprovalRule({ ...rule, decision: "deny" }, "editor", name, hash)).toBe(true);
		expect(matchesApprovalRule({ ...rule, decision: "ask" }, "editor", name, hash)).toBe(true);
	});
});
