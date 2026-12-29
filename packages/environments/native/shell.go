package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type outputWindow struct {
	MaxBytes       float64 `json:"maxBytes"`
	MaxLines       float64 `json:"maxLines"`
	MinIntervalMs  float64 `json:"minIntervalMs"`
	BytesPerSecond float64 `json:"bytesPerSecond"`
}
type shellOptions struct {
	Cwd        string            `json:"cwd"`
	Env        map[string]string `json:"env"`
	InheritEnv *bool             `json:"inheritEnv"`
	Timeout    *float64          `json:"timeout"`
	Window     *outputWindow     `json:"window"`
	Spill      *struct {
		AfterBytes float64 `json:"afterBytes"`
		AfterLines float64 `json:"afterLines"`
	} `json:"spill"`
}
type segment struct {
	stream string
	data   []byte
}
type capture struct {
	mu            sync.Mutex
	worker        *worker
	id            int64
	window        *outputWindow
	ready         time.Time
	segments      []segment
	pendingBytes  int
	pendingLines  int
	skippedBytes  int
	skippedLines  int
	skippedEnd    bool
	skippedStream string
	prefix        []byte
	total         int
	lines         int
	options       shellOptions
	spill         *os.File
	err           error
	cancel        context.CancelFunc
}

func (c *capture) emit(stream string, data []byte, skip bool) {
	info := map[string]any{"stream": stream}
	if skip {
		info["skipped"] = map[string]any{"bytes": c.skippedBytes, "newlines": c.skippedLines, "endsWithNewline": c.skippedEnd}
	}
	c.worker.send(map[string]any{"id": c.id, "kind": "output", "text": string(data), "info": info})
}
func (c *capture) flushLocked() {
	if len(c.segments) == 0 && c.skippedBytes == 0 {
		return
	}
	for i, s := range c.segments {
		c.emit(s.stream, s.data, i == 0 && c.skippedBytes > 0)
	}
	if len(c.segments) == 0 && c.skippedBytes > 0 {
		c.emit(c.skippedStream, nil, true)
	}
	c.segments = nil
	c.skippedBytes = 0
	c.skippedLines = 0
	c.skippedEnd = false
	if c.window != nil {
		delay := time.Duration(c.window.MinIntervalMs) * time.Millisecond
		if c.window.BytesPerSecond > 0 {
			pace := time.Duration(float64(c.pendingBytes) * float64(time.Second) / c.window.BytesPerSecond)
			if pace > delay {
				delay = pace
			}
		}
		c.ready = time.Now().Add(delay)
	}
	c.pendingBytes, c.pendingLines = 0, 0
}
func (c *capture) push(stream string, data []byte, raw []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.err != nil {
		return
	}
	if limits := c.options.Spill; limits != nil && len(raw) > 0 {
		c.total += len(raw)
		c.lines += bytes.Count(raw, []byte{'\n'})
		if c.spill == nil {
			c.prefix = append(c.prefix, raw...)
			lines := c.lines
			if raw[len(raw)-1] != '\n' {
				lines++
			}
			if float64(c.total) > limits.AfterBytes || float64(lines) > limits.AfterLines {
				c.spill, c.err = c.worker.tempFile("tome-output-", ".log")
				if c.err == nil {
					_, c.err = c.spill.Write(c.prefix)
				}
				c.prefix = nil
			}
		} else {
			_, c.err = c.spill.Write(raw)
		}
		if c.err != nil {
			c.cancel()
			return
		}
	}
	if len(data) == 0 {
		return
	}
	if c.window == nil {
		c.emit(stream, data, false)
		return
	}
	n := len(c.segments)
	if n > 0 && c.segments[n-1].stream == stream {
		c.segments[n-1].data = append(c.segments[n-1].data, data...)
	} else {
		c.segments = append(c.segments, segment{stream, data})
	}
	c.pendingBytes += len(data)
	c.pendingLines += bytes.Count(data, []byte{'\n'})
	c.trim()
	if time.Now().After(c.ready) {
		c.flushLocked()
	}
}

func (c *capture) trim() {
	for len(c.segments) > 0 {
		head := &c.segments[0]
		cut := c.window.drop(head.data, c.pendingBytes, c.pendingLines)
		if cut == 0 {
			return
		}
		lines := bytes.Count(head.data[:cut], []byte{'\n'})
		c.pendingBytes -= cut
		c.pendingLines -= lines
		c.skippedBytes += cut
		c.skippedLines += lines
		c.skippedEnd = head.data[cut-1] == '\n'
		c.skippedStream = head.stream
		if cut < len(head.data) {
			head.data = head.data[cut:]
			return
		}
		*head = segment{}
		c.segments = c.segments[1:]
	}
}

// Leave one boundary character or newline so the final tail can account
// for a partial line. Only inspect the prefix that is about to be evicted.
func (w outputWindow) drop(head []byte, size, lines int) int {
	cut := max(0, size-int(w.MaxBytes)-1)
	if w.MaxBytes == 0 || w.MaxLines == 0 || cut >= len(head) {
		return len(head)
	}
	for cut > 0 && !utf8.RuneStart(head[cut]) {
		cut--
	}
	start := 0
	for lines > int(w.MaxLines) {
		i := bytes.IndexByte(head[start:], '\n')
		if i < 0 {
			return len(head)
		}
		start += i + 1
		cut = max(cut, start-1)
		lines--
	}
	return cut
}

type streamWriter struct {
	capture *capture
	stream  string
	pending []byte
	started bool
}

func (s *streamWriter) Write(b []byte) (int, error) {
	data := append(s.pending, b...)
	end := len(data)
	// Only a partial trailing rune has to wait for another write.
	for start := end - 1; start >= 0 && end-start < utf8.UTFMax; start-- {
		if utf8.RuneStart(data[start]) {
			if !utf8.FullRune(data[start:]) {
				end = start
			}
			break
		}
	}
	s.pending = append([]byte(nil), data[end:]...)
	chunk := data[:end]
	if !s.started {
		chunk = bytesTrimBOM(chunk)
	}
	if !utf8.Valid(chunk) {
		chunk = []byte(text(chunk, false))
	}
	s.capture.push(s.stream, chunk, b)
	s.started = s.started || end > 0
	return len(b), nil
}
func (s *streamWriter) finish() {
	if len(s.pending) > 0 {
		s.capture.push(s.stream, []byte(text(s.pending, false)), nil)
		s.pending = nil
	}
}
func executable(name, cwd string, env map[string]string) (string, error) {
	if filepath.Base(name) != name || filepath.VolumeName(name) != "" {
		return name, nil
	}
	path, set := env["PATH"]
	if !set {
		path = "/usr/bin:/bin"
		if runtime.GOOS == "windows" {
			path = os.Getenv("PATH")
		} else if runtime.GOOS == "android" {
			path = "/system/bin"
		}
	}
	dirs := strings.Split(path, string(os.PathListSeparator))
	if runtime.GOOS == "windows" {
		dirs = append([]string{cwd}, filepath.SplitList(path)...)
	}
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) {
			dir = filepath.Join(cwd, dir)
		}
		if found, err := exec.LookPath(filepath.Join(dir, name)); err == nil {
			return found, nil
		}
	}
	return "", &exec.Error{Name: name, Err: exec.ErrNotFound}
}

func (w *worker) execute(parent context.Context, r request) any {
	opts, err := arg[shellOptions](r, 1)
	if err != nil {
		return failed(&failure{Code: "spawn_error", Message: err.Error()}, "")
	}
	if opts.Timeout != nil && (*opts.Timeout <= 0 || *opts.Timeout > 2147483.647) {
		return failed(&failure{Code: "timeout", Message: "Invalid timeout"}, "")
	}
	if opts.Window != nil {
		v := opts.Window
		if !natural(v.MaxBytes) || !natural(v.MaxLines) || v.MaxBytes > maxFrame/2 || v.MinIntervalMs < 0 || v.BytesPerSecond < 0 {
			return failed(invalid("Invalid output window"), "")
		}
	}
	if opts.Spill != nil && (!natural(opts.Spill.AfterBytes) || !natural(opts.Spill.AfterLines) || opts.Spill.AfterBytes > maxFrame/2) {
		return failed(invalid("Invalid output spill limits"), "")
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	if opts.Timeout != nil {
		var timed context.CancelFunc
		ctx, timed = context.WithTimeout(ctx, time.Duration(*opts.Timeout*float64(time.Second)))
		defer timed()
	}
	var argv []string
	if len(r.Args) == 0 {
		return failed(&failure{Code: "spawn_error", Message: "Missing command"}, "")
	}
	var command string
	if json.Unmarshal(r.Args[0], &command) == nil {
		if runtime.GOOS == "windows" {
			shell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
			argv = []string{shell, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command}
		} else if runtime.GOOS == "android" {
			shell, err := exec.LookPath("bash")
			if err != nil || !filepath.IsAbs(shell) {
				shell = "/system/bin/sh"
			}
			argv = []string{shell, "-c", command}
		} else {
			shell := "/bin/sh"
			if _, err := os.Stat("/bin/bash"); err == nil {
				shell = "/bin/bash"
			}
			argv = []string{shell, "-c", command}
		}
	} else if json.Unmarshal(r.Args[0], &argv) != nil || len(argv) == 0 {
		return failed(&failure{Code: "spawn_error", Message: "Expected a command or a nonempty argument vector"}, "")
	}
	if len(argv) == 0 || argv[0] == "" {
		return failed(&failure{Code: "spawn_error", Message: "Empty argument vector"}, "")
	}
	cwd := r.Cwd
	if opts.Cwd != "" {
		cwd, err = resolve(r.Cwd, opts.Cwd)
		if err != nil {
			return failed(err, "")
		}
	}
	env := map[string]string{}
	if opts.InheritEnv == nil || *opts.InheritEnv {
		for _, pair := range os.Environ() {
			key, value, ok := strings.Cut(pair, "=")
			if ok {
				if runtime.GOOS == "windows" {
					key = strings.ToUpper(key)
				}
				env[key] = value
			}
		}
	}
	for key, value := range opts.Env {
		if strings.ContainsAny(key, "=\x00") || strings.ContainsRune(value, 0) {
			return failed(&failure{Code: "spawn_error", Message: "Invalid command environment"}, "")
		}
		if runtime.GOOS == "windows" {
			key = strings.ToUpper(key)
		}
		env[key] = value
	}
	program, err := executable(argv[0], cwd, env)
	if err != nil {
		return failed(&failure{Code: "spawn_error", Message: err.Error()}, "")
	}
	cmd := exec.CommandContext(ctx, program, argv[1:]...)
	cmd.Args[0] = argv[0]
	cmd.Dir = cwd
	configureProcess(cmd)
	cmd.Cancel = func() error { return killProcess(cmd) }
	cmd.WaitDelay = time.Second
	cmd.Env = []string{}
	for k, v := range env {
		cmd.Env = append(cmd.Env, k+"="+v)
	}
	c := &capture{worker: w, id: r.ID, window: opts.Window, options: opts, cancel: cancel}
	stdout := &streamWriter{capture: c, stream: "stdout"}
	stderr := &streamWriter{capture: c, stream: "stderr"}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return failed(&failure{Code: "spawn_error", Message: err.Error()}, "")
	}
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(25 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				c.mu.Lock()
				if opts.Window != nil && time.Now().After(c.ready) {
					c.flushLocked()
				}
				c.mu.Unlock()
			}
		}
	}()
	err = cmd.Wait()
	close(done)
	stdout.finish()
	stderr.finish()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.flushLocked()
	spillPath := ""
	if c.spill != nil {
		spillPath = c.spill.Name()
		if e := c.spill.Close(); e != nil && c.err == nil {
			c.err = e
		}
	}
	failureCode := ""
	switch {
	case c.err != nil:
		failureCode = "unknown"
		err = c.err
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		failureCode = "timeout"
		err = ctx.Err()
	case parent.Err() != nil:
		failureCode = "aborted"
		err = parent.Err()
	}
	if failureCode != "" {
		f := &failure{Code: failureCode, Message: err.Error()}
		if failureCode == "aborted" || failureCode == "timeout" {
			f.SpillPath = spillPath
		}
		return failed(f, "")
	}
	value := map[string]any{"exitCode": exitCode(cmd.ProcessState)}
	if spillPath != "" {
		value["spillPath"] = filepath.Clean(spillPath)
	}
	if errors.Is(err, exec.ErrWaitDelay) {
		value["outputDetached"] = true
	} else {
		var exit *exec.ExitError
		if err != nil && !errors.As(err, &exit) {
			return failed(&failure{Code: "unknown", Message: err.Error()}, "")
		}
	}
	return success(value)
}
