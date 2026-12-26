import { isolatedCommand } from "../../../src/workers/workspace-isolation.js";
import { isUtf8 } from "node:buffer";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { Check } from "typebox/value";
import { TerminalInputSchema } from "@tome/shared";
import { WebSocket } from "ws";
import { scrubbedChildEnv } from "../../../src/security.js";

const PTY_SCROLLBACK_MAX = 128 * 1024;
const PYTHON_PTY_BRIDGE = `
import fcntl, os, pty, select, signal, struct, sys, termios, time

shell = os.environ.get("SHELL") or "/bin/bash"
if not os.path.exists(shell):
    shell = "/bin/sh"

master, slave = pty.openpty()
cols = int(os.environ.get("TOME_PTY_COLS", "100"))
rows = int(os.environ.get("TOME_PTY_ROWS", "28"))
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

pid = os.fork()
if pid == 0:
    os.close(master)
    os.setsid()
    try:
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    except Exception:
        pass
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    if slave > 2:
        os.close(slave)
    if len(sys.argv)>1:
        os.execvp(sys.argv[1],sys.argv[1:])
    os.execvp(shell, [shell, "-i"])
    os._exit(1)

os.close(slave)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
buf = bytearray()
os.set_blocking(master, False)
pending = memoryview(b"")
stop = False

def _handle_stop(_signum, _frame):
    global stop
    stop = True

signal.signal(signal.SIGTERM, _handle_stop)
signal.signal(signal.SIGHUP, _handle_stop)
signal.signal(signal.SIGINT, _handle_stop)

def forward_output():
    data = os.read(master, 8192)
    if not data:
        return False
    while data:
        data = data[os.write(stdout_fd, data):]
    return True

def cleanup():
    try:
        os.killpg(pid, signal.SIGTERM)
    except Exception:
        pass
    deadline = time.monotonic() + 0.35
    while time.monotonic() < deadline:
        try:
            ended, _ = os.waitpid(pid, os.WNOHANG)
            if ended == pid:
                break
        except ChildProcessError:
            break
        time.sleep(0.03)
    else:
        try:
            os.killpg(pid, signal.SIGKILL)
        except Exception:
            pass
    # A program can exit with more than one read still buffered in the PTY.
    try:
        while not stop and forward_output():
            pass
    except OSError:
        pass
    os.close(master)

try:
    while not stop:
        try:
            readers = [master] if pending else [stdin_fd, master]
            rlist, wlist, _ = select.select(readers, [master] if pending else [], [], 0.25)
        except InterruptedError:
            continue
        if master in rlist:
            try:
                if not forward_output():
                    break
            except BlockingIOError:
                pass
            except OSError:
                break
        if master in wlist:
            try:
                pending = pending[os.write(master, pending):]
            except BlockingIOError:
                pass
            except OSError:
                break
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 8192)
            if not chunk:
                break
            buf.extend(chunk)
        while not pending and len(buf) >= 5:
            kind = buf[0]
            length = struct.unpack(">I", buf[1:5])[0]
            if len(buf) < 5 + length:
                break
            payload = bytes(buf[5:5+length])
            del buf[:5+length]
            if kind == 0:
                pending = memoryview(payload)
            elif kind == 1 and len(payload) == 4:
                c, r = struct.unpack(">HH", payload)
                fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
                try:
                    os.killpg(pid, signal.SIGWINCH)
                except Exception:
                    pass
        ended, _ = os.waitpid(pid, os.WNOHANG)
        if ended == pid:
            break
finally:
    cleanup()
`;

class TerminalHistory {
	#buffer?: Buffer;
	#end = 0;
	#length = 0;

	append(chunk: Buffer) {
		this.#buffer ??= Buffer.alloc(PTY_SCROLLBACK_MAX);
		const buffer = this.#buffer;
		if (chunk.length >= buffer.length) {
			chunk.copy(buffer, 0, chunk.length - buffer.length);
			this.#end = 0;
			this.#length = buffer.length;
			return;
		}
		const written = chunk.copy(buffer, this.#end);
		if (written < chunk.length) chunk.copy(buffer, 0, written);
		this.#end = (this.#end + chunk.length) % buffer.length;
		this.#length = Math.min(buffer.length, this.#length + chunk.length);
	}

	snapshot(): Buffer {
		const buffer = this.#buffer;
		if (!buffer) return Buffer.alloc(0);
		if (this.#length < buffer.length) return Buffer.from(buffer.subarray(0, this.#length));
		return Buffer.concat([buffer.subarray(this.#end), buffer.subarray(0, this.#end)]);
	}
}

export interface AgentTerminalSession {
	child: ChildProcess;
	readonly scrollback: Buffer;
	cols: number;
	rows: number;
}

export interface TerminalState {
	terminalClients: Set<WebSocket>;
	terminal: AgentTerminalSession | null;
}
export function terminalInput(platform: NodeJS.Platform, kind: 0 | 1, payload: Buffer) {
	if (platform === "win32") return kind === 0 ? payload.toString("utf8").replace(/\r\n?|\n/g, "\r\n") : undefined;
	const header = Buffer.allocUnsafe(5);
	header.writeUInt8(kind, 0);
	header.writeUInt32BE(payload.length, 1);
	return Buffer.concat([header, payload]);
}

function sendPtyFrame(child: ChildProcess, kind: 0 | 1, payload: Buffer): void {
	if (!child.stdin || child.killed || !child.stdin.writable) return;
	const input = terminalInput(process.platform, kind, payload);
	if (input !== undefined) child.stdin.write(input);
}

export function openTerminal(
	state: TerminalState,
	workspaceDir: string,
	cols: number,
	rows: number,
	attach: readonly string[],
	isolate: boolean,
	changed: () => void,
): AgentTerminalSession {
	if (state.terminal && !state.terminal.child.killed && state.terminal.child.exitCode === null) {
		return state.terminal;
	}
	mkdirSync(workspaceDir, { recursive: true });
	const command =
		process.platform === "win32"
			? attach.length
				? attach
				: [process.env.ComSpec || "cmd.exe", "/d"]
			: ["python3", "-u", "-c", PYTHON_PTY_BRIDGE, ...attach];
	const [bin, ...args] = isolate ? isolatedCommand(workspaceDir, command) : command;
	if (!bin) throw new Error("Missing terminal command.");
	const child = spawn(bin, args, {
		cwd: workspaceDir,
		detached: process.platform !== "win32",
		windowsHide: true,
		env: {
			...scrubbedChildEnv(),
			TERM: "xterm-256color",
			COLORTERM: "truecolor",
			TOME_PTY_COLS: String(cols),
			TOME_PTY_ROWS: String(rows),
		},
		stdio: ["pipe", "pipe", "pipe"],
	});

	const history = new TerminalHistory();
	const session: AgentTerminalSession = {
		child,
		get scrollback() {
			return history.snapshot();
		},
		cols,
		rows,
	};
	state.terminal = session;

	child.stdin?.on("error", () => child.kill());
	const finished = (color: 31 | 90, message: string) => {
		if (state.terminal !== session) return;
		state.terminal = null;
		const notice = Buffer.from(`\r\n\x1b[${color}m[${message}]\x1b[0m\r\n`);
		for (const ws of state.terminalClients) {
			if (ws.readyState === WebSocket.OPEN) ws.send(notice, { binary: true });
		}
		changed();
	};
	child.on("error", (err) => finished(31, `terminal unavailable: ${err.message}`));
	child.on("close", () => finished(90, "shell exited — press any key to restart"));

	const emitOutput = (chunk: Buffer) => {
		if (state.terminal !== session) return;
		history.append(chunk);
		for (const ws of state.terminalClients) {
			if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 2 * 1024 * 1024) {
				ws.send(chunk, { binary: true });
			}
		}
	};
	child.stdout?.on("data", emitOutput);
	if (process.platform === "win32") child.stderr?.on("data", emitOutput);
	else child.stderr?.resume();

	changed();
	return session;
}

export function attachTerminalClient(state: TerminalState, ws: WebSocket, ensure: () => AgentTerminalSession): void {
	const session = ensure();
	state.terminalClients.add(ws);

	if (ws.readyState === WebSocket.OPEN) {
		const bytes = session.scrollback;
		if (bytes.length) {
			// At the history limit the oldest byte may be in the middle of a UTF-8 character.
			let start = 0;
			if (bytes.length === PTY_SCROLLBACK_MAX) {
				while (start < 3 && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
			}
			const retained = bytes.subarray(start);
			if (isUtf8(retained)) ws.send(JSON.stringify({ type: "snapshot", data: retained.toString("utf8") }));
			else {
				// A partial character at the end must reach the same decoder as the next live bytes.
				ws.send(JSON.stringify({ type: "reset" }));
				ws.send(retained, { binary: true });
			}
		}
		ws.send(JSON.stringify({ type: "ready" }));
	}

	ws.on("message", (raw) => {
		try {
			if (!state.terminalClients.has(ws)) return;
			const msg: unknown = JSON.parse(raw.toString());
			if (!Check(TerminalInputSchema, msg)) return ws.close(1007, "Invalid terminal message");
			if (msg.type === "input") {
				sendPtyFrame(ensure().child, 0, Buffer.from(msg.data, "utf8"));
			} else if (state.terminal && msg.cols >= 10 && msg.rows >= 4) {
				const current = state.terminal;
				const cols = Math.min(400, msg.cols);
				const rows = Math.min(200, msg.rows);
				current.cols = cols;
				current.rows = rows;
				const payload = Buffer.allocUnsafe(4);
				payload.writeUInt16BE(cols, 0);
				payload.writeUInt16BE(rows, 2);
				sendPtyFrame(current.child, 1, payload);
			}
		} catch (error) {
			if (error instanceof SyntaxError) ws.close(1007, "Invalid terminal message");
			else ws.close(1011, "Terminal input failed");
		}
	});

	const detach = () => state.terminalClients.delete(ws);
	ws.on("close", detach);
	ws.on("error", detach);
}
