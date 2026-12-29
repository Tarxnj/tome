import { usePluginMessages } from "@/lib/language";
export function useDiscordLabels() {
	return usePluginMessages("discord").text;
}
