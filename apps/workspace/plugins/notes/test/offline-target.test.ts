import { expect, it, vi } from "vitest";
import type { NoteGroup } from "../contract.ts";
import { offlineNoteTarget } from "../web/offline-notes.ts";

function live() {
	const group: NoteGroup = {
		id: "review",
		title: "Review",
		access: "private",
		revision: 3,
		audience: "a".repeat(64),
		notes: [],
	};
	const change = vi.fn(async () => ({ id: group.id }));
	const state = { open: true, ready: true };
	return {
		group,
		state,
		change,
		target: offlineNoteTarget(
			{
				getSnapshot: () => (state.ready ? { status: "ready", value: [group] } : { status: "unavailable" }),
				refresh: async () => {},
				change,
			},
			group.id,
			() => state.open,
		),
	};
}

it("rechecks who can read the draft and the current revision before sending", async () => {
	const { target, group, change } = live();
	const base = await target.read("pending");
	const send = () => target.write("pending", base.revision, "Not shared", base.audience);
	group.audience = "b".repeat(64);
	await expect(send()).rejects.toThrow("Notes changed");
	group.audience = base.audience;
	group.revision++;
	await expect(send()).rejects.toThrow("Notes changed");
	expect(change).not.toHaveBeenCalled();
});

it("does not submit a pending note after leaving its group or losing the connection", async () => {
	const { state, target, change } = live();
	const base = await target.read("pending");
	state.open = false;
	await expect(target.write("pending", base.revision, "text", base.audience)).rejects.toThrow("Draft unavailable");
	state.open = true;
	state.ready = false;
	await expect(target.read("pending")).rejects.toThrow("Notes unavailable");
	expect(change).not.toHaveBeenCalled();
});
