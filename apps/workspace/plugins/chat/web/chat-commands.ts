import type { Skill } from "@tome/shared";

export interface ChatCommand {
	slug: string;
	title: string;
	acceptsArgs?: boolean;
	leavesChat?: boolean;
	disabled?: boolean;
	background?: boolean;
	run: (args: string) => void | Promise<void>;
}

export function suggestions(query: string | null, actions: ChatCommand[], skills: Skill[]) {
	if (query === null) return skills;
	const items: (ChatCommand | Skill)[] = [...actions, ...skills];
	return items
		.filter((item) => item.slug.includes(query) || item.title.toLowerCase().includes(query))
		.sort(
			(a, b) =>
				Number(b.slug === query) - Number(a.slug === query) ||
				Number(b.slug.startsWith(query)) - Number(a.slug.startsWith(query)),
		);
}
