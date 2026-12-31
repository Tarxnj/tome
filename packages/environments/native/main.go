// tome-worker runs one authenticated SSH connection. It never listens on a network port.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
)

const protocol = 1
const maxFrame = 64 * 1024 * 1024

var sha256Pattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type request struct {
	ID     int64             `json:"id"`
	Op     string            `json:"op"`
	Cwd    string            `json:"cwd"`
	Handle int64             `json:"handle,omitempty"`
	Args   []json.RawMessage `json:"args"`
}
type failure struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Path      string `json:"path,omitempty"`
	SpillPath string `json:"spillPath,omitempty"`
}

func (e *failure) Error() string   { return e.Message }
func invalid(message string) error { return &failure{Code: "invalid", Message: message} }
func fileFailure(err error, path string) *failure {
	var known *failure
	if errors.As(err, &known) {
		return known
	}
	code := "unknown"
	switch {
	case errors.Is(err, context.Canceled):
		code = "aborted"
	case errors.Is(err, fs.ErrNotExist):
		code = "not_found"
	case errors.Is(err, fs.ErrPermission):
		code = "permission_denied"
	case errors.Is(err, syscall.ENOTDIR):
		code = "not_directory"
	case errors.Is(err, syscall.EISDIR):
		code = "is_directory"
	case errors.Is(err, fs.ErrInvalid), errors.Is(err, syscall.ENXIO):
		code = "invalid"
	}
	var target *fs.PathError
	if errors.As(err, &target) {
		path = target.Path
	}
	return &failure{Code: code, Message: err.Error(), Path: path}
}
func success(value any) map[string]any {
	if value == nil {
		return map[string]any{"ok": true}
	}
	return map[string]any{"ok": true, "value": value}
}
func failed(err error, path string) map[string]any {
	return map[string]any{"ok": false, "error": fileFailure(err, path)}
}
func arg[T any](r request, n int) (T, error) {
	var v T
	if n >= len(r.Args) || bytes.Equal(r.Args[n], []byte("null")) {
		return v, nil
	}
	err := json.Unmarshal(r.Args[n], &v)
	if err != nil {
		return v, invalid("Invalid arguments for " + r.Op)
	}
	return v, nil
}
func natural(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 && v <= 9007199254740991 && math.Trunc(v) == v
}
func resolve(cwd, path string) (string, error) {
	if strings.HasPrefix(path, "file://") {
		path = localURL(path)
	} else if path == "~" || strings.HasPrefix(path, "~/") || (runtime.GOOS == "windows" && strings.HasPrefix(path, "~\\")) {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		path = filepath.Join(home, path[1:])
	}
	return literalPath(cwd, path)
}
func literalPath(cwd, path string) (string, error) {
	if strings.ContainsRune(path, 0) {
		return "", invalid("Invalid path")
	}
	if filepath.IsAbs(path) {
		return filepath.Clean(path), nil
	}
	if runtime.GOOS == "windows" && len(path) > 0 && os.IsPathSeparator(path[0]) {
		return filepath.Clean(filepath.VolumeName(cwd) + path), nil
	}
	return filepath.Join(cwd, path), nil
}

func localURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Port() != "" || strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") {
		return raw
	}
	remote := u.Host != "" && !strings.EqualFold(u.Host, "localhost")
	if runtime.GOOS == "windows" {
		if strings.Contains(strings.ToLower(u.EscapedPath()), "%5c") {
			return raw
		}
		if remote {
			return filepath.FromSlash("//" + u.Host + u.Path)
		}
		if path := filepath.FromSlash(strings.TrimPrefix(u.Path, "/")); filepath.IsAbs(path) {
			return path
		}
	} else if !remote && filepath.IsAbs(u.Path) {
		return u.Path
	}
	return raw
}

type resource struct {
	noFollow bool
	kind     string
	path     string
	file     *os.File
	lines    *bufio.Reader
	first    bool
	names    []string
	offset   int
	search   *fileIndex
	stop     context.CancelFunc
	done     chan struct{}
}

func (r *resource) close() {
	if r.stop != nil {
		r.stop()
	}
	if r.done != nil {
		<-r.done
	}
	if r.file != nil {
		_ = r.file.Close()
	}
}

type worker struct {
	output    sync.Mutex
	mu        sync.Mutex
	resources map[int64]*resource
	active    map[int64]context.CancelFunc
	tail      map[int64]chan struct{}
	temps     []string
	pending   sync.WaitGroup
}

func (w *worker) send(value any) {
	w.output.Lock()
	defer w.output.Unlock()
	data, err := json.Marshal(value)
	if err != nil {
		fmt.Fprintln(os.Stderr, "Cannot encode worker response")
		return
	}
	_, _ = os.Stdout.Write(append(data, '\n'))
}
func (w *worker) reply(id int64, value any) {
	w.send(map[string]any{"id": id, "kind": "return", "value": value})
}
func (w *worker) opened(r request, res *resource) any {
	w.mu.Lock()
	w.resources[r.ID] = res
	w.mu.Unlock()
	value := map[string]any{"handle": r.ID}
	if res.kind == "watch" {
		value["mode"] = "polling"
	}
	return success(value)
}

// Preserve wire order from opening a handle through its last read and close.
// The scanner stays free to cancel a request or dispatch work on other handles.
func (w *worker) dispatch(r request) {
	key := r.Handle
	if key == 0 {
		key = r.ID
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	w.mu.Lock()
	w.active[r.ID] = cancel
	previous := w.tail[key]
	w.tail[key] = done
	w.mu.Unlock()
	w.pending.Add(1)
	go func() {
		defer w.pending.Done()
		defer cancel()
		if previous != nil {
			<-previous
		}
		w.serve(ctx, r)
		w.mu.Lock()
		delete(w.active, r.ID)
		if w.tail[key] == done {
			delete(w.tail, key)
		}
		w.mu.Unlock()
		close(done)
	}()
}
func (w *worker) serve(ctx context.Context, r request) {
	if r.Handle > 0 {
		w.mu.Lock()
		res := w.resources[r.Handle]
		w.mu.Unlock()
		if r.Op == "close" || r.Op == "stop" {
			if res != nil {
				res.close()
				w.mu.Lock()
				delete(w.resources, r.Handle)
				w.mu.Unlock()
			}
			w.reply(r.ID, nil)
			return
		}
		if res == nil {
			w.reply(r.ID, failed(invalid("Remote resource closed"), ""))
			return
		}
		value, err := w.resource(ctx, res, r)
		if err != nil {
			w.reply(r.ID, failed(err, res.path))
		} else {
			w.reply(r.ID, success(value))
		}
		return
	}
	if r.Op == "exec" {
		w.reply(r.ID, w.execute(ctx, r))
		return
	}
	value, err := w.operation(ctx, r)
	if err != nil {
		w.reply(r.ID, failed(err, ""))
	} else if _, ok := value.(openedResult); !ok {
		w.reply(r.ID, success(value))
	}
}

type openedResult struct{}

func (w *worker) open(r request, res *resource) (any, error) {
	w.reply(r.ID, w.opened(r, res))
	return openedResult{}, nil
}
func (w *worker) shutdown() {
	w.mu.Lock()
	for _, cancel := range w.active {
		cancel()
	}
	w.mu.Unlock()
	w.pending.Wait()
	for _, r := range w.resources {
		r.close()
	}
	for i := len(w.temps) - 1; i >= 0; i-- {
		_ = os.RemoveAll(w.temps[i])
	}
}
func main() {
	if address := os.Getenv("TOME_SSH_ASKPASS_ADDRESS"); address != "" {
		prompt := strings.ToLower(strings.Join(os.Args[1:], " "))
		host, port, err := net.SplitHostPort(address)
		n, _ := strconv.Atoi(port)
		token := os.Getenv("TOME_SSH_ASKPASS_TOKEN")
		if err != nil || host != "127.0.0.1" || n < 1 || n > 65535 || len(token) != 64 || (!strings.Contains(prompt, "password") && !strings.Contains(prompt, "passphrase")) {
			os.Exit(1)
		}
		c, err := net.Dial("tcp", address)
		if err != nil {
			os.Exit(1)
		}
		defer c.Close()
		_, _ = fmt.Fprintln(c, token)
		value, err := bufio.NewReader(c).ReadString('\n')
		if err != nil {
			os.Exit(1)
		}
		_, _ = os.Stdout.WriteString(value)
		return
	}

	if len(os.Args) == 2 && terminalCommand(os.Args[1]) {
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "--version" {
		fmt.Printf("tome-worker %d %s %s\n", protocol, runtime.GOOS, runtime.GOARCH)
		return
	}
	if len(os.Args) > 1 {
		fmt.Fprintln(os.Stderr, "Usage: tome-worker [--version]")
		os.Exit(2)
	}
	w := &worker{
		resources: map[int64]*resource{},
		active:    map[int64]context.CancelFunc{},
		tail:      map[int64]chan struct{}{},
	}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64*1024), maxFrame)
	var lastID int64
	for scanner.Scan() {
		var r request
		decoder := json.NewDecoder(bytes.NewReader(scanner.Bytes()))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&r); err != nil || r.ID <= 0 || r.ID > 9007199254740991 || r.Op == "" {
			fmt.Fprintln(os.Stderr, "Invalid worker request")
			break
		}
		if r.Op == "cancel" {
			w.mu.Lock()
			cancel := w.active[r.ID]
			w.mu.Unlock()
			if cancel != nil {
				cancel()
			}
			continue
		}
		if r.ID <= lastID || !filepath.IsAbs(r.Cwd) || strings.ContainsRune(r.Cwd, 0) {
			fmt.Fprintln(os.Stderr, "Invalid worker request identity or folder")
			break
		}
		lastID = r.ID
		w.dispatch(r)
	}
	if scanner.Err() != nil {
		fmt.Fprintln(os.Stderr, "Worker input exceeded its limit or disconnected")
	}
	w.shutdown()
}

func byteValue(b []byte) any {
	return map[string]string{"$bytes": base64.StdEncoding.EncodeToString(b)}
}
func content(r request, n int) ([]byte, error) {
	if n >= len(r.Args) {
		return nil, invalid("Missing content")
	}
	var text *string
	if json.Unmarshal(r.Args[n], &text) == nil && text != nil {
		return []byte(*text), nil
	}
	var value map[string]*string
	if json.Unmarshal(r.Args[n], &value) != nil || len(value) != 1 || value["$bytes"] == nil {
		return nil, invalid("Expected text or bytes")
	}
	raw := *value["$bytes"]
	if strings.ContainsAny(raw, "\r\n") {
		return nil, invalid("Invalid byte encoding")
	}
	b, err := base64.StdEncoding.Strict().DecodeString(raw)
	if err != nil {
		return nil, invalid("Invalid byte encoding")
	}
	return b, nil
}
func openRegular(path string, flags int) (*os.File, error) {
	return checkRegular(os.OpenFile(path, flags|nonblock, 0600))
}
func openRegularReader(path string, noFollow bool) (*os.File, error) {
	return checkRegular(openReader(path, noFollow))
}
func checkRegular(f *os.File, err error) (*os.File, error) {
	if err != nil {
		return nil, err
	}
	if err := regular(f); err != nil {
		f.Close()
		return nil, err
	}
	return f, nil
}
func regular(file *os.File) error {
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.IsDir() {
		return &failure{Code: "is_directory", Message: "Expected a file"}
	}
	if !info.Mode().IsRegular() {
		return invalid("Expected a regular file")
	}
	return nil
}
func readAt(file *os.File, offset, length int64) ([]byte, error) {
	if length > maxFrame/2 {
		return nil, invalid("Use byte ranges smaller than 32 MiB")
	}
	bytes := make([]byte, length)
	n, err := file.ReadAt(bytes, offset)
	if err == io.EOF {
		err = nil
	}
	return bytes[:n], err
}
