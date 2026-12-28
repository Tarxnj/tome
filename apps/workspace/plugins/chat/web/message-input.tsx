import { shortcutDefinition } from "@/lib/keyboard-shortcuts";
import { useShortcuts } from "@/lib/use-shortcuts";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { useLabels } from "@/lib/language";
import { appendText, includeFiles, restoreDraft, type AppendDraft, type MessageDraft } from "./conversation-draft";
import { type openingInput, useMessageFields } from "./opening-input";
import type { QueuedInput } from "./message-queue";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { AgentMemoryDialog } from "../../agents/web/agent-memory";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useWorkspace, type PromptProps } from "@/extensions/workspace-context";
import { useDeviceTheme } from "../../appearance/web/theme";
import { useLayout } from "../../workspace/web/layout";
import {
	approvalLabels,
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
	Cancel01Icon,
	File02Icon,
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
import { formatBytes } from "@/lib/display-format";
import { useMentions, type MentionName, type Mention } from "./use-mentions";
import { useMessageRequest } from "./use-message-request";
import { CommandMenu } from "./command-menu";
import { ChatApprovals } from "../../approvals/web/chat-approvals";
import { type ChatCommand, suggestions } from "./chat-commands";
import { Button, Modal } from "@/components/ui/primitives";
import { VoiceControls } from "../../voice/web/voice-controls";
import { type ModelChoice, ModelPicker } from "../../providers/web/model-picker";

import { fileToBase64 } from "../../attachments/web/file-base64";

const AgentToolDialog = lazy(async () => ({
	default: (await import("../../tools/web/agent-tool-dialog")).AgentToolDialog,
}));

const unknownCommand = "Unknown command.";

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
	skills,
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
	onSend: (payload: {
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		delivery?: "steer" | "followUp";
	}) => Promise<void> | void;
	onStop?: () => void;
	waiting?: QueuedInput[] | undefined;
	autoFocus?: boolean;
	className?: string;
	draftAccessory?: (text: string) => ReactNode;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const sendShortcut = shortcuts.text("sendMessage");
	const followUpShortcut = shortcuts.text("followUp");
	const missingSkill = useCallback(
		(slug: string) => t("/{slug} is no longer available. Review the draft before sending.", { slug }),
		[t],
	);

	const {
		text,
		setText,
		attachments,
		setAttachments,
		uploading,
		setUploading,
		skillSlug,
		setSkillSlug,
		uploadError,
		setUploadError,
		literal,
		setLiteral,
		submission,
		setSubmission,
		delivery: deliveryMode,
		setDeliveryMode,
		update,
	} = useMessageFields(initialDraft, opening);
	const selectedSkill = skillSlug ? (skills.find((skill) => skill.slug === skillSlug) ?? null) : null;
	useLayoutEffect(() => {
		if (skillSlug && !selectedSkill) {
			setSkillSlug(null);
			setUploadError(missingSkill(skillSlug));
		}
	}, [skillSlug, selectedSkill, setSkillSlug, setUploadError, missingSkill]);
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
			setText((current) => appendText(current, body, !!queued));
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
					if (skill) setSkillSlug(skill.slug);
					else setUploadError(missingSkill(queued.skillSlug));
				}
			}
			requestAnimationFrame(() => textareaRef.current?.focus());
		},
		[skills, missingSkill, setText, setUploadError, setLiteral, setAttachments, setSkillSlug, setDeliveryMode],
	);
	useLayoutEffect(() => {
		if (!onDraftChange) return;
		if (!channelId && (uploading || submitting)) return void onDraftChange(null, false);
		if (submission && submission !== "command" && !text && !attachments.length && !selectedSkill)
			return void onDraftChange(submission, true);
		onDraftChange(
			{
				text,
				attachments,
				skillSlug: selectedSkill?.slug ?? null,
				delivery: deliveryMode,
				literal: literal && text.startsWith("/"),
			},
			false,
		);
	}, [
		onDraftChange,
		submission,
		channelId,
		uploading,
		submitting,
		text,
		attachments,
		selectedSkill,
		deliveryMode,
		literal,
	]);
	const fileInputRef = useRef<HTMLInputElement>(null);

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

	useEffect(() => {
		if (autoFocus) textareaRef.current?.focus();
	}, [autoFocus]);

	const resizeDraft = useRef<() => void>(undefined);
	useLayoutEffect(() => {
		const field = textareaRef.current;
		if (!field || CSS.supports("field-sizing", "content")) return;
		resizeDraft.current = () => {
			field.style.height = "auto";
			if (field.value) field.style.height = `${field.scrollHeight}px`;
		};
		let frame = 0;
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => resizeDraft.current?.());
		});
		observer.observe(field);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			resizeDraft.current = undefined;
		};
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: React applies draft text to the field before layout.
	useLayoutEffect(() => resizeDraft.current?.(), [text]);

	const slashQuery = useMemo(() => {
		if (literal || !text.startsWith("/")) return null;
		if (!/^\/[a-z0-9-]*$/i.test(text)) return null;
		return text.slice(1).toLowerCase();
	}, [text, literal]);

	const picker = useRef<HTMLButtonElement>(null);
	const selection = useWorkspaceScope();
	const { send: startChat } = useMessageRequest();
	const [dialog, setDialog] = useState<"memory" | "help" | "permissions" | "tools" | null>(null);
	const { pages, disabled: off } = useLayout();
	const { AbovePrompt, commands: localCommands } = useWorkspace();
	const { applyTheme } = useDeviceTheme();
	function mayLeaveChat() {
		if (!attachments.length && !uploading && !selectedSkill) return true;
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
				setText(value);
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
		textareaRef.current?.focus();
		if (text.startsWith("/")) setText((current) => (current === text ? "" : current));
		setLiteral(false);
	};
	const selectedIndex = items.length ? Math.min(menuIndex, items.length - 1) : 0;

	// biome-ignore lint/correctness/useExhaustiveDependencies: The input value and menu changes trigger this DOM update.
	useEffect(() => {
		setMenuIndex(0);
	}, [slashQuery, showSkillsMenu]);

	const handleUploadFiles = async (files: FileList | File[]) => {
		if (off.includes("attachments")) return;
		const list = Array.from(files);
		if (list.length === 0 || (!channelId && submitting)) return;
		if (list.length > 6 || uploading) {
			setUploadError(
				uploading ? t("Wait for the current upload to finish.") : t("Choose up to six files at a time."),
			);
			return;
		}
		setUploading(true);
		setUploadError(null);
		const failures: string[] = [];
		for (const file of list) {
			try {
				const dataBase64 = await fileToBase64(file);
				const att = await api.uploadAttachment({
					filename: file.name,
					mimeType: file.type || "application/octet-stream",
					dataBase64,
				});
				setAttachments((prev) => [...prev, att]);
			} catch (error) {
				const reason = error instanceof Error ? error.message : t("Upload failed");
				failures.push(list.length === 1 ? reason : `${file.name}: ${reason}`);
			}
		}
		if (failures.length) setUploadError(failures.join("\n"));
		setUploading(false);
	};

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
	const parsed = !literal && text.startsWith("/") ? commandText(text) : undefined;
	const selected =
		slashQuery !== null
			? matchingSkills[selectedIndex]
			: parsed
				? (commands.find((c) => c.slug === parsed.slug) ?? skills.find((c) => c.slug === parsed.slug))
				: undefined;
	const localAction = selected && "run" in selected ? selected : undefined;
	const canSend =
		(trimmed.length > 0 || attachments.length > 0 || selectedSkill !== null) &&
		(localAction ? !localAction.disabled : !sendPaused) &&
		!uploading &&
		!submitting &&
		!disabled;

	const submit = async (delivery = deliveryMode) => {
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
		const outgoing = { text, attachments, skillSlug: selectedSkill?.slug ?? null, delivery, literal };
		update((current) => ({
			...current,
			submission: outgoing,
			text: "",
			attachments: [],
			skillSlug: null,
			literal: false,
			uploadError: null,
		}));
		setShowSkillsMenu(false);
		let failure: string | undefined;
		try {
			await onSend({
				content: parsed?.args ?? trimmed,
				attachmentIds: attachments.map((a) => a.id),
				skillSlug: selected?.slug ?? selectedSkill?.slug ?? null,
				delivery,
			});
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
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
		if (text || selectedSkill || attachments.length) return;
		const unsent = waiting?.filter((item) => item.status === "unanswered" && ids.has(item.submissionId));
		if (!unsent?.length || unsent.some((item) => item.attachments?.length || item.skillSlug)) return;
		const draft = unsent.map((item) => item.content).join("\n\n");
		setLiteral(draft.startsWith("/"));
		setText(draft);
	}, [busy, waiting, text, selectedSkill, attachments, setLiteral, setText]);

	function dismissCommands() {
		if (text.startsWith("/")) {
			setLiteral(true);
			setUploadError(null);
		}
		setShowSkillsMenu(false);
	}

	const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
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

	const prompt: PromptProps = {
		draft: text,
		busy,
		channelId,
		disabled: draftDisabled,
		replaceDraft(next) {
			if (draftDisabled || typeof next !== "string") return;
			setText(next);
			setLiteral(false);
			setMenuIndex(0);
			setCaret(next.length);
			textareaRef.current?.focus();
		},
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
					label={mentions.length ? mentionLabel : slashQuery === null ? t("Skills") : t("Commands and skills")}
					items={items}
					selected={selectedIndex}
					onSelect={setMenuIndex}
					onChoose={choose}
				/>
			)}
			{(selectedSkill || attachments.length > 0 || uploadError) && (
				<div className="flex max-h-[min(26dvh,12rem)] flex-wrap items-center gap-2 overflow-y-auto overscroll-contain px-3.5 pt-3">
					{selectedSkill && (
						<span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-in-progress/12 px-2.5 py-1 text-xs font-medium text-in-progress">
							<HugeiconsIcon icon={SparklesIcon} size={12} />
							<span className="min-w-0 wrap-anywhere">/{selectedSkill.slug}</span>
							<button
								aria-label={t("Remove skill")}
								className="grid shrink-0 place-items-center rounded-full hover:bg-in-progress/20 p-0.5 pointer-coarse:size-7 cursor-pointer"
								onClick={() => {
									setSkillSlug(null);
									textareaRef.current?.focus();
								}}
								type="button"
							>
								<HugeiconsIcon icon={Cancel01Icon} size={11} />
							</button>
						</span>
					)}
					{attachments.map((att) => (
						<span
							className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-secondary/60 px-2 py-1 text-xs text-foreground"
							key={att.id}
						>
							{att.modality === "image" ? (
								<img alt={att.filename} className="size-6 rounded object-cover" src={att.url} />
							) : (
								<HugeiconsIcon className="text-muted-foreground" icon={File02Icon} size={14} />
							)}
							<span className="max-w-[140px] truncate">{att.filename}</span>
							<span className="text-[10px] text-muted-foreground">{formatBytes(att.sizeBytes)}</span>
							<button
								aria-label={t("Remove {name}", { name: att.filename })}
								className="grid shrink-0 place-items-center rounded hover:bg-accent p-0.5 pointer-coarse:size-7 text-muted-foreground hover:text-foreground cursor-pointer"
								onClick={() => {
									setAttachments((prev) => prev.filter((item) => item.id !== att.id));
									textareaRef.current?.focus();
								}}
								type="button"
							>
								<HugeiconsIcon icon={Cancel01Icon} size={11} />
							</button>
						</span>
					))}
					{uploadError && (
						<span
							role="alert"
							className="order-first min-w-0 text-xs whitespace-pre-line text-destructive wrap-anywhere"
						>
							{uploadError === unknownCommand ? t(unknownCommand) : uploadError}
						</span>
					)}
					{uploadError === unknownCommand && text.startsWith("/") && !literal && (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							title={t("Use as text (Esc)")}
							aria-keyshortcuts="Escape"
							onClick={() => {
								dismissCommands();
								textareaRef.current?.focus();
							}}
						>
							{t("Use as text")}
						</Button>
					)}
				</div>
			)}

			<div className="px-4 pt-3 @max-[30rem]:pt-2">
				{AbovePrompt && <AbovePrompt {...prompt} />}
				<WorkspaceOutlet slot="AbovePrompt" value={prompt} />
				{draftAccessory?.(text)}
				<textarea
					aria-label={t("Message")}
					aria-autocomplete="list"
					aria-controls={popupOpen ? menuId : undefined}
					aria-activedescendant={popupOpen && items.length ? `${menuId}-${selectedIndex}` : undefined}
					className="block min-h-[max(32px,1lh)] @max-[30rem]:min-h-[1lh] max-h-[200px] w-full field-sizing-content resize-none bg-transparent text-base leading-[1.55] text-foreground placeholder:text-muted-foreground/90 outline-none"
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
								disabled={uploading}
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
							className={cn(
								"inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer",
								showSkillsMenu
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:bg-accent hover:text-foreground",
							)}
							onClick={() => {
								setShowSkillsMenu((v) => !v);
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
		</fieldset>
	);
}
