import type { ThemeFile } from "@tome/shared";

export type WorkspaceCommand = {
	slug: string;
	title: string;
	run(input: {
		args: string;
		channelId: string | null;
		busy: boolean;
		applyTheme: (file: ThemeFile) => () => void;
	}): void | Promise<void>;
};

export function isWorkspaceCommandList(value: unknown): value is WorkspaceCommand[] {
	if (!Array.isArray(value) || !value.length) return false;
	const names = new Set<string>();
	for (const command of value) {
		if (
			!command ||
			typeof command !== "object" ||
			typeof command.slug !== "string" ||
			!/^[a-z][a-z0-9-]{0,47}$/.test(command.slug) ||
			typeof command.title !== "string" ||
			!command.title.trim() ||
			typeof command.run !== "function" ||
			names.has(command.slug)
		)
			return false;
		names.add(command.slug);
	}
	return true;
}
