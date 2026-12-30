import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { openLinkedDevices } from "../server/linked-devices.js";

it("checks the current directory and reports inaccessible or incompatible peers without publishing their errors", async ({
	onTestFinished,
}) => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	const target = { machine: "desk", accessId: "A".repeat(43) };
	const request = { action: "offers", ...target } as const;
	const member = { id: target.machine, accessId: target.accessId, online: true };
	const list = vi.fn(async () => [member]);
	const remote = {
		list,
		call: async () => ({ offers: [{ label: "incomplete" }] }),
		caller: () => undefined,
		authorizes: () => false,
	};
	const links = await openLinkedDevices(
		db,
		() => remote,
		() => {},
	);
	if (!links) throw new Error("No sign-out service");
	onTestFinished(() => links.close());
	list.mockRejectedValueOnce(new Error("internal details"));
	await expect(links.manage(request)).rejects.toMatchObject({
		status: 503,
		message: expect.stringContaining("Reconnect"),
	});
	list.mockResolvedValueOnce([{ ...member, online: false }]);
	await expect(links.manage(request)).rejects.toMatchObject({ status: 503 });
	await expect(links.manage(request)).rejects.toMatchObject({ status: 503 });
	expect(await links.settings()).toEqual({});
	const offline = await openLinkedDevices(db, undefined, () => {});
	if (!offline) throw new Error("Missing persisted links");
	await expect(offline.manage(request)).rejects.toMatchObject({ status: 503 });
	await offline.close();
});
it("recovers from a database error during automatic sign-out checks and releases the timer on shutdown", async ({
	onTestFinished,
}) => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	const links = await openLinkedDevices(
		db,
		() => undefined,
		() => {},
	);
	if (!links) throw new Error("No sign-out service");
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const first = vi.spyOn(db, "get").mockRejectedValueOnce(new Error("private database path"));
	try {
		links.start();
		links.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(warnings).toHaveBeenCalledWith(expect.stringContaining("Retrying"));
		expect(JSON.stringify(warnings.mock.calls)).not.toContain("private database path");
		await vi.advanceTimersByTimeAsync(15000);
		await links.close();
		await vi.advanceTimersByTimeAsync(15000);
		expect(first).toHaveBeenCalledTimes(2);
		expect(warnings).toHaveBeenCalledTimes(1);
	} finally {
		await links.close();
		first.mockRestore();
		warnings.mockRestore();
		vi.useRealTimers();
	}
});
