import { Type, type Static } from "typebox";
export const WorkspaceFileEntrySchema = Type.Object({
	name: Type.String(),
	path: Type.String(),
	kind: Type.Enum(["file", "directory"]),
	sizeBytes: Type.Number(),
	updatedAt: Type.String(),
});
export type WorkspaceFileEntry = Static<typeof WorkspaceFileEntrySchema>;

export const WorkspaceFilePreviewSchema = Type.Object({
	machine: Type.Optional(Type.String()),
	version: Type.Optional(Type.String()),
	path: Type.String(),
	name: Type.String(),
	sizeBytes: Type.Number(),
	mimeType: Type.String(),
	isBinary: Type.Boolean(),
	truncated: Type.Boolean(),
	content: Type.Union([Type.String(), Type.Null()]),
});
export type WorkspaceFilePreview = Static<typeof WorkspaceFilePreviewSchema>;

export const ComputerControlStateSchema = Type.Object({
	agentId: Type.String(),
	holder: Type.Enum(["agent", "human"]),
	browserRunning: Type.Boolean(),
	browserAvailable: Type.Boolean(),
	browserStatus: Type.Enum(["missing", "unverified", "ready", "failed"]),
	currentUrl: Type.Union([Type.String(), Type.Null()]),
	currentTitle: Type.Union([Type.String(), Type.Null()]),
	terminalRunning: Type.Boolean(),
	workspaceDir: Type.String(),
});

export type ComputerControlState = Static<typeof ComputerControlStateSchema>;

export const ComputerActivityEntrySchema = Type.Object({
	id: Type.String(),
	agentId: Type.String(),
	channelId: Type.Union([Type.String(), Type.Null()]),
	kind: Type.Enum(["command", "read_file", "write_file", "list_files", "browser", "send_file"]),
	step: Type.String(),
	subject: Type.String(),
	output: Type.String(),
	exitCode: Type.Optional(Type.Number()),
	failed: Type.Optional(Type.Boolean()),
	refused: Type.Optional(Type.Boolean()),
	at: Type.Number(),
});

export type ComputerActivityEntry = Static<typeof ComputerActivityEntrySchema>;

export const TerminalInputSchema = Type.Union([
	Type.Object({ type: Type.Literal("input"), data: Type.String() }),
	Type.Object({
		type: Type.Literal("resize"),
		cols: Type.Integer({ minimum: 0 }),
		rows: Type.Integer({ minimum: 0 }),
	}),
]);
const bytePosition = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const TerminalUpdateSchema = Type.Union([
	Type.Object({
		type: Type.Literal("scrollback"),
		id: Type.String({ maxLength: 36 }),
		offset: bytePosition,
		end: bytePosition,
		skipped: bytePosition,
		cols: Type.Integer(),
		rows: Type.Integer(),
	}),
	Type.Object({ type: Type.Enum(["ready", "reset", "ended", "revoked"]) }),
	Type.Object({ type: Type.Literal("snapshot"), data: Type.String() }),
]);
export const BrowserUpdateSchema = Type.Union([
	Type.Object({ type: Type.Literal("frame"), data: Type.String(), url: Type.Optional(Type.String()) }),
	Type.Object({ type: Type.Literal("status"), state: ComputerControlStateSchema }),
	Type.Object({ type: Type.Literal("error"), message: Type.String() }),
]);
const point = { x: Type.Optional(Type.Number()), y: Type.Optional(Type.Number()) };
export const BrowserInputSchema = Type.Union([
	Type.Object({
		type: Type.Literal("mouse"),
		...point,
		action: Type.Optional(Type.Enum(["mousePressed", "mouseReleased", "mouseMoved"])),
		button: Type.Optional(Type.Enum(["none", "left", "right", "middle", "back", "forward"])),
		buttons: Type.Optional(Type.Integer()),
		clickCount: Type.Optional(Type.Integer({ minimum: 0 })),
	}),
	Type.Object({
		type: Type.Literal("wheel"),
		...point,
		deltaX: Type.Optional(Type.Number()),
		deltaY: Type.Optional(Type.Number()),
	}),
	Type.Object({
		type: Type.Literal("key"),
		action: Type.Optional(Type.Enum(["keyDown", "keyUp", "char", "rawKeyDown"])),
		key: Type.Optional(Type.String()),
		code: Type.Optional(Type.String()),
		text: Type.Optional(Type.String()),
		modifiers: Type.Optional(Type.Integer()),
	}),
	Type.Object({ type: Type.Literal("navigate"), url: Type.String() }),
	Type.Object({ type: Type.Enum(["back", "forward", "reload"]) }),
]);
export type BrowserInput = Static<typeof BrowserInputSchema>;
