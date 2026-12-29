import { useQuery } from "@tanstack/react-query";
import type { BootstrapData } from "@tome/shared";

function select(data: BootstrapData) {
	return { policy: data.managedPolicy, settings: data.settings };
}

export function useManagedPolicy() {
	return (
		useQuery({ queryKey: ["bootstrap"], enabled: false, select }).data ?? { policy: undefined, settings: undefined }
	);
}
