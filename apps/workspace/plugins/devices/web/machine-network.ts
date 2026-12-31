import { MachineStatusSchema, ChatLinkSchema } from "@tome/shared";
import { Type, type Static, type TSchema } from "typebox";
import { useQuery } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";

const DirectorySchema = Type.Object({
	history: Type.Optional(Type.Array(ChatLinkSchema)),
	machines: Type.Array(MachineStatusSchema),
	pending: Type.Array(Type.Object({ machine: Type.String(), id: Type.String(), digest: Type.String() })),
});
export type Directory = Static<typeof DirectorySchema>;

const endpoint = "/api/devices/network";
export function request<S extends TSchema>(schema: S, body: unknown) {
	return requestData(schema, endpoint, { method: "POST", body: JSON.stringify(body) });
}
export function useOwnerMachines() {
	return useQuery({
		queryKey: ["owner-machines"],
		queryFn: () => requestData(DirectorySchema, endpoint),
		refetchInterval: 10000,
		retry: false,
	});
}
