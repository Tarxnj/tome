import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type PointerEvent as ReactPointerEvent,
	type KeyboardEvent,
} from "react";
import {
	boardBatchLimit,
	boardLabelLimit,
	type BoardItem,
	type BoardPeer,
	type BoardPoint,
	type BoardShape,
} from "@tome/shared";
import { useLabels } from "@/lib/language";
import { BoardButton, boardToolLabel } from "./board-tools";
import type { BoardSession } from "./board-session";
import { AgentTrail, Collaborators, Marks, Paint, Selected } from "./board-layer";
import { scaleGesture, sketch, startPinch, type Drag, type Marked, type Writing } from "./board-gestures";
import { type Brush, keys } from "./brush";
import {
	camera,
	centerMarks,
	onBoard,
	onScreen,
	translate,
	visibleRegion,
	zoomAt,
	type Camera,
	type Size,
} from "./board-view";
import { Delete02Icon, PencilEdit01Icon } from "@hugeicons/core-free-icons";

const empty = new Set<string>();

interface SurfaceProps {
	items: BoardItem[];
	version: number;
	peers: BoardPeer[];
	brush: Brush;
	setBrush: (value: Brush) => void;
	session: BoardSession;
	position: Camera;
	view: Camera;
	size: Size;
	move: (c: Camera) => void;
	canDraw: boolean;
}

function marked(item: BoardItem | undefined): item is Marked {
	return !!item?.shape;
}
function offset(root: Element, e: { clientX: number; clientY: number }) {
	const rect = root.getBoundingClientRect();
	return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

type Pointer = ReactPointerEvent<HTMLDivElement>;
type Editing = { shape: Writing; id: string; version: number };

export function BoardSurface({
	items,
	version,
	peers,
	brush,
	setBrush,
	session,
	position,
	view,
	size,
	move,
	canDraw,
}: SurfaceProps) {
	const t = useLabels();
	const [first] = useState(version);
	const root = useRef<HTMLDivElement>(null);
	const space = useRef(false);
	const drag = useRef<Drag>(undefined);
	const pointers = useRef(new Map<number, BoardPoint>()).current;
	const [selected, setSelected] = useState("");
	const [editing, edit] = useState<Editing>();
	const [draft, preview] = useState<BoardShape>();
	const [hidden, hide] = useState<ReadonlySet<string>>(empty);
	const pointer = useRef<BoardPoint>(undefined);
	const mode = canDraw ? brush.tool : "hand";
	const active = mode === "select" ? items.find((m) => m.id === selected) : undefined;
	const hit = mode === "erase" || mode === "select";
	const live = useRef({ move, view, size });
	live.current = { move, view, size };

	// Following is local. Sending the fitted view back makes two followers zoom out on every round trip.
	const share = useCallback(
		(point?: BoardPoint, shape?: BoardShape) => {
			pointer.current = point;
			session.motion({
				camera: visibleRegion(position, size),
				...(point && { pointer: point }),
				...(shape && { draft: shape }),
			});
		},
		[session, position, size],
	);
	useEffect(() => {
		share(pointer.current, canDraw ? draft : undefined);
	}, [share, draft, canDraw]);
	useEffect(() => {
		const element = root.current;
		if (!element) return;
		function zoom(event: WheelEvent) {
			event.preventDefault();
			const { view, size, move } = live.current;
			const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1;
			if ((event.ctrlKey || event.metaKey) && element) {
				move(zoomAt(view, size, offset(element, event), Math.exp(-event.deltaY * factor * 0.008)));
			} else {
				const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX,
					dy = event.shiftKey ? 0 : event.deltaY;
				move(camera(view.x + (dx * factor) / view.zoom, view.y + (dy * factor) / view.zoom, view.zoom));
			}
		}
		element.addEventListener("wheel", zoom, { passive: false });
		return () => element.removeEventListener("wheel", zoom);
	}, []);
	function erase(action: Extract<Drag, { type: "erase" }>, e: Pointer) {
		const id = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-mark]")?.getAttribute("data-mark");
		const mark = id ? items.find((item) => item.id === id) : undefined;
		if (mark && !action.marks.has(mark.id) && action.marks.size < boardBatchLimit) {
			action.marks.set(mark.id, mark);
			hide(new Set(action.marks.keys()));
		}
	}
	function reset() {
		drag.current = undefined;
		preview(undefined);
		hide(empty);
		share();
	}
	function start(e: Pointer) {
		if (e.button !== 0 && e.button !== 1) return;
		if (editing) return;
		e.preventDefault();
		e.currentTarget.focus({ preventScroll: true });
		e.currentTarget.setPointerCapture(e.pointerId);
		const local = offset(e.currentTarget, e);
		pointers.set(e.pointerId, local);
		move(view);
		const [a, b] = pointers.values();
		if (a && b) {
			reset();
			drag.current = startPinch(a, b, view, size);
			return;
		}
		const at = onBoard(local, view, size);
		if (e.button === 1 || space.current || mode === "hand") {
			drag.current = { type: "pan", start: local, view };
			return;
		}
		share(at);
		if (mode === "erase") {
			const action: Drag = { type: "erase", marks: new Map() };
			drag.current = action;
			erase(action, e);
		} else if (mode === "select") {
			const target = e.target instanceof Element ? e.target : null;
			const sizing = target?.closest("[data-stretch]");
			const id = target?.closest("[data-mark]")?.getAttribute("data-mark") ?? "";
			const mark = sizing ? active : items.find((item) => item.id === id);
			setSelected(mark?.id ?? "");
			drag.current = marked(mark)
				? { type: sizing ? "resize" : "move", mark, start: at }
				: { type: "pan", start: local, view };
		} else if (mode === "text") {
			drag.current = { type: "type", start: at };
		} else {
			const action: Drag = { type: "draw", start: at, brush: { ...brush, tool: mode }, points: [] };
			drag.current = action;
			preview(sketch(action, at, view.zoom));
		}
	}
	function motion(e: Pointer) {
		const local = offset(e.currentTarget, e);
		if (pointers.has(e.pointerId)) pointers.set(e.pointerId, local);
		const at = onBoard(local, view, size);
		const action = drag.current;
		if (!action) {
			share(at);
			return;
		}
		if (action.type === "pinch") {
			const [a, b] = pointers.values();
			if (a && b) move(scaleGesture(action, a, b, size));
			return;
		}
		if (action.type === "pan") {
			const from = action.view;
			move(
				camera(
					from.x - (local.x - action.start.x) / from.zoom,
					from.y - (local.y - action.start.y) / from.zoom,
					from.zoom,
				),
			);
			return;
		}
		if (!canDraw) return;
		if (action.type === "erase") {
			erase(action, e);
			share(at);
		} else if (action.type !== "type") {
			const drawing = sketch(action, at, view.zoom);
			preview(drawing);
			if (action.type !== "draw" && drawing && !hidden.has(action.mark.id)) hide(new Set([action.mark.id]));
			share(at, drawing);
		}
	}
	function end(e: Pointer) {
		const action = drag.current;
		pointers.delete(e.pointerId);
		if (!action) return;
		reset();
		const remaining = pointers.values().next().value;
		if (action.type === "pinch" && remaining) {
			drag.current = { type: "pan", start: remaining, view };
			return;
		}
		if (!canDraw || e.type !== "pointerup" || action.type === "pinch" || action.type === "pan") return;
		if (action.type === "erase") {
			if (action.marks.size) session.change([...action.marks.values()].map(({ id, version }) => ({ id, version })));
		} else if (action.type === "type") {
			writeLabel(action.start);
		} else {
			const at = onBoard(offset(e.currentTarget, e), view, size);
			const shape = sketch(action, at, view.zoom, true);
			if (shape)
				session.change([
					{
						id: action.type === "draw" ? crypto.randomUUID() : action.mark.id,
						version: action.type === "draw" ? 0 : action.mark.version,
						shape,
					},
				]);
		}
	}
	function writeLabel(at: BoardPoint) {
		edit({
			id: crypto.randomUUID(),
			version: 0,
			shape: {
				type: "text",
				...at,
				color: brush.color,
				text: "",
				size: brush.weight === 2 ? 18 : brush.weight === 4 ? 24 : 36,
			},
		});
	}
	function insertShape() {
		if (mode === "hand" || mode === "erase" || mode === "select") return;
		const center = { x: view.x, y: view.y };
		if (mode === "text") return writeLabel(center);
		const from = onBoard({ x: size.width * 0.35, y: size.height * 0.42 }, view, size);
		const to = onBoard({ x: size.width * 0.65, y: size.height * 0.58 }, view, size);
		const shape = sketch(
			{ type: "draw", brush: { ...brush, tool: mode }, start: from, points: [] },
			mode === "pen" ? center : to,
			view.zoom,
		);
		if (!shape) return;
		const id = crypto.randomUUID();
		session.change([{ id, version: 0, shape }]);
		setBrush({ ...brush, tool: "select" });
		setSelected(id);
	}
	function remove() {
		if (active && canDraw) {
			session.change([{ id: active.id, version: active.version }]);
			setSelected("");
		}
	}
	function revise() {
		if (active?.shape?.type === "text" && canDraw)
			edit({ id: active.id, version: active.version, shape: active.shape });
	}
	function keyboard(e: KeyboardEvent<HTMLDivElement>) {
		if (e.altKey) return;
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		const step = e.shiftKey ? 20 : 2;
		const dx = (key === "arrowright" ? step : key === "arrowleft" ? -step : 0) / view.zoom;
		const dy = (key === "arrowdown" ? step : key === "arrowup" ? -step : 0) / view.zoom;
		if (key === "escape") {
			if (!drag.current && !active) return;
			reset();
			setSelected("");
		} else if (key === " ") {
			space.current = true;
		} else if (mod && key === "z" && canDraw) {
			if (e.shiftKey) session.redo();
			else session.undo();
		} else if (mod && key === "y" && canDraw) session.redo();
		else if (mod) return;
		else if (key === "0") move(centerMarks(items, size));
		else if (key === "1") move(camera(view.x, view.y, 1));
		else if (key === "+" || key === "=" || key === "-")
			move(camera(view.x, view.y, view.zoom * (key === "-" ? 0.8 : 1.25)));
		else if (dx || dy) {
			if (marked(active))
				session.change([{ id: active.id, version: active.version, shape: translate(active.shape, dx, dy) }]);
			else move(camera(view.x + dx * 8, view.y + dy * 8, view.zoom));
		} else if ((key === "backspace" || key === "delete") && active) remove();
		else if (key === "enter" && active) revise();
		else if (canDraw && key === "enter") insertShape();
		else if (mode === "select" && items.length && ["pageup", "pagedown", "home", "end"].includes(key)) {
			const index = items.findIndex((item) => item.id === selected);
			const last = items.length - 1;
			const next =
				key === "home"
					? 0
					: key === "end"
						? last
						: key === "pageup"
							? index <= 0
								? last
								: index - 1
							: (index + 1) % items.length;
			setSelected(items[next]?.id ?? "");
		} else {
			const tool = keys[key];
			if (!canDraw || !tool) return;
			setBrush({ ...brush, tool });
		}
		e.preventDefault();
		e.stopPropagation();
	}
	const labelPos = editing ? onScreen(editing.shape, view, size) : undefined;
	const grid = 24 * 2 ** (Math.log2(view.zoom) % 1);
	const origin = onScreen({ x: 0, y: 0 }, view, size);

	return (
		<>
			<div
				className="drawing-surface"
				role="application"
				aria-label={t("Drawing board")}
				aria-description={
					canDraw
						? t("Press V to select, Page Up or Page Down to move between marks, and Tab to leave the board.")
						: t("Use arrow keys to pan and + or − to zoom.")
				}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: The drawing surface needs focus for keyboard editing, panning and zooming.
				tabIndex={0}
				ref={root}
				style={{
					backgroundSize: `${grid}px ${grid}px`,
					backgroundPosition: `${origin.x % grid}px ${origin.y % grid}px`,
				}}
				data-tool={mode}
				onPointerDown={start}
				onPointerMove={motion}
				onPointerUp={end}
				onPointerCancel={end}
				onLostPointerCapture={(e) => {
					if (pointers.has(e.pointerId)) end(e);
				}}
				onPointerLeave={() => {
					if (!drag.current) share();
				}}
				onKeyDown={keyboard}
				onKeyUp={(e) => {
					if (e.key === " ") space.current = false;
				}}
				onBlur={() => {
					space.current = false;
				}}
				onDoubleClick={revise}
			>
				<svg
					aria-hidden="true"
					width="100%"
					height="100%"
					strokeLinecap="round"
					strokeLinejoin="round"
					direction="ltr"
				>
					<g
						transform={`translate(${size.width / 2} ${size.height / 2}) scale(${view.zoom}) translate(${-view.x} ${-view.y})`}
					>
						<Marks items={items} first={first} hidden={hidden} hit={hit} />
						{active?.shape && !hidden.has(active.id) && <Selected shape={active.shape} zoom={view.zoom} />}
						{draft && canDraw && (
							<g pointerEvents="none">
								<Paint shape={draft} />
							</g>
						)}
						{version > first && <AgentTrail key={version} items={items} version={version} zoom={view.zoom} />}
						<Collaborators peers={peers} zoom={view.zoom} />
					</g>
				</svg>
			</div>
			<span className="sr-only" role="status" aria-atomic="true">
				{active?.shape &&
					[
						t(boardToolLabel(active.shape.type)),
						items.indexOf(active) + 1,
						active.shape.type === "text" ? active.shape.text : "",
					].join(" ")}
			</span>
			{active && !editing && (
				<div className="drawing-rail drawing-selection">
					{active.shape?.type === "text" && (
						<BoardButton label={t("Edit")} icon={PencilEdit01Icon} onClick={revise} />
					)}
					<BoardButton label={t("Delete")} icon={Delete02Icon} onClick={remove} />
				</div>
			)}
			{canDraw && editing && labelPos && (
				<LabelEditor
					initial={editing.shape.text}
					pos={labelPos}
					size={size}
					finish={(value) => {
						if (value !== undefined) session.change([{ ...editing, shape: { ...editing.shape, text: value } }]);
						edit(undefined);
						root.current?.focus({ preventScroll: true });
					}}
				/>
			)}
		</>
	);
}
function LabelEditor({
	initial,
	pos,
	size,
	finish,
}: {
	initial: string;
	pos: BoardPoint;
	size: Size;
	finish: (text?: string) => void;
}) {
	const t = useLabels();
	const [value, set] = useState(initial);
	const input = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		input.current?.focus();
	}, []);
	const width = Math.min(258, size.width - 16);
	const left = Math.max(8, Math.min(pos.x - 14, size.width - width - 8)),
		top = Math.max(8, Math.min(pos.y - 14, size.height - 152));
	return (
		<form
			className="drawing-label"
			style={{ top, left, width }}
			onSubmit={(e) => {
				e.preventDefault();
				if (value.trim()) finish(value);
			}}
		>
			<textarea
				dir="auto"
				ref={input}
				aria-label={t("Board text")}
				value={value}
				maxLength={boardLabelLimit}
				placeholder={t("Board text")}
				onChange={(e) => set(e.target.value)}
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === "Escape") {
						e.preventDefault();
						finish();
					} else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
						e.preventDefault();
						if (value.trim()) finish(value);
					}
				}}
			/>
			<div className="flex justify-end items-center gap-2">
				<button type="button" className="rounded-md px-3 py-2 hover:bg-accent" onClick={() => finish()}>
					{t("Cancel")}
				</button>
				<button
					type="submit"
					className="rounded-md px-3 py-2 bg-foreground text-background disabled:opacity-50"
					disabled={!value.trim()}
				>
					{initial ? t("Apply") : t("Add")}
				</button>
			</div>
		</form>
	);
}
