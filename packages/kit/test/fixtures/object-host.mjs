import { Type } from "typebox";
import { defineObject, provideObject, ObjectHost, serveObjects } from "../../src/objects/index.ts";

const meter = defineObject({
	name: "meter",
	version: 1,
	key: Type.String(),
	view: Type.Integer(),
	methods: { set: { input: Type.Integer(), result: Type.Null() } },
});
let value = 0;
const host = new ObjectHost([
	provideObject(meter, {
		allow: ({ principal }) => principal === "owner",
		open: () => ({
			read: () => value,
			methods: {
				set(input) {
					if (input < 0) throw new Error("Private backend details");
					if (input === 100) {
						process.disconnect();
						return new Promise(() => {});
					}
					value = input;
					return null;
				},
			},
		}),
	}),
]);
const closed = new AbortController();
process.on("disconnect", () => closed.abort());
process.on("message", (message) => {
	if (message === "tick") {
		value++;
		host.invalidate(meter, "item");
	}
});
serveObjects(host.connect("owner"), {
	signal: closed.signal,
	send: (frame) => process.send(frame),
	subscribe(listener) {
		const incoming = (message) => {
			if (message !== "tick") listener(message);
		};
		process.on("message", incoming);
		return () => process.off("message", incoming);
	},
});
