import { type CallReply, createCallHandler } from "@tome/spine/calls";
import { expectTypeOf } from "vitest";

expectTypeOf<CallReply["kind"]>().toEqualTypeOf<"result">();
createCallHandler<string>(
	async (request) => request,
	(reply) => {
		if (reply.error !== undefined) throw new Error(reply.error);
		expectTypeOf(reply.result).toEqualTypeOf<unknown>();
	},
);
createCallHandler<string, number>(
	async (request, _, report) => {
		report(request.length);
		return request;
	},
	(reply) => {
		if (reply.kind === "progress") expectTypeOf(reply.progress).toEqualTypeOf<number>();
		else expectTypeOf(reply).toEqualTypeOf<CallReply>();
	},
);
