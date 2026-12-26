import { MachineListSchema } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { useLayout } from "../../workspace/web/layout";

export function useMachineList(active = true) {
	const { disabled } = useLayout();
	const enabled = active && !isPairedDevice() && !disabled.includes("execution");
	const query = useQuery({
		queryKey: ["machines"],
		queryFn: ({ signal }) => requestData(MachineListSchema, "/api/machines", { signal }),
		enabled,
		retry: false,
	});
	return { data: enabled ? query.data : undefined, isError: enabled && query.isError, refetch: query.refetch };
}
