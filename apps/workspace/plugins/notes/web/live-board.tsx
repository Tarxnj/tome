import { useEffect, useLayoutEffect, useState } from "react";
import {
	ArrowLeft01Icon,
	MoreHorizontalIcon,
	FitToScreenIcon,
	MinusSignIcon,
	PlusSignIcon,
	Download01Icon,
	Attachment01Icon,
	UndoIcon,
	RedoIcon,
} from "@hugeicons/core-free-icons";
import { mentionName, type BoardItem, type NoteChange, type NoteGroup } from "@tome/shared";
import { Button, Modal } from "@/components/ui/primitives";
import type { DocumentSelection } from "@/extensions/conversation-views";
import { useLabels } from "@/lib/language";
import { boardSvg } from "../board-svg";
import { drawingFrame, padded } from "../board-geometry";
import { AgentAccess, DocumentActions, type DocumentMenu } from "./document-actions";
import { peerColor } from "./peer-color";
import { BoardButton, BoardTools } from "./board-tools";
import type { Brush } from "./brush";
import { attachBoard, type BoardSession, type BoardView } from "./board-session";
import { BoardSurface } from "./board-surface";
import { camera, centerMarks, fit, saveCamera, startCamera, visibleRegion, type Camera, type Size } from "./board-view";
import "./board.css";

function download(items: BoardItem[], title: string) {
	const svg = boardSvg(items, padded(drawingFrame(items), 32), 1600);
	const link = document.createElement("a");
	const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
	link.href = url;
	link.download = `${title}.svg`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
}

interface BoardProps {
	id: string;
	path: string;
	group: NoteGroup | undefined;
	guest: boolean;
	busy: boolean;
	problem: string;
	back: () => void;
	change: (operation: NoteChange) => Promise<void>;
	attach: DocumentSelection["attachBoard"];
}
export default function LiveBoard({ id, path, group, guest, busy, problem, back, change, attach }: BoardProps) {
	const t = useLabels();
	const [session, setSession] = useState<BoardSession>();
	const [state, publish] = useState<BoardView>();
	const [menu, open] = useState<DocumentMenu>();
	const [changing, setChanging] = useState(false);
	const [follow, setFollow] = useState("");
	const [brush, setBrush] = useState<Brush>({ tool: "pen", color: "chalk", weight: 4, fill: "none" });
	const [node, stage] = useState<HTMLDivElement | null>(null);
	const [size, resize] = useState<Size>();
	const [position, setPosition] = useState(() => startCamera(id));
	const frame = state?.denied ? undefined : state?.frame;
	const owner = !guest && group && { id: group.id, revision: group.revision, document: id };
	const title = frame?.title ?? group?.documents?.find((d) => d.id === id)?.title ?? t("Board");
	const disable = busy || !frame || changing || !!state?.pending || !!state?.disconnected;
	const canDraw = !busy && !changing && !!state?.writable && !state.disconnected;
	const editable = frame?.access === "edit";
	const leader = frame?.people.find((p) => p.clientID === follow);
	const view = leader?.camera && size ? fit(leader.camera, size) : position;

	useEffect(() => {
		const active = attachBoard(`${path}?board=${encodeURIComponent(id)}`, guest, publish);
		setSession(active);
		return () => active.close();
	}, [path, id, guest]);
	useLayoutEffect(() => {
		if (!node) return;
		const measure = () => {
			const { clientWidth: width, clientHeight: height } = node;
			if (width && height) resize({ width, height });
		};
		const observe = new ResizeObserver(measure);
		observe.observe(node);
		measure();
		return () => observe.disconnect();
	}, [node]);
	useLayoutEffect(() => {
		if (!position && size && state && frame) setPosition(centerMarks(state.items, size));
	}, [frame, position, size, state]);
	useEffect(() => {
		if (follow && !leader) setFollow("");
	}, [leader, follow]);
	useEffect(() => {
		if (!position) return;
		const timer = setTimeout(() => saveCamera(id, position), 200);
		return () => clearTimeout(timer);
	}, [position, id]);

	function move(next: Camera) {
		setFollow("");
		setPosition(next);
	}
	function leave() {
		if (
			!state?.pending ||
			!state.disconnected ||
			window.confirm(t("Leave and retry unsaved edits when you reopen the board in this tab?"))
		)
			back();
	}
	const status = state?.denied
		? ""
		: state?.disconnected
			? t("Reconnecting…")
			: !frame
				? t("Opening board…")
				: !editable
					? t("Read only")
					: state?.pending || changing
						? t("Saving…")
						: t("Saved");
	const body = (
		<section className="drawing-panel" aria-label={t("Board")}>
			<header className="drawing-header">
				{!guest && (
					<>
						<BoardButton
							label={t("Back to notes")}
							className="rtl:-scale-x-100"
							icon={ArrowLeft01Icon}
							onClick={leave}
						/>
						<h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight" title={title}>
							{title}
						</h2>
					</>
				)}
				<span role="status" className="drawing-status">
					{status}
				</span>
				{!!frame?.people.length && (
					<fieldset aria-label={t("People on this board")} className="drawing-people">
						{frame.people.map((p) => (
							<button
								type="button"
								key={p.clientID}
								className="drawing-person"
								title={p.name}
								style={{ color: peerColor(p) }}
								disabled={!p.camera}
								aria-pressed={p.clientID === follow}
								aria-label={
									p.clientID === follow
										? t("Stop following {name}", { name: p.name })
										: t("Follow {name}", { name: p.name })
								}
								onClick={() => setFollow(follow === p.clientID ? "" : p.clientID)}
							>
								<span className="truncate">{p.name}</span>
							</button>
						))}
					</fieldset>
				)}
				{owner && (
					<BoardButton
						label={t("Board options")}
						icon={MoreHorizontalIcon}
						aria-expanded={!!menu}
						onClick={() => open(menu ? undefined : "actions")}
					/>
				)}
			</header>
			{owner && menu && (
				<div className="drawing-settings">
					{menu === "actions" && (
						<>
							<AgentAccess
								board
								value={frame?.agent}
								disabled={disable}
								select={(next) => {
									setChanging(true);
									void change({ ...owner, action: "document-access", agent: next }).finally(() => {
										setChanging(false);
										session?.retry();
									});
								}}
							/>
							<p className="mt-2 text-muted-foreground">
								{t(
									"People who can steer this chat can ask tome to use the board. Drawings may reach the model provider.",
								)}
							</p>
						</>
					)}
					<DocumentActions
						board
						owner={owner}
						title={title}
						menu={menu}
						open={open}
						change={change}
						disabled={disable}
						version={frame?.version}
					>
						<BoardButton
							label={t("Download drawing")}
							icon={Download01Icon}
							disabled={!frame || !state?.items.length}
							onClick={() => {
								if (state) download(state.items, title);
							}}
						/>
						<Button
							variant="ghost"
							size="sm"
							disabled={disable || !state?.items.length}
							onClick={() => {
								if (window.confirm(t("Clear every mark for everyone? This cannot be undone."))) {
									open(undefined);
									session?.clear();
								}
							}}
						>
							{t("Clear board")}
						</Button>
					</DocumentActions>
				</div>
			)}
			{(state?.error || problem || state?.warning) && (
				<p role="alert" className="mx-2 mb-1 text-xs text-warning">
					{state?.error ||
						problem ||
						t("The board changed before your edit was saved. Review the latest drawing.")}
				</p>
			)}
			{state?.disconnected && (
				<div className="flex items-center justify-between gap-2 py-1 text-xs text-warning">
					{state.pending && t("Reconnecting… Edits are not saved yet.")}
					<Button size="sm" variant="outline" onClick={session?.retry}>
						{t("Retry now")}
					</Button>
				</div>
			)}
			<div className="drawing-stage" ref={stage}>
				{state && frame && size && view && position && session && (
					<>
						<BoardSurface
							key={frame.token}
							items={state.items}
							version={frame.version}
							peers={frame.people}
							brush={brush}
							setBrush={setBrush}
							session={session}
							position={position}
							view={view}
							size={size}
							move={move}
							canDraw={canDraw}
						/>
						{editable && <BoardTools brush={brush} setBrush={setBrush} disabled={!canDraw} />}
						{!state.items.length && editable && !frame.people.some((p) => p.draft) && (
							<span className="drawing-empty">{t("Draw or add text")}</span>
						)}
						<div className="drawing-bottom">
							<div className="drawing-rail">
								<BoardButton
									label={t("Zoom out")}
									icon={MinusSignIcon}
									onClick={() => move(camera(view.x, view.y, view.zoom / 1.25))}
								/>
								<BoardButton
									label={t("Reset zoom")}
									className="drawing-scale"
									onClick={() => move(camera(view.x, view.y, 1))}
								>
									{view.zoom < 0.001 ? "<0.1" : Number((view.zoom * 100).toFixed(view.zoom < 0.1 ? 1 : 0))}%
								</BoardButton>
								<BoardButton
									label={t("Zoom in")}
									icon={PlusSignIcon}
									onClick={() => move(camera(view.x, view.y, view.zoom * 1.25))}
								/>
								<span className="drawing-divider" />
								<BoardButton
									label={t("Fit drawing")}
									icon={FitToScreenIcon}
									onClick={() => move(centerMarks(state.items, size))}
								/>
							</div>
							{editable && (
								<div className="drawing-rail drawing-history">
									<BoardButton
										label={t("Undo")}
										icon={UndoIcon}
										disabled={!canDraw || !state.canUndo}
										onClick={session.undo}
									/>
									<BoardButton
										label={t("Redo")}
										icon={RedoIcon}
										disabled={!canDraw || !state.canRedo}
										onClick={session.redo}
									/>
								</div>
							)}
							{owner && frame.agent !== "none" && attach && (
								<div className="drawing-rail drawing-attach">
									<BoardButton
										label={t("Attach view")}
										icon={Attachment01Icon}
										disabled={disable}
										onClick={() =>
											attach({
												kind: "Board",
												id,
												name: mentionName(title),
												version: frame.version,
												region: visibleRegion(view, size),
												start: 0,
											})
										}
									>
										<span>{t("Attach view")}</span>
									</BoardButton>
								</div>
							)}
						</div>
					</>
				)}
			</div>
		</section>
	);
	return guest ? (
		<Modal
			title={title}
			open
			onOpenChange={(value) => {
				if (!value) leave();
			}}
			maxWidth="max-w-5xl"
		>
			<div className="flex h-[min(72dvh,54rem)] min-h-0 flex-col">{body}</div>
		</Modal>
	) : (
		body
	);
}
