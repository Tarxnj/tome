import { ProjectSkills } from "./project-skills";
import type { Agent, Skill } from "@tome/shared";
import { Add01Icon, Delete02Icon, PencilEdit01Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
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

export function SkillsPage({ agents, skills, disabled }: { agents: Agent[]; skills: Skill[]; disabled: boolean }) {
	const queryClient = useQueryClient();
	const formId = useId();
	const [open, setOpen] = useState(false);
	const [editingSlug, setEditingSlug] = useState<string | null>(null);
	const [slug, setSlug] = useState("");
	const [title, setTitle] = useState("");
	const [summary, setSummary] = useState("");
	const [instructions, setInstructions] = useState("");
	const [discoverable, setDiscoverable] = useState(false);
	const [shareWithPeers, setShareWithPeers] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const openNew = () => {
		setEditingSlug(null);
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
		setEditingSlug(skill.slug);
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
		setSaving(true);
		setError(null);
		try {
			if (editingSlug) {
				await api.updateSkill(editingSlug, {
					title: title.trim(),
					summary: summary.trim(),
					instructions: instructions.trim(),
					discoverable,
					shareWithPeers,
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
					<span>New skill</span>
				</Button>
			}
			description={
				disabled
					? "You can manage saved skills here. This host has disabled them in chat."
					: "Reusable instructions you can invoke in chat by typing /skill-name."
			}
			title="Skills"
		>
			<PageSection title={`Saved skills (${skills.length})`}>
				{skills.length === 0 ? (
					<PageEmpty
						action={
							<Button onClick={openNew} size="sm">
								<HugeiconsIcon icon={Add01Icon} size={14} />
								<span>Create your first skill</span>
							</Button>
						}
						description="Capture step-by-step instructions once, then trigger them with a slash command in any conversation."
						icon={<HugeiconsIcon icon={SparklesIcon} size={28} />}
						title="No skills yet"
					/>
				) : (
					<PageRows>
						{skills.map((skill) => (
							<div className="flex items-start justify-between gap-4 px-4 py-3.5" key={skill.slug}>
								<div className="min-w-0 space-y-1">
									<div className="flex items-center gap-2">
										<Badge variant="in-progress">/{skill.slug}</Badge>
										<span className="text-sm font-medium text-foreground">{skill.title}</span>
									</div>
									{(skill.discoverable || skill.shareWithPeers) && (
										<p className="text-xs text-muted-foreground">
											{[
												skill.discoverable && "Agent can discover",
												skill.shareWithPeers && "Published to peers",
											]
												.filter(Boolean)
												.join(" · ")}
										</p>
									)}
									{skill.summary && <p className="text-xs text-muted-foreground">{skill.summary}</p>}
									<p className="line-clamp-2 font-mono text-[11px] text-muted-foreground/80">
										{skill.instructions}
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-1">
									<Button
										aria-label={`Edit ${skill.title}`}
										onClick={() => openEdit(skill)}
										size="icon-sm"
										variant="ghost"
									>
										<HugeiconsIcon icon={PencilEdit01Icon} size={14} />
									</Button>
									<Button
										aria-label={`Delete ${skill.title}`}
										onClick={async () => {
											await api.deleteSkill(skill.slug);
											void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
										}}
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
			<Modal onOpenChange={setOpen} open={open} title={editingSlug ? `Edit /${editingSlug}` : "Create a skill"}>
				<form
					className="space-y-4"
					onSubmit={(e) => {
						e.preventDefault();
						void handleSave();
					}}
				>
					{!editingSlug && (
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-slash-command-slug`}>
								Slash command slug
							</label>
							<Input
								id={`${formId}-slash-command-slug`}
								autoFocus
								onChange={(e) => setSlug(e.target.value)}
								placeholder="e.g. review-pr"
								value={slug}
							/>
						</div>
					)}
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-title`}>
							Title
						</label>
						<Input
							id={`${formId}-title`}
							onChange={(e) => setTitle(e.target.value)}
							placeholder="Review pull request"
							value={title}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-short-summary`}>
							Short summary
						</label>
						<Input
							id={`${formId}-short-summary`}
							onChange={(e) => setSummary(e.target.value)}
							placeholder="Checks code quality, edge cases, and tests"
							value={summary}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-instructions`}>
							Instructions
						</label>
						<Textarea
							id={`${formId}-instructions`}
							onChange={(e) => setInstructions(e.target.value)}
							placeholder="Write the exact steps the agent should follow when this skill is invoked…"
							rows={6}
							value={instructions}
						/>
					</div>
					<fieldset className="space-y-2 text-sm">
						<legend className="font-medium">Who can use this skill?</legend>
						<label className="flex items-start gap-2">
							<input
								type="checkbox"
								checked={discoverable}
								onChange={(e) => setDiscoverable(e.currentTarget.checked)}
								className="mt-1"
							/>
							<span>
								Let the agent find this skill
								<span className="block text-xs text-muted-foreground">
									In your chats, show its name and summary. Load the instructions only when needed.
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
								Share with A2A peers
								<span className="block text-xs text-muted-foreground">
									Publish its name and summary on the public agent card. Authenticated peers can request it.
								</span>
							</span>
						</label>
					</fieldset>
					{error && <p className="text-xs text-destructive">{error}</p>}
					<div className="flex justify-end gap-2">
						<Button onClick={() => setOpen(false)} variant="outline">
							Cancel
						</Button>
						<Button disabled={saving || !title.trim() || !instructions.trim()} type="submit">
							{saving ? "Saving…" : "Save skill"}
						</Button>
					</div>
				</form>
			</Modal>
		</PageShell>
	);
}
