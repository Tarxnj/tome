import { Type } from "typebox";
import { createCallHandler } from "../../src/transport/calls.ts";
import { createReferenceHost } from "../../src/transport/references.ts";
const contract = { view: Type.Number(), change: Type.Integer(), result: Type.Integer() };
const host = createReferenceHost(contract);
let count = 2;
const key = host.publish(() => ({ read: async () => count, change: async (increment) => (count += increment) }));
const calls = createCallHandler(host.call, (reply) => process.send?.(reply));
process.on("message", (message) => {
	if (message === "increment") {
		count++;
		process.send?.("changed");
	} else calls.receive(message);
});
process.on("disconnect", () => {
	calls.close();
	host.close();
});
process.send?.(key);
