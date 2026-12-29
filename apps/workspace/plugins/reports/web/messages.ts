import { usePluginMessages } from "@/lib/language";
export function useReportLabels() {
	return usePluginMessages("reports").text;
}
