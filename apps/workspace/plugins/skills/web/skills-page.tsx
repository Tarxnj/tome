import { downloadBlob } from "@/lib/downloads";
import { useLabels } from "@/lib/language";
import { ProjectSkills } from "./project-skills";
import type { Agent, Skill } from "@tome/shared";
import { Add01Icon, Delete02Icon, PencilEdit01Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
	Badge,
	Button,
	Input,
	Modal,
	PageEmpty,
	PageRows,
	PageSection,
	PageShell,
	Textarea,
} from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

function exportSkill(skill: Pick<Skill, "slug" | "title" | "summary" | "discoverable" | "instructions">) {
	const name = skill.slug.replace(/-+/g, "-").replace(/-$/, "");
	const markdown = [
		"---",
		`name: ${JSON.stringify(name)}`,
		`description: ${JSON.stringify(skill.summary || skill.title)}`,
		...(skill.discoverable ? [] : ["disable-model-invocation: true"]),
		"---",
		"",
		skill.instructions,
		"",
	].join("\n");
	downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), "SKILL.md");
}

export function SkillsPage({ agents, skills, disabled }: { agents: Agent[]; skills: Skill[]; disabled: boolean }) {
	const t = useLabels();

	const queryClient = useQueryClient();
	const remove = useMutation({
		mutationFn: api.deleteSkill,
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bootstrap"] }),
	});
	const formId = useId();
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState<Skill | null>(null);
	const [slug, setSlug] = useState("");
	const [title, setTitle] = useState("");
	const [summary, setSummary] = useState("");
	const [instructions, setInstructions] = useState("");
	const [discoverable, setDiscoverable] = useState(false);
	const [shareWithPeers, setShareWithPeers] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const openNew = () => {
		setEditing(null);
		setSlug("");
		setTitle("");
		setSummary("");
		setInstructions("");
		setDiscoverable(false);
		setShareWithPeers(false);
		setError(null);
		setOpen(true);
	};

	const openEdit = (skill: Skill) => {
		setEditing(skill);
		setSlug(skill.slug);
		setTitle(skill.title);
		setSummary(skill.summary);
		setInstructions(skill.instructions);
		setDiscoverable(skill.discoverable);
		setShareWithPeers(skill.shareWithPeers);
		setError(null);
		setOpen(true);
	};

	const handleSave = async () => {
		if (saving) return;
		setSaving(true);
		setError(null);
		try {
			if (editing) {
				await api.updateSkill(editing.slug, {
					...(title.trim() !== editing.title && { title: title.trim() }),
					...(summary.trim() !== editing.summary && { summary: summary.trim() }),
					...(instructions.trim() !== editing.instructions && { instructions: instructions.trim() }),
					...(discoverable !== editing.discoverable && { discoverable }),
					...(shareWithPeers !== editing.shareWithPeers && { shareWithPeers }),
				});
			} else {
				const cleanSlug = slug
					.trim()
					.toLowerCase()
					.replace(/[^a-z0-9-]+/g, "-")
					.replace(/^-|-$/g, "");
				await api.createSkill({
					slug: cleanSlug,
					title: title.trim(),
					summary: summary.trim(),
					instructions: instructions.trim(),
					discoverable,
					shareWithPeers,
					agentIds: [],
				});
			}
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			setOpen(false);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	return (
		<PageShell
			action={
				<Button onClick={openNew}>
					<HugeiconsIcon icon={Add01Icon} size={15} />
					<span>{t("New skill")}</span>
				</Button>
			}
			description={
				disabled
					? t("You can manage saved skills here. This host has disabled them in chat.")
					: t("Reusable instructions you can invoke in chat by typing /skill-name.")
			}
			title={t("Skills")}
		>
			<PageSection title={t("Saved skills ({count})", { count: skills.length })}>
				{skills.length === 0 ? (
					<PageEmpty
						action={
							<Button onClick={openNew} size="sm">
								<HugeiconsIcon icon={Add01Icon} size={14} />
								<span>{t("Create your first skill")}</span>
							</Button>
						}
						description={t(
							"Capture step-by-step instructions once, then trigger them with a slash command in any conversation.",
						)}
						icon={<HugeiconsIcon icon={SparklesIcon} size={28} />}
						title={t("No skills yet")}
					/>
				) : (
					<PageRows>
						{skills.map((skill) => (
							<div className="flex items-start justify-between gap-4 px-4 py-3.5" key={skill.slug}>
								<div className="min-w-0 space-y-1 wrap-anywhere">
									<div className="flex flex-wrap items-center gap-2">
										<Badge variant="in-progress" className="max-w-full whitespace-normal">
											/{skill.slug}
										</Badge>
										<span className="text-sm font-medium text-foreground">{skill.title}</span>
									</div>
									{(skill.discoverable || skill.shareWithPeers) && (
										<p className="text-xs text-muted-foreground">
											{[
												skill.discoverable && t("Agent can discover"),
												skill.shareWithPeers && t("Published to peers"),
											]
												.filter(Boolean)
												.join(" · ")}
										</p>
									)}
									{skill.summary && <p className="text-xs text-muted-foreground">{skill.summary}</p>}
									<p className="line-clamp-2 font-mono text-[11px] text-muted-foreground/80">
										{skill.instructions}
									</p>
									{remove.isError && remove.variables === skill.slug && (
										<p role="alert" className="text-xs text-destructive">
											{remove.error.message}
										</p>
									)}
								</div>
								<div className="flex shrink-0 items-center gap-1">
									<Button
										aria-label={t("Edit {name}", { name: skill.title })}
										disabled={remove.isPending && remove.variables === skill.slug}
										onClick={() => openEdit(skill)}
										size="icon-sm"
										variant="ghost"
									>
										<HugeiconsIcon icon={PencilEdit01Icon} size={14} />
									</Button>
									<Button
										aria-label={t("Delete {name}", { name: skill.title })}
										disabled={remove.isPending}
										onClick={() => remove.mutate(skill.slug)}
										size="icon-sm"
										variant="ghost"
									>
										<HugeiconsIcon icon={Delete02Icon} size={14} />
									</Button>
								</div>
							</div>
						))}
					</PageRows>
				)}
			</PageSection>

			{!disabled && <ProjectSkills agents={agents} />}
			<Modal
				onOpenChange={(visible) => {
					if (!saving) setOpen(visible);
				}}
				open={open}
				title={editing ? t("Edit {name}", { name: `/${editing.slug}` }) : t("Create a skill")}
			>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void handleSave();
					}}
				>
					<fieldset disabled={saving} className="min-w-0 space-y-4">
						{!editing && (
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-slash-command-slug`}>
									{t("Slash command slug")}
								</label>
								<Input
									id={`${formId}-slash-command-slug`}
									autoFocus
									onChange={(e) => setSlug(e.target.value)}
									placeholder={t("e.g. review-pr")}
									value={slug}
								/>
							</div>
						)}
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-title`}>
								{t("Title")}
							</label>
							<Input
								id={`${formId}-title`}
								onChange={(e) => setTitle(e.target.value)}
								placeholder={t("Review pull request")}
								value={title}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-short-summary`}>
								{t("Short summary")}
							</label>
							<Input
								id={`${formId}-short-summary`}
								onChange={(e) => setSummary(e.target.value)}
								placeholder={t("Checks code quality, edge cases, and tests")}
								value={summary}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-instructions`}>
								{t("Instructions")}
							</label>
							<Textarea
								id={`${formId}-instructions`}
								onChange={(e) => setInstructions(e.target.value)}
								placeholder={t("Write the exact steps the agent should follow when this skill is invoked…")}
								rows={6}
								value={instructions}
							/>
						</div>
						<fieldset className="space-y-2 text-sm">
							<legend className="font-medium">{t("Who can use this skill?")}</legend>
							<label className="flex items-start gap-2">
								<input
									type="checkbox"
									checked={discoverable}
									onChange={(e) => setDiscoverable(e.currentTarget.checked)}
									className="mt-1"
								/>
								<span>
									{t("Let the agent find this skill")}
									<span className="block text-xs text-muted-foreground">
										{t("In your chats, show its name and summary. Load the instructions only when needed.")}
									</span>
								</span>
							</label>
							<label className="flex items-start gap-2">
								<input
									type="checkbox"
									checked={shareWithPeers}
									onChange={(e) => setShareWithPeers(e.currentTarget.checked)}
									className="mt-1"
								/>
								<span>
									{t("Share with A2A peers")}
									<span className="block text-xs text-muted-foreground">
										{t(
											"Publish its name and summary on the public agent card. Authenticated peers can request it.",
										)}
									</span>
								</span>
							</label>
						</fieldset>
						{error && (
							<p role="alert" className="text-xs text-destructive">
								{error}
							</p>
						)}
						<div className="flex flex-wrap justify-end gap-2">
							{editing && (
								<Button
									type="button"
									variant="ghost"
									className="me-auto"
									disabled={!instructions.trim() || !title.trim()}
									onClick={() =>
										exportSkill({
											slug: editing.slug,
											title: title.trim(),
											summary: summary.trim(),
											instructions: instructions.trim(),
											discoverable,
										})
									}
								>
									{t("Download {file}", { file: "SKILL.md" })}
								</Button>
							)}
							<Button onClick={() => setOpen(false)} variant="outline">
								{t("Cancel")}
							</Button>
							<Button disabled={saving || !title.trim() || !instructions.trim()} type="submit">
								{saving ? t("Saving…") : t("Save skill")}
							</Button>
						</div>
					</fieldset>
				</form>
			</Modal>
		</PageShell>
	);
}
