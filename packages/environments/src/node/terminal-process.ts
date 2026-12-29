import { StringDecoder } from "node:string_decoder";

const PYTHON_PTY_BRIDGE = `
import fcntl, os, pty, select, signal, struct, sys, termios, time

shell = os.environ.get("SHELL") or "/bin/bash"
report_foreground = os.environ.pop("TOME_PTY_REPORT", "") == "1"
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
last_status = None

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

def stop_foreground():
    # Job control gives an interactive program its own group. Stop it before
    # the shell exits, while the PTY can still confirm which group owns it.
    try:
        group = os.tcgetpgrp(master)
        if group <= 0 or group == pid:
            return
        os.killpg(group, signal.SIGTERM)
        deadline = time.monotonic() + 0.35
        while os.tcgetpgrp(master) == group:
            if time.monotonic() >= deadline:
                os.killpg(group, signal.SIGKILL)
                break
            time.sleep(0.02)
    except OSError:
        # The job or its controlling terminal has already gone away.
        return

def cleanup():
    stop_foreground()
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
            rlist, wlist, _ = select.select(readers, [master] if pending else [], [], 0.1 if report_foreground else 0.25)
            # Report the job that produced this output before forwarding its bytes.
            if report_foreground:
                try:
                    group = os.tcgetpgrp(master)
                    status = "shell" if group == pid else "program" if group > 0 else "unknown"
                except OSError:
                    status = "unknown"
                if status != last_status:
                    os.write(2, (status + "\\n").encode())
                    last_status = status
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

const windowsLines = (text: string) => text.replace(/\r\n?|\n/g, "\r\n");

// Each viewer has its own byte stream. A frame can end inside a UTF-8 character or a CRLF.
export function terminalWriter(platform: NodeJS.Platform) {
	if (platform !== "win32") return (chunk: Buffer) => terminalInput(platform, 0, chunk);
	const decoder = new StringDecoder("utf8");
	let afterCR = false;
	return (chunk: Buffer) => {
		const text = decoder.write(chunk);
		if (!text) return "";
		const start = afterCR && text.startsWith("\n") ? 1 : 0;
		afterCR = text.endsWith("\r");
		return windowsLines(text.slice(start));
	};
}

export function terminalInput(platform: NodeJS.Platform, kind: 0 | 1, payload: Buffer) {
	if (platform === "win32") return kind === 0 ? windowsLines(payload.toString("utf8")) : undefined;
	const header = Buffer.allocUnsafe(5);
	header.writeUInt8(kind, 0);
	header.writeUInt32BE(payload.length, 1);
	return Buffer.concat([header, payload]);
}

/** The host can wrap this argv in its own containment policy before spawning it. */
export function terminalCommand(attach: readonly string[] = []) {
	return process.platform === "win32"
		? attach.length
			? attach
			: [process.env.ComSpec || "cmd.exe", "/d"]
		: ["python3", "-u", "-c", PYTHON_PTY_BRIDGE, ...attach];
}

export function checkTerminalSize(columns: number, rows: number) {
	if (
		!Number.isSafeInteger(columns) ||
		columns < 1 ||
		columns > 65535 ||
		!Number.isSafeInteger(rows) ||
		rows < 1 ||
		rows > 65535
	)
		throw new RangeError("Invalid terminal dimensions.");
}

export function terminalResize(columns: number, rows: number) {
	checkTerminalSize(columns, rows);
	const payload = Buffer.allocUnsafe(4);
	payload.writeUInt16BE(columns, 0);
	payload.writeUInt16BE(rows, 2);
	return payload;
}
