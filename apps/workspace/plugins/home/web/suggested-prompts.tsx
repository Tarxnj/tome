import { useLabels } from "@/lib/language";
import {
	ArrowUpRight01Icon,
	BookOpen01Icon,
	Calendar03Icon,
	ChartColumnIcon,
	GitCompareIcon,
	NoteEditIcon,
	TestTube01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

const personalPrompts = [
	{
		icon: Calendar03Icon,
		title: "Plan my week",
		text: "Help me plan my week. Ask me about my priorities, deadlines and time commitments first.",
	},
	{
		icon: NoteEditIcon,
		title: "Turn notes into a brief",
		text: "Turn these notes into a one-page brief with decisions, open questions and next steps. Here are my notes:",
	},
	{
		icon: ChartColumnIcon,
		title: "Build a budget tracker",
		text: "Build a monthly budget tracker I can try in my browser. Let me edit my income and expenses and see how much is left.",
	},
] as const;

const projectPrompts = [
	{
		icon: BookOpen01Icon,
		title: "Walk me through this project",
		text: "Walk me through this project. Start at the main entry point and trace one feature through the code.",
	},
	{
		icon: GitCompareIcon,
		title: "Review my latest changes",
		text: "Review my latest changes for bugs and missing tests. Point to specific lines and explain the impact before making any edits.",
	},
	{
		icon: TestTube01Icon,
		title: "Find gaps in the tests",
		text: "Compare the tests to the main user flows in this project. Suggest a regression test for the most important gap.",
	},
] as const;

export function SuggestedPrompts({ project, onChoose }: { project: boolean; onChoose: (text: string) => void }) {
	const t = useLabels();

	return (
		<fieldset
			aria-label={t("Suggested prompts")}
			className="suggested-prompts mt-5 min-w-0 divide-y divide-border/70 px-2"
		>
			{(project ? projectPrompts : personalPrompts).map(({ icon, title, text }) => (
				<button
					key={title}
					type="button"
					className="group flex min-h-11 w-full items-center gap-3 px-2 text-start text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground"
					onClick={() => onChoose(t(text))}
				>
					<HugeiconsIcon icon={icon} size={16} />
					{t(title)}
					<HugeiconsIcon
						icon={ArrowUpRight01Icon}
						size={15}
						className="ms-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
					/>
				</button>
			))}
		</fieldset>
	);
}
