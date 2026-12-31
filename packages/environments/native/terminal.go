//go:build (linux && !android) || darwin

package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

const terminalHistorySize = 128 * 1024
const terminalIdle = 30 * time.Minute
const terminalFinal = time.Minute
const terminalFrame = 256 * 1024

type terminalRequest struct {
	Action   string `json:"action"`
	Scope    string `json:"scope"`
	Cwd      string `json:"cwd"`
	Name     string `json:"name"`
	Instance string `json:"instance"`
	Offset   int64  `json:"offset"`
	Data     []byte `json:"data"`
}

var terminalName = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_-]{0,47}$`)

// SSH authenticates the remote account. Only that account may enter this
// directory, and every request is tied to one workspace and one caller scope.
func terminalDirectory() (string, error) {
	dir := fmt.Sprintf("/tmp/tome-pty-%d", os.Geteuid())
	if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
		return "", err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if !info.IsDir() || info.Mode().Perm() != 0700 || int(info.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() {
		return "", invalid("Expected a private terminal directory")
	}
	return dir, nil
}

func (q terminalRequest) endpoint() (string, error) {
	if !sha256Pattern.MatchString(q.Scope) || !filepath.IsAbs(q.Cwd) || strings.ContainsRune(q.Cwd, 0) {
		return "", invalid("Invalid terminal scope")
	}
	if q.Action != "list" && !terminalName.MatchString(q.Name) {
		return "", invalid("Invalid terminal name")
	}
	dir, err := terminalDirectory()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, fmt.Sprintf("%x", sha256.Sum256([]byte(q.Scope+"\x00"+q.Cwd)))), nil
}

func terminalOperation(ctx context.Context, r request) (any, error) {
	action, err := arg[string](r, 0)
	if err != nil {
		return nil, err
	}
	if action == "capabilities" {
		if _, err := terminalDirectory(); err == nil {
			if master, slave, err := openPTY(); err == nil {
				master.Close()
				slave.Close()
				return map[string]int{"version": 1, "history": terminalHistorySize, "idleSeconds": int(terminalIdle.Seconds())}, nil
			}
		}
		return map[string]int{"version": 0}, nil
	}
	q, err := arg[terminalRequest](r, 1)
	if err != nil || action == "attach" || len(q.Data) > 65536 {
		return nil, invalid("Invalid terminal request")
	}
	q.Cwd, q.Action = r.Cwd, action
	c, err := q.dial()
	if err != nil {
		if noTerminalOwner(err) && action == "list" {
			return map[string]any{"names": []string{}}, nil
		}
		if noTerminalOwner(err) {
			return ended, nil
		}
		return nil, err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	var reply json.RawMessage
	err = json.NewDecoder(io.LimitReader(c, terminalFrame)).Decode(&reply)
	return reply, err
}

func noTerminalOwner(err error) bool {
	return errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED)
}

func (q terminalRequest) dial() (net.Conn, error) {
	path, err := q.endpoint()
	if err != nil {
		return nil, err
	}
	c, err := net.DialTimeout("unix", path, time.Second)
	if noTerminalOwner(err) && q.Action == "open" {
		c, err = startOwner(path, q)
	}
	if err != nil {
		return nil, err
	}
	c.SetDeadline(time.Now().Add(8 * time.Second))
	if err = json.NewEncoder(c).Encode(q); err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

func startOwner(path string, q terminalRequest) (net.Conn, error) {
	// Serialize stale socket replacement across simultaneous SSH connections.
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	if err = syscall.Flock(int(dir.Fd()), syscall.LOCK_EX); err != nil {
		return nil, err
	}
	if c, err := net.DialTimeout("unix", path, time.Second); !noTerminalOwner(err) {
		return c, err
	}
	if err = os.Remove(path); err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	bin, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(bin, "--terminal-owner")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	body, err := json.Marshal(terminalRequest{Cwd: q.Cwd, Scope: q.Scope})
	if err != nil {
		return nil, err
	}
	cmd.Stdin = strings.NewReader(string(body))
	ready, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	var b [1]byte
	_, err = io.ReadFull(ready, b[:])
	go cmd.Wait()
	if err != nil || b[0] != 1 {
		return nil, invalid("Could not start terminal service")
	}
	return net.DialTimeout("unix", path, time.Second)
}

var ended = map[string]bool{"ended": true}

// Consume the newline too. A JSON decoder can leave it in the next input
// frame, or read ahead and swallow a viewer's first resize.
func readAttachment(input *bufio.Reader) (terminalRequest, error) {
	var q terminalRequest
	header, err := input.ReadSlice('\n')
	if err == nil {
		err = json.Unmarshal(header, &q)
	}
	q.Action = "attach"
	return q, err
}

func terminalCommand(arg string) bool {
	switch arg {
	case "--terminal-owner":
		var init terminalRequest
		if json.NewDecoder(io.LimitReader(os.Stdin, terminalFrame)).Decode(&init) != nil || serveTerminals(init.Scope, init.Cwd) != nil {
			os.Exit(1)
		}
	case "--terminal-attach":
		input := bufio.NewReaderSize(os.Stdin, 32*1024)
		q, err := readAttachment(input)
		if err != nil {
			os.Exit(1)
		}
		c, err := q.dial()
		if noTerminalOwner(err) {
			json.NewEncoder(os.Stdout).Encode(ended)
			return true
		}
		if err != nil {
			os.Exit(1)
		}
		defer c.Close()
		c.SetDeadline(time.Time{})
		go func() { io.Copy(c, input); c.Close() }()
		io.Copy(os.Stdout, c)
	default:
		return false
	}
	return true
}

type terminalOwner struct {
	mu     sync.Mutex
	shells map[string]*terminalShell
}

func serveTerminals(scope, cwd string) error {
	path, err := (terminalRequest{Action: "list", Scope: scope, Cwd: cwd}).endpoint()
	if err != nil {
		return err
	}
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return err
	}
	defer listener.Close()
	owner := terminalOwner{shells: map[string]*terminalShell{}}
	os.Stdout.Write([]byte{1})
	os.Stdout.Close()
	next := time.Now().Add(time.Second)
	for {
		if !time.Now().Before(next) {
			owner.mu.Lock()
			for name, shell := range owner.shells {
				if shell.expire(time.Now()) {
					delete(owner.shells, name)
				}
			}
			empty := len(owner.shells) == 0
			owner.mu.Unlock()
			if empty {
				return nil
			}
			next = time.Now().Add(time.Second)
		}
		listener.SetDeadline(next)
		c, err := listener.Accept()
		if errors.Is(err, os.ErrDeadlineExceeded) {
			continue
		}
		if err != nil {
			return err
		}
		go func() {
			defer c.Close()
			c.SetDeadline(time.Now().Add(8 * time.Second))
			var q terminalRequest
			input := bufio.NewScanner(c)
			input.Buffer(nil, terminalFrame)
			if !input.Scan() || json.Unmarshal(input.Bytes(), &q) != nil || q.Scope != scope || q.Cwd != cwd {
				return
			}
			if q.Action != "list" && !terminalName.MatchString(q.Name) {
				return
			}
			reply, err := owner.request(q, c, input)
			if err != nil {
				reply = map[string]string{"error": err.Error()}
			}
			if reply != nil {
				json.NewEncoder(c).Encode(reply)
			}
		}()
	}
}

func (o *terminalOwner) request(q terminalRequest, c net.Conn, input *bufio.Scanner) (any, error) {
	o.mu.Lock()
	shell := o.shells[q.Name]
	if q.Action == "list" {
		defer o.mu.Unlock()
		names := []string{}
		for name, s := range o.shells {
			if s.live() {
				names = append(names, name)
			}
		}
		sort.Strings(names)
		return map[string]any{"names": names}, nil
	}
	if q.Action == "open" {
		defer o.mu.Unlock()
		if shell != nil && shell.live() {
			return nil, invalid("Terminal is already open")
		}
		if shell == nil && len(o.shells) >= 32 {
			return nil, invalid("Too many terminal sessions")
		}
		started, err := newTerminalShell(q.Cwd)
		if err != nil {
			return nil, err
		}
		o.shells[q.Name] = started
		return map[string]bool{"ok": true}, nil
	}
	o.mu.Unlock()
	if shell == nil {
		return ended, nil
	}
	switch q.Action {
	case "close":
		if q.Instance != "" && q.Instance != shell.id {
			return ended, nil
		}
		shell.stop()
		<-shell.done
	case "input":
		if err := shell.write(q.Data); err != nil {
			return nil, err
		}
	case "read":
		return shell.read(q)
	case "attach":
		return shell.attach(c, q, input)
	default:
		return nil, invalid("Unknown terminal action")
	}
	return map[string]bool{"ok": true}, nil
}

func readTerminalInput(scanner *bufio.Scanner, s *terminalShell) {
	for scanner.Scan() {
		var frame struct {
			Data    []byte `json:"data"`
			Columns uint16 `json:"columns"`
			Rows    uint16 `json:"rows"`
		}
		if json.Unmarshal(scanner.Bytes(), &frame) != nil {
			return
		}
		if frame.Data != nil {
			if s.write(frame.Data) != nil {
				return
			}
		} else if s.resize(frame.Columns, frame.Rows) != nil {
			return
		}
	}
}
