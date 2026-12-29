import { type CallReply, createCallHandler } from "@tome/kit/calls";
import { createReferenceHost } from "@tome/kit/references";
import type { ResourceContract } from "@tome/kit/resources";
import { expectTypeOf } from "vitest";

declare const contract: ResourceContract;
declare const limit: number | undefined;
createReferenceHost(contract, { limit, lifetimeMs: undefined });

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
