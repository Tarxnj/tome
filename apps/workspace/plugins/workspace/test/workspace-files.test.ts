import { createLabels } from "@tome/spine/messages";
import type { Phrase } from "../../../web/src/languages/labels.ts";
import { expect, it, vi } from "vitest";
import { indexWorkspaces, workspaceLabel, workspaceFileName } from "../../../web/src/extensions/workspace-files.ts";

it("keeps built-in and device workspaces distinct and loads only the selected view", async () => {
	const compact = vi.fn(async () => ({ default: { Home: () => null } }));
	const built = indexWorkspaces({ "./workspaces/daily-review.tsx": compact });
	expect([...built.keys()]).toEqual(["daily-review"]);
	const t = createLabels<Phrase>("en");
	expect(workspaceLabel("", t)).toBe("Standard");
	expect(workspaceLabel("daily-review", t)).toBe("Daily Review");
	expect(workspaceLabel("local:daily-review", t)).toBe("Daily Review (installed)");
	const fr = createLabels<Phrase>("fr", { "{name} (installed)": "{name} (installé)" });
	expect(workspaceLabel("local:daily-review", fr)).toBe("Daily Review (installé)");
	expect(built.has("local:daily-review")).toBe(false);
	expect(workspaceFileName("daily-review")).toBe("daily-review.tsx");
	expect(workspaceFileName("local:daily-review")).toBe("daily-review.mjs");
	expect(compact).not.toHaveBeenCalled();
	const view = await built.get("daily-review")?.();
	expect(view?.default.Home).toBeTypeOf("function");
	expect(compact).toHaveBeenCalledOnce();
});

it("rejects bundled files in the namespace reserved for installed modules", () => {
	expect(() => indexWorkspaces({ "./workspaces/local:studio.tsx": async () => ({ default: {} }) })).toThrow(
		/reserved/,
	);
});
