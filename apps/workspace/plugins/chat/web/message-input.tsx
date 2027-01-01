import { isCompositionKey, shortcutDefinition } from "@tome/shared";
import { useShortcuts } from "@/lib/use-shortcuts";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { useLabels } from "@/lib/language";
import { useQuery } from "@tanstack/react-query";
import { renderMessagePrompt } from "../message-prompt";
import { PromptReview, unusedArguments } from "./prompt-review";
import { editMentions, shiftMentions } from "./mention-ranges";
import { appendInput, includeFiles, restoreDraft, type AppendDraft, type MessageDraft } from "./conversation-draft";
import { type openingInput, useMessageFields, useDraftChange, type MessagePayload } from "./opening-input";
import type { QueuedInput } from "./message-queue";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { AgentMemoryDialog } from "../../agents/web/agent-memory";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useWorkspace, type PromptProps } from "@/extensions/workspace-context";
import { useDeviceTheme } from "../../appearance/web/theme";
import { useLayout } from "../../workspace/web/layout";
import {
	approvalLabels,
	mentionLabel as contextLabel,
	mentionLimit,
	commandText,
	type Agent,
	type ChannelSummary,
	type ModelCatalogue,
	type Skill,
	type ThinkingLevel,
} from "@tome/shared";
import {
	Shield01Icon,
	ArrowDown01Icon,
	ArrowUp02Icon,
	Add01Icon,
	SparklesIcon,
	StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	lazy,
	Suspense,
	type ReactNode,
	type ClipboardEvent,
	type DragEvent,
	type KeyboardEvent,
	useEffect,
	useId,
	useCallback,
	useImperativeHandle,
	useLayoutEffect,
	type Ref,
	useMemo,
	useRef,
	useState,
} from "react";
import { api } from "@/lib/workspace-api";
import { cn } from "@/lib/class-names";
import { DraftContext, unknownCommand } from "./draft-context";
import { useDraftTextarea } from "./use-draft-textarea";
import { useMentions, type MentionName, type Mention } from "./use-mentions";
import { useMessageRequest } from "./use-message-request";
import { CommandMenu } from "./command-menu";
import { ChatApprovals } from "../../approvals/web/chat-approvals";
import { type ChatCommand, suggestions } from "./chat-commands";
import { Button, Modal } from "@/components/ui/primitives";
import { VoiceControls } from "../../voice/web/voice-controls";
import { type ModelChoice, ModelPicker } from "../../providers/web/model-picker";

import { useDraftFiles } from "./use-draft-files";

const AgentToolDialog = lazy(async () => ({
	default: (await import("../../tools/web/agent-tool-dialog")).AgentToolDialog,
}));

export function MessageInput({
	appendDraft,
	initialDraft,
	opening,
	onDraftChange,
	agentId,
	hasReadTool,
	mentionNames,
	onNavigate,
	onChatCreated,
	actions = [],
	readOnly = false,
	placeholder,
	catalogue,
	skills: savedSkills,
	providerId,
	modelId,
	thinkingLevel,
	onModelChange,
	onManageProviders,
	approvalMode = null,
	defaultPolicy = "ask_destructive",
	onApprovalModeChange,
	busy = false,
	sendPaused = false,
	disabled = false,
	channelId = null,
	voiceReply,
	onSend,
	onStop,
	waiting,
	autoFocus = false,
	className,
	draftAccessory,
}: {
	appendDraft?: Ref<AppendDraft>;
	initialDraft?: MessageDraft;
	opening?: ReturnType<typeof openingInput>;
	onDraftChange?: (draft: MessageDraft | null, sending: boolean) => void;
	agentId: string;
	hasReadTool: boolean;
	mentionNames?: () => MentionName[];
	onNavigate: Navigate;
	onChatCreated: (id: string) => Promise<void>;
	actions?: ChatCommand[];
	readOnly?: boolean;
	placeholder?: string;
	catalogue: ModelCatalogue;
	skills: Skill[];
	providerId: string | null;
	modelId: string | null;
	thinkingLevel: ThinkingLevel | null;
	onModelChange: (next: ModelChoice) => void;
	onManageProviders: () => void;
	approvalMode?: ChannelSummary["approvalMode"];
	defaultPolicy?: Agent["toolPolicy"];
	onApprovalModeChange?: (mode: ChannelSummary["approvalMode"]) => void;
	busy?: boolean;
	sendPaused?: boolean;
	disabled?: boolean;
	channelId?: string | null;
	voiceReply?: { id: string; text: string };
	onSend: (payload: MessagePayload) => Promise<void> | void;
	onStop?: () => void;
	waiting?: QueuedInput[] | undefined;
	autoFocus?: boolean;
	className?: string;
	draftAccessory?: (text: string) => ReactNode;
}) {
	const t = useLabels();
	const { pages, disabled: off } = useLayout();
	const selection = useWorkspaceScope();
	const templatesEnabled =
		hasReadTool &&
		!off.includes("skills") &&
		!off.includes("files") &&
		!disabled &&
		(approvalMode ?? defaultPolicy) !== "ask_always" &&
		!!(channelId || !selection.isolateWorkspaces);
	const templates = useQuery({
		queryKey: ["prompt-templates", agentId, channelId, selection.id],
		queryFn: () => api.promptTemplates(agentId, channelId, selection.id),
		enabled: templatesEnabled,
		retry: false,
	});
	const skills = useMemo(
		() =>
			templatesEnabled && templates.data
				? [
						...savedSkills,
						...templates.data.filter((item) => !savedSkills.some((saved) => saved.slug === item.slug)),
					]
				: savedSkills,
		[templatesEnabled, templates.data, savedSkills],
	);
	const shortcuts = useShortcuts();
	const sendShortcut = shortcuts.text("sendMessage");
	const followUpShortcut = shortcuts.text("followUp");
	const missingSkill = useCallback(
		(slug: string) => t("/{slug} is no longer available. Review the draft before sending.", { slug }),
		[t],
	);

	const fields = useMessageFields(initialDraft, opening);
	const {
		text,
		setText,
		mentions: references,
		attachments,
		setAttachments,
		uploading,
		setUploading,
		skillSlug,
		setSkillSlug,
		templateRevision,
		setTemplateRevision,
		uploadError,
		setUploadError,
		literal,
		setLiteral,
		submission,
		setSubmission,
		delivery: deliveryMode,
		setDeliveryMode,
		update,
	} = fields;
	const selectedSkill = skillSlug ? (skills.find((skill) => skill.slug === skillSlug) ?? null) : null;
	useLayoutEffect(() => {
		if (skillSlug && !selectedSkill && !templateRevision) {
			setSkillSlug(null);
			setTemplateRevision(undefined);
			setUploadError(missingSkill(skillSlug));
		}
	}, [skillSlug, selectedSkill, setSkillSlug, setTemplateRevision, setUploadError, missingSkill, templateRevision]);
	const [showSkillsMenu, setShowSkillsMenu] = useState(false);
	const menuId = useId();
	const [menuIndex, setMenuIndex] = useState(0);
	const [dragging, setDragging] = useState(false);
	const submitting = submission !== null;
	const draftDisabled = disabled || (!channelId && submitting);

	const containerRef = useRef<HTMLFieldSetElement>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	useImperativeHandle(
		appendDraft,
		() => (body, queued) => {
			update((current) => ({
				...current,
				...appendInput(
					current,
					typeof body === "string"
						? { text: body, ...(queued?.mentions && { mentions: queued.mentions }) }
						: { text: contextLabel(body), mentions: [body] },
					!!queued,
				),
			}));
			if (queued) {
				setUploadError(null);
				setLiteral(true);
				setDeliveryMode(queued.delivery);
				if (queued.attachments?.length) {
					const files = queued.attachments;
					setAttachments((current) => includeFiles(current, files));
				}
				if (queued.skillSlug) {
					const skill = skills.find((entry) => entry.slug === queued.skillSlug);
					if (queued.templateRevision || (skill && !skill.template)) {
						setSkillSlug(queued.skillSlug);
						setTemplateRevision(queued.templateRevision);
					} else setUploadError(missingSkill(queued.skillSlug));
				}
			}
			requestAnimationFrame(() => textareaRef.current?.focus());
		},
		[
			skills,
			missingSkill,
			update,
			setUploadError,
			setLiteral,
			setAttachments,
			setSkillSlug,
			setTemplateRevision,
			setDeliveryMode,
		],
	);
	useDraftChange(fields, channelId, onDraftChange);

	useEffect(() => {
		if (!showSkillsMenu) return;
		const onMouseDown = (e: MouseEvent) => {
			if (!(e.target instanceof Node && containerRef.current?.contains(e.target))) {
				setShowSkillsMenu(false);
			}
		};
		window.addEventListener("mousedown", onMouseDown);
		return () => window.removeEventListener("mousedown", onMouseDown);
	}, [showSkillsMenu]);

	useDraftTextarea(textareaRef, text, autoFocus);

	const commandMode = !literal && text.startsWith("/");
	const slashQuery = useMemo(() => {
		if (showSkillsMenu || !commandMode || !/^\/[a-z0-9-]*$/i.test(text)) return null;
		return text.slice(1).toLowerCase();
	}, [text, commandMode, showSkillsMenu]);

	const picker = useRef<HTMLButtonElement>(null);
	const { send: startChat } = useMessageRequest();
	const [dialog, setDialog] = useState<"memory" | "help" | "permissions" | "tools" | null>(null);
	const { AbovePrompt, commands: localCommands, inputHandlers } = useWorkspace();
	const { applyTheme } = useDeviceTheme();
	function mayLeaveChat() {
		if (!attachments.length && !uploading && !skillSlug) return true;
		setUploadError(t("Send or remove attached files and skills before leaving this chat."));
		return false;
	}
	function manageProviders() {
		if (mayLeaveChat()) onManageProviders();
	}
	const permissions =
		onApprovalModeChange && !readOnly && !off.includes("approvals")
			? {
					slug: "permissions",
					title: t("Chat approvals"),
					run: () => setDialog("permissions"),
				}
			: undefined;
	const policyLabel = t(approvalMode ? approvalLabels[approvalMode] : "Default permissions");
	const commands: ChatCommand[] = [
		{ slug: "help", title: t("Commands and skills"), run: () => setDialog("help") },
		{
			slug: "theme",
			leavesChat: true,
			title: t("Customize appearance"),
			run: () => onNavigate("/settings/appearance"),
		},
		{
			slug: "new",
			leavesChat: true,
			title: t("New conversation"),
			run: async () => {
				await startChat(
					channelId,
					{
						agentId,
						profileId: selection.id,
						readOnly,
						provider: providerId,
						modelId,
						thinkingLevel,
						approvalMode,
					},
					async (request) => {
						const { channel } = await api.createChannel(request);
						await onChatCreated(channel.id);
					},
				);
			},
		},
		{
			slug: "model",
			title: t("Choose a model and effort"),
			run: () => (picker.current ? picker.current.click() : manageProviders()),
		},
		...(permissions ? [permissions] : []),
		...(selection.enabled && !selection.isolateWorkspaces && selection.id === agentId && !readOnly
			? [{ slug: "memory", title: t("Edit saved preferences"), run: () => setDialog("memory") }]
			: []),
		...(!off.includes("tools")
			? [{ slug: "tools", title: t("Manage agent tools"), run: () => setDialog("tools") }]
			: []),
		...actions,
		...(busy && onStop ? [{ slug: "stop", title: t("Stop current turn"), run: stopRun }] : []),
		...pages.flatMap(({ path, command }): ChatCommand[] =>
			command ? [{ ...command, leavesChat: true, run: () => onNavigate(path) }] : [],
		),
		{ slug: "tasks", leavesChat: true, title: t("Tasks and recent work"), run: () => onNavigate("/") },
	];
	for (const command of localCommands ?? []) {
		if (commands.some((c) => c.slug === command.slug) || skills.some((c) => c.slug === command.slug)) continue;
		commands.push({
			slug: command.slug,
			title: command.title,
			acceptsArgs: true,
			run: (args) => command.run({ args, channelId, busy, applyTheme }),
		});
	}
	const matchingSkills = suggestions(slashQuery, commands, skills);
	const skillsPopupOpen = slashQuery !== null || showSkillsMenu;
	const {
		mentions,
		label: mentionLabel,
		insert,
		setCaret,
	} = useMentions(
		agentId,
		channelId ?? "",
		text,
		skillsPopupOpen || disabled || submitting
			? null
			: {
					scope: selection,
					catalogue,
					names: mentionNames,
					inputHandlers,
					listProjects: !off.includes("projects"),
					listFiles:
						hasReadTool &&
						(approvalMode ?? defaultPolicy) !== "ask_always" &&
						!!(channelId || !selection.isolateWorkspaces) &&
						!off.includes("files") &&
						!off.includes("computer") &&
						!readOnly,
				},
	);
	const items = skillsPopupOpen ? matchingSkills : mentions;
	const popupOpen = skillsPopupOpen || items.length > 0;
	const choose = async (item: ChatCommand | Skill | Mention, args = "") => {
		if (submitting || disabled || ("run" in item && item.disabled)) return;
		if ("name" in item) {
			const value = textareaRef.current && insert(item, textareaRef.current);
			if (value) {
				update((current) => {
					if (current.text !== text) return current;
					const refs = editMentions(text, value.value, current.mentions).concat(value.reference ?? []);
					return {
						...current,
						text: value.value,
						...(item.kind === "Insertion" && { literal: value.value.startsWith("/") }),
						mentions: refs.sort((a, b) => a.start - b.start),
						uploadError: null,
					};
				});
				setMenuIndex(0);
			}
			return;
		}
		setShowSkillsMenu(false);
		setUploadError(null);
		if ("run" in item) {
			if (args && !item.acceptsArgs) {
				setUploadError(t("This command takes no arguments."));
				return;
			}
			if (item.leavesChat) {
				if (!mayLeaveChat()) return;
				// Navigation can unmount this input before React commits the cleared field.
				onDraftChange?.(null, false);
			}
			setText("");
			setLiteral(false);
			if (!item.background) setSubmission("command");
			try {
				await item.run(args);
			} catch (error) {
				setText((current) => current || (args ? text : `/${item.slug}`));
				setUploadError(error instanceof Error ? error.message : String(error));
			} finally {
				if (!item.background) setSubmission(null);
			}
			return;
		}
		setSkillSlug(item.slug);
		setTemplateRevision(item.template?.revision);
		textareaRef.current?.focus();
		if (commandMode && !showSkillsMenu) setText((current) => (current === text ? "" : current));
		else setLiteral(text.startsWith("/"));
	};
	const selectedIndex = items.length ? Math.min(menuIndex, items.length - 1) : 0;

	// biome-ignore lint/correctness/useExhaustiveDependencies: The input value and menu changes trigger this DOM update.
	useEffect(() => {
		setMenuIndex(0);
	}, [slashQuery, showSkillsMenu]);

	const { handleUploadFiles, fileInputRef } = useDraftFiles({
		agentId,
		profileId: selection.id,
		channelId: channelId ?? null,
		handlers: inputHandlers,
		disabled: draftDisabled || off.includes("attachments"),
		uploading,
		setUploading,
		setUploadError,
		setAttachments,
	});

	const handleDrop = (e: DragEvent) => {
		e.preventDefault();
		setDragging(false);
		if (e.dataTransfer.files?.length) {
			void handleUploadFiles(e.dataTransfer.files);
		}
	};

	const handlePaste = (e: ClipboardEvent) => {
		const files = Array.from(e.clipboardData.files);
		if (files.length > 0) {
			e.preventDefault();
			void handleUploadFiles(files);
		}
	};

	const trimmed = text.trim();
	const parsed = commandMode ? commandText(text) : undefined;
	const selected =
		slashQuery !== null
			? matchingSkills[selectedIndex]
			: parsed
				? (commands.find((c) => c.slug === parsed.slug) ?? skills.find((c) => c.slug === parsed.slug))
				: undefined;
	const localAction = selected && "run" in selected ? selected : undefined;
	const promptSkill = selected && !("run" in selected) ? selected : selectedSkill;
	const content = parsed?.args ?? trimmed;
	const submittedMentions = shiftMentions(references, content.length - text.trimEnd().length);
	const [review, setReview] = useState<{ delivery: typeof deliveryMode; content: string; revision: string }>();
	const revision = promptSkill?.template?.revision;
	useLayoutEffect(() => {
		if (review && (review.revision !== revision || review.content !== content)) setReview(undefined);
	}, [content, revision, review]);
	let promptPreview: ReturnType<typeof renderMessagePrompt> | undefined;
	let promptError: string | undefined;
	const needsCatalog =
		templatesEnabled && !templates.data && !selected && (!!parsed || (!!skillSlug && !selectedSkill));
	if (needsCatalog) promptError = templates.isError ? t("Could not load project prompts.") : t("Loading…");
	else if (!parsed && skillSlug && !selectedSkill) promptError = missingSkill(skillSlug);
	else if (!parsed && selectedSkill && templateRevision !== selectedSkill.template?.revision)
		promptError = t("This template changed. Remove it and select the command again.");
	else if (promptSkill?.template && !localAction) {
		try {
			promptPreview = renderMessagePrompt(
				promptSkill.instructions,
				content,
				submittedMentions,
				undefined,
				promptSkill.template.arguments,
			);
			if (!promptPreview.text.trim() && !promptPreview.unused.length)
				promptError = t("Enter arguments that produce a non-empty prompt.");
		} catch (error) {
			promptError = error instanceof Error ? error.message : String(error);
		}
	}
	const canSend =
		references.length <= mentionLimit &&
		(trimmed.length > 0 || attachments.length > 0 || selectedSkill !== null) &&
		(localAction ? !localAction.disabled : !sendPaused) &&
		!uploading &&
		!submitting &&
		(!promptError || (!!selected && !("run" in selected) && !parsed?.args)) &&
		!disabled;

	const submit = async (delivery = deliveryMode, templateExtras?: MessagePayload["templateExtras"]) => {
		if (!canSend) return;
		textareaRef.current?.focus();
		if (parsed && !selected) {
			setUploadError(unknownCommand);
			return;
		}
		if (selected && ("run" in selected || !parsed?.args)) {
			await choose(selected, parsed?.args);
			return;
		}
		if (revision && promptPreview?.unused.length && !templateExtras) {
			setReview({ content, revision, delivery });
			return;
		}
		setReview(undefined);
		const outgoing = {
			text,
			mentions: references,
			attachments,
			skillSlug,
			...(templateRevision && { templateRevision }),
			delivery,
			literal,
		};
		update((current) => ({
			...current,
			submission: outgoing,
			text: "",
			mentions: [],
			attachments: [],
			skillSlug: null,
			templateRevision: undefined,
			literal: false,
			uploadError: null,
		}));
		setShowSkillsMenu(false);
		let failure: string | undefined;
		try {
			await onSend({
				content,
				...(submittedMentions.length && { mentions: submittedMentions }),
				attachmentIds: attachments.map((a) => a.id),
				skillSlug: selected?.slug ?? skillSlug,
				...(revision && { templateRevision: revision }),
				...(templateExtras && { templateExtras }),
				delivery,
			});
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
			if (promptSkill?.template && templatesEnabled) void templates.refetch();
		}
		update((current) => {
			if (current.submission !== outgoing) return current;
			if (failure === undefined) return { ...current, submission: null };
			return { ...current, ...restoreDraft(outgoing, current), uploadError: failure, submission: null };
		});
	};

	const stopping = useRef<Set<number> | undefined>(undefined);
	function stopRun() {
		stopping.current = new Set(
			waiting?.filter((item) => item.fromOwner && item.status === "queued").map((item) => item.submissionId),
		);
		onStop?.();
	}

	useEffect(() => {
		const ids = stopping.current;
		// The end event can arrive before the queue snapshot.
		if (busy || !ids || waiting?.some((item) => ids.has(item.submissionId) && item.status === "queued")) return;
		stopping.current = undefined;
		// Only the window that stopped this run restores plain text. Leave
		// files, skills and conflicting drafts for explicit recovery.
		if (text || skillSlug || attachments.length) return;
		const unsent = waiting?.filter((item) => item.status === "unanswered" && ids.has(item.submissionId));
		if (!unsent?.length || unsent.some((item) => item.attachments?.length || item.skillSlug || item.mentions?.length))
			return;
		const draft = unsent.map((item) => item.content).join("\n\n");
		setLiteral(draft.startsWith("/"));
		setText(draft);
	}, [busy, waiting, text, skillSlug, attachments, setLiteral, setText]);

	function dismissCommands() {
		if (text.startsWith("/")) {
			setLiteral(true);
			setUploadError(null);
		}
		setShowSkillsMenu(false);
	}

	const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (isCompositionKey(e.nativeEvent)) return;
		if (e.key === "Escape") {
			if (mentions.length) {
				e.preventDefault();
				e.stopPropagation();
				setCaret(-1);
			} else if (skillsPopupOpen || (!literal && text.startsWith("/"))) {
				e.preventDefault();
				e.stopPropagation();
				dismissCommands();
			} else if (busy && onStop) {
				e.preventDefault();
				e.stopPropagation();
				stopRun();
			}
			return;
		}
		const item = items[selectedIndex];
		if (popupOpen && item) {
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				setMenuIndex((selectedIndex + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length);
				return;
			}
			if (
				e.key === "Tab" &&
				!e.shiftKey &&
				slashQuery !== null &&
				"slug" in item &&
				!("run" in item && item.disabled)
			) {
				e.preventDefault();
				setShowSkillsMenu(false);
				setText(`/${item.slug} `);
				return;
			}
			if (slashQuery === null && (e.key === "Enter" || (mentions.length && e.key === "Tab")) && !e.shiftKey) {
				e.preventDefault();
				void choose(item);
				return;
			}
		}
		const followUp = shortcuts.matches("followUp", e.nativeEvent);
		if (followUp || shortcuts.matches("sendMessage", e.nativeEvent)) {
			e.preventDefault();
			void submit(busy && followUp ? "followUp" : deliveryMode);
		}
	};

	function editPrompt(value: string, replace: boolean) {
		const field = textareaRef.current;
		if (typeof value !== "string" || !field || field.matches(":disabled") || field.value !== text) return;
		field.focus();
		field.setRangeText(value, replace ? 0 : field.selectionStart, replace ? text.length : field.selectionEnd, "end");
		setText(field.value);
		setLiteral(false);
		setMenuIndex(0);
		setCaret(field.selectionEnd);
	}
	const prompt: PromptProps = {
		draft: text,
		busy,
		channelId,
		disabled: draftDisabled,
		replaceDraft: (value) => editPrompt(value, true),
		insertText: (value) => editPrompt(value, false),
		uploading,
		...(!off.includes("attachments") && { attachFiles: handleUploadFiles }),
	};

	return (
		<fieldset
			className={cn(
				"@container relative rounded-[1.4rem] border border-border bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-foreground/25 focus-within:shadow-md",
				dragging && "border-ring ring-2 ring-ring/25",
				className,
			)}
			aria-label={t("Message input")}
			disabled={!channelId && submitting}
			data-slot="message-input"
			data-typing={text.trim().length > 0 ? "" : undefined}
			onDragLeave={(e) => {
				if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
					setDragging(false);
				}
			}}
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDrop={handleDrop}
			ref={containerRef}
		>
			{readOnly && (
				<div className="px-3 pt-2 text-xs text-muted-foreground">
					<strong>{t("Read-only chat")}</strong>
				</div>
			)}
			{dialog === "memory" && <AgentMemoryDialog key={agentId} agentId={agentId} close={() => setDialog(null)} />}
			{dialog === "tools" && (
				<Suspense
					fallback={
						<span role="status" className="text-xs text-muted-foreground">
							{t("Opening tool access…")}
						</span>
					}
				>
					<AgentToolDialog agentId={agentId} close={() => setDialog(null)} />
				</Suspense>
			)}
			<Modal
				open={dialog === "help" || dialog === "permissions"}
				onOpenChange={(open) => {
					if (!open) setDialog(null);
				}}
				title={dialog === "permissions" ? t("Chat approvals") : t("Commands")}
			>
				{dialog === "permissions" && onApprovalModeChange ? (
					<ChatApprovals
						mode={approvalMode}
						inherited={defaultPolicy}
						onChange={(mode) => {
							onApprovalModeChange(mode);
							setDialog(null);
						}}
					/>
				) : (
					<dl className="grid grid-cols-[fit-content(42%)_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm wrap-anywhere">
						{[...commands, ...skills].map((item) => (
							<div className="contents" key={("run" in item ? "action" : "skill") + item.slug}>
								<dt className="min-w-0 font-mono">/{item.slug}</dt>
								<dd>{item.title}</dd>
							</div>
						))}
					</dl>
				)}
			</Modal>
			{popupOpen && (
				<CommandMenu
					id={menuId}
					label={mentions.length ? t(mentionLabel) : slashQuery === null ? t("Skills") : t("Commands and skills")}
					items={items}
					selected={selectedIndex}
					onSelect={setMenuIndex}
					onChoose={choose}
				/>
			)}
			<DraftContext fields={fields} textarea={textareaRef} dismissCommands={dismissCommands} />
			{review && canSend && promptSkill?.template && promptPreview && (
				<PromptReview
					template={promptSkill.instructions}
					content={content}
					mentions={submittedMentions}
					preview={promptPreview}
					action={
						!busy
							? t("Send message")
							: t(review.delivery === "steer" ? "Steer current turn" : "Queue follow-up message")
					}
					confirm={(extras) => void submit(review.delivery, extras)}
					close={() => setReview(undefined)}
				/>
			)}
			{(promptSkill?.template || promptError) && (
				<div className="px-4 pt-3 text-xs text-muted-foreground">
					{promptError ? (
						<div className="flex flex-wrap items-center gap-2">
							<p role={needsCatalog && !templates.isError ? "status" : "alert"}>{promptError}</p>
							{needsCatalog && templates.isError && (
								<Button
									size="sm"
									type="button"
									variant="ghost"
									onClick={() => void templates.refetch()}
									disabled={templates.isFetching}
								>
									{t("Try again")}
								</Button>
							)}
						</div>
					) : (
						<details>
							<summary className="cursor-pointer">{t("Prompt preview")}</summary>
							<pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-foreground">
								{promptPreview?.text}
							</pre>
						</details>
					)}
					{!!promptPreview?.unused.length && (
						<p className="mt-1 max-h-16 overflow-auto whitespace-pre-wrap wrap-anywhere">
							<span className="font-medium text-foreground">{t("Unused arguments")}</span>{" "}
							<bdi>{unusedArguments(promptPreview)}</bdi>
						</p>
					)}
				</div>
			)}
			<div className="px-4 pt-3 @max-[30rem]:pt-2">
				{AbovePrompt && <AbovePrompt {...prompt} />}
				<WorkspaceOutlet slot="AbovePrompt" value={prompt} />
				{draftAccessory?.(text)}
				<textarea
					dir="auto"
					aria-label={t("Message")}
					aria-autocomplete="list"
					aria-controls={popupOpen ? menuId : undefined}
					aria-activedescendant={popupOpen && items.length ? `${menuId}-${selectedIndex}` : undefined}
					className="block min-h-[max(32px,1lh)] @max-[30rem]:min-h-[1lh] max-h-[min(200px,20dvh)] w-full field-sizing-content resize-none bg-transparent text-base leading-[1.55] text-foreground placeholder:text-muted-foreground/90 outline-none"
					disabled={disabled}
					onChange={(e) => {
						setText(e.target.value);
						if (e.target.value.startsWith("/")) setShowSkillsMenu(false);
						setMenuIndex(0);
						setCaret(e.currentTarget.selectionEnd);
						if (uploadError === unknownCommand) setUploadError(null);
						if (
							!e.target.value.startsWith("/") ||
							(e.nativeEvent instanceof InputEvent && e.nativeEvent.data === e.target.value)
						)
							setLiteral(false);
					}}
					onSelect={(event) => {
						const input = event.currentTarget;
						setCaret((previous) =>
							previous === input.selectionStart && previous === input.selectionEnd ? previous : -1,
						);
					}}
					onBlur={() => setCaret(-1)}
					onKeyDown={handleKeyDown}
					onPaste={handlePaste}
					placeholder={placeholder ?? t("Ask anything…")}
					ref={textareaRef}
					rows={1}
					value={text}
				/>
			</div>

			<div className="flex max-h-28 min-w-0 flex-wrap items-center gap-2 overflow-auto px-3 empty:hidden">
				<WorkspaceOutlet slot="PromptActions" value={prompt} />
			</div>
			<div
				data-prompt-tools=""
				className={cn(
					"grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-2.5 pb-2.5 pt-1",
					channelId ? "chat-tools" : skills.length ? "@min-[24rem]:flex" : "@min-[21rem]:flex",
				)}
			>
				<div className="flex shrink-0 items-center gap-0.5">
					{!off.includes("attachments") && (
						<>
							<input
								className="hidden"
								multiple
								onChange={(e) => {
									if (e.target.files) void handleUploadFiles(e.target.files);
									e.target.value = "";
								}}
								ref={fileInputRef}
								type="file"
							/>
							<button
								aria-label={t("Attach files")}
								className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
								disabled={uploading || draftDisabled}
								onClick={() => fileInputRef.current?.click()}
								title={t("Attach files or images")}
								type="button"
							>
								<HugeiconsIcon icon={Add01Icon} size={19} />
							</button>
						</>
					)}
					{permissions && (
						<button
							type="button"
							className="inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground data-[active]:text-foreground focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
							aria-label={`${t("Chat approvals")}, ${policyLabel}`}
							aria-haspopup="dialog"
							data-active={approvalMode ? "" : undefined}
							title={`${t("Chat approvals")} · ${policyLabel}`}
							onClick={permissions.run}
						>
							<HugeiconsIcon icon={Shield01Icon} size={16} />
							<span className="hidden @min-[42rem]:inline">{policyLabel}</span>
							<HugeiconsIcon className="hidden @min-[42rem]:inline" icon={ArrowDown01Icon} size={13} />
						</button>
					)}
					{skills.length > 0 && (
						<button
							aria-label={t("Use a skill")}
							aria-haspopup="listbox"
							aria-expanded={showSkillsMenu}
							aria-controls={showSkillsMenu ? menuId : undefined}
							className={cn(
								"inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer",
								showSkillsMenu
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:bg-accent hover:text-foreground",
							)}
							onClick={(event) => {
								if (!showSkillsMenu && event.detail === 0) textareaRef.current?.focus();
								setShowSkillsMenu(!showSkillsMenu);
							}}
							title={t("Insert a skill (/)")}
							type="button"
						>
							<HugeiconsIcon icon={SparklesIcon} size={14} />
							<span className="hidden @min-[34rem]:inline">{t("Skills")}</span>
						</button>
					)}
				</div>
				<div className="prompt-model col-span-2 row-start-2 flex min-w-0 flex-1 items-center justify-end gap-0.5">
					{(channelId || !catalogue.needsSetup) && (
						<ModelPicker
							triggerRef={picker}
							catalogue={catalogue}
							modelId={modelId}
							onChange={onModelChange}
							onManageProviders={manageProviders}
							providerId={providerId}
							thinkingLevel={thinkingLevel}
						/>
					)}
				</div>

				<div className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-1.5 @max-[20rem]:gap-0.5">
					{!off.includes("voice") && (
						<VoiceControls
							canCall={Boolean(channelId) && !sendPaused}
							{...(voiceReply !== undefined && { reply: voiceReply })}
							onDictate={(said) => {
								setText((previous) => [previous, said].filter(Boolean).join(" "));
								textareaRef.current?.focus();
							}}
							onTurn={async (said) => {
								await onSend({
									content: said,
									attachmentIds: [],
									skillSlug: null,
									delivery: deliveryMode,
								});
							}}
						/>
					)}
					{busy && (
						<button
							className={cn(
								"inline-flex h-7 items-center rounded-full border px-2.5 @max-[20rem]:px-1.5 text-[12px] font-medium transition-colors cursor-pointer",
								deliveryMode === "steer"
									? "border-in-progress/50 bg-in-progress/12 text-in-progress"
									: "border-border bg-secondary/60 text-muted-foreground hover:text-foreground",
							)}
							onClick={() => setDeliveryMode((m) => (m === "followUp" ? "steer" : "followUp"))}
							title={[
								t(deliveryMode === "steer" ? "Steer current turn" : "Queue follow-up message"),
								sendShortcut && t("Send with {shortcut}.", { shortcut: sendShortcut }),
								followUpShortcut && t("Queue a follow-up with {shortcut}.", { shortcut: followUpShortcut }),
							]
								.filter(Boolean)
								.join(" ")}
							type="button"
						>
							{deliveryMode === "steer" ? t("Steer now") : t("Queue")}
						</button>
					)}
					{busy && onStop && !canSend && !sendPaused && !localAction?.disabled ? (
						<button
							aria-label={t("Stop")}
							className="inline-flex size-9 items-center justify-center rounded-full bg-foreground text-background hover:opacity-90 transition-opacity cursor-pointer"
							onClick={stopRun}
							title={t("Stop generating (Escape)")}
							type="button"
						>
							<HugeiconsIcon icon={StopIcon} size={14} />
						</button>
					) : (
						<button
							aria-label={t(shortcutDefinition("sendMessage").label)}
							aria-keyshortcuts={shortcuts.aria("sendMessage")}
							className={cn(
								"inline-flex size-9 items-center justify-center rounded-full transition-colors",
								canSend
									? "bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
									: "bg-foreground/25 text-background cursor-not-allowed",
							)}
							disabled={!canSend}
							onClick={() => void submit()}
							title={
								!busy
									? t(shortcutDefinition("sendMessage").label)
									: deliveryMode === "steer"
										? t("Steer current turn")
										: t("Queue follow-up message")
							}
							type="button"
						>
							<HugeiconsIcon icon={ArrowUp02Icon} size={19} />
						</button>
					)}
				</div>
			</div>
			<div className="flex max-h-28 min-w-0 flex-col gap-1 overflow-auto px-3 pb-2.5 text-sm empty:hidden">
				<WorkspaceOutlet slot="PromptFooter" value={prompt} />
			</div>
		</fieldset>
	);
}
