package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf8"
)

const caseSensitivePaths = runtime.GOOS != "windows" && runtime.GOOS != "darwin"

type info struct {
	ReplaceRevision string `json:"replaceRevision,omitempty"`
	Name            string `json:"name"`
	Path            string `json:"path"`
	Kind            string `json:"kind"`
	Size            int64  `json:"size"`
	MtimeMs         int64  `json:"mtimeMs"`
}

func describe(path string, s os.FileInfo) info {
	kind := "file"
	if s.Mode()&os.ModeSymlink != 0 {
		kind = "symlink"
	} else if s.IsDir() {
		kind = "directory"
	}
	return info{Name: filepath.Base(path), Path: path, Kind: kind, Size: s.Size(), MtimeMs: s.ModTime().UnixMilli()}
}
func information(path string) (info, error) {
	s, err := os.Lstat(path)
	if err != nil {
		return info{}, err
	}
	if !s.Mode().IsRegular() && !s.IsDir() && s.Mode()&os.ModeSymlink == 0 {
		return info{}, invalid("Unsupported file type")
	}
	return describe(path, s), nil
}

func directoryEntry(path string) (*info, error) {
	entry, err := information(path)
	if failure, ok := err.(*failure); os.IsNotExist(err) || (ok && failure.Code == "invalid") {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &entry, nil
}

// A truncated multi-byte character becomes one replacement character, as in TextDecoder.
func decode(data []byte) (rune, int) {
	r, n := utf8.DecodeRune(data)
	if r == utf8.RuneError && n == 1 {
		for n < len(data) && !utf8.FullRune(data[:n]) && data[n]&0xc0 == 0x80 {
			if utf8.FullRune(data[:n+1]) {
				break
			}
			n++
		}
	}
	return r, n
}
func text(bytes []byte, stripBOM bool) string {
	if stripBOM {
		bytes = bytesTrimBOM(bytes)
	}
	if utf8.Valid(bytes) {
		return string(bytes)
	}
	var s strings.Builder
	for len(bytes) > 0 {
		r, n := decode(bytes)
		s.WriteRune(r)
		bytes = bytes[n:]
	}
	return s.String()
}
func bytesTrimBOM(b []byte) []byte {
	if bytes.HasPrefix(b, []byte{239, 187, 191}) {
		return b[3:]
	}
	return b
}

func nextLine(rd *bufio.Reader, first bool) (string, bool, error) {
	line, err := rd.ReadBytes('\n')
	if err != nil && err != io.EOF {
		return "", false, err
	}
	if first {
		line = bytesTrimBOM(line)
	}
	if len(line) == 0 {
		return "", false, io.EOF
	}
	terminated := line[len(line)-1] == '\n'
	return text(bytes.TrimSuffix(line, []byte{'\n'}), false), terminated, nil
}

// Temporary files and command logs share a private, worker-owned lifetime.
func (w *worker) tempFile(prefix, suffix string) (*os.File, error) {
	if strings.ContainsAny(prefix+suffix, "/\\\x00") {
		return nil, invalid("Invalid temporary file name")
	}
	dir, err := os.MkdirTemp("", "tmp-")
	if err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(dir, prefix+rand.Text()+suffix), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		_ = os.Remove(dir)
		return nil, err
	}
	w.mu.Lock()
	w.temps = append(w.temps, dir)
	w.mu.Unlock()
	return file, nil
}

func checkContext(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
		return nil
	}
}

func (w *worker) operation(ctx context.Context, r request) (any, error) {
	if err := checkContext(ctx); err != nil {
		return nil, err
	}
	if r.Op == "terminal" {
		return terminalOperation(ctx, r)
	}
	if r.Op == "backup" {
		return backup(ctx, r)
	}
	raw, err := arg[string](r, 0)
	if err != nil && r.Op != "joinPath" && r.Op != "watch" && r.Op != "createTempFile" {
		return nil, err
	}
	path, err := resolve(r.Cwd, raw)
	if err != nil {
		return nil, err
	}
	switch r.Op {
	case "absolutePath":
		return path, nil
	case "joinPath":
		parts, err := arg[[]string](r, 0)
		if err != nil {
			return nil, err
		}
		for _, p := range parts {
			if strings.ContainsRune(p, 0) {
				return nil, invalid("Invalid path")
			}
		}
		if joined := filepath.Join(parts...); joined != "" {
			return joined, nil
		}
		return ".", nil
	case "pathCaseSensitive":
		return caseSensitivePaths, nil
	case "canonicalPath":
		return filepath.EvalSymlinks(path)
	case "exists":
		_, err := information(path)
		if os.IsNotExist(err) {
			return false, nil
		}
		return err == nil, err
	case "fileInfo":
		return information(path)
	case "readBinaryFile", "readTextFile", "readTextLines":
		f, err := openRegularReader(path, false)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		if r.Op == "readTextLines" {
			opts, err := arg[struct {
				MaxLines *float64 `json:"maxLines"`
			}](r, 1)
			if err != nil {
				return nil, err
			}
			lines := []string{}
			rd := bufio.NewReader(f)
			for opts.MaxLines == nil || float64(len(lines)) < *opts.MaxLines {
				if err := checkContext(ctx); err != nil {
					return nil, err
				}
				line, _, err := nextLine(rd, len(lines) == 0)
				if err == io.EOF {
					break
				}
				if err != nil {
					return nil, err
				}
				lines = append(lines, line)
			}
			return lines, nil
		}
		b, err := io.ReadAll(io.LimitReader(f, maxFrame/2+1))
		if err != nil {
			return nil, err
		}
		if len(b) > maxFrame/2 {
			return nil, invalid("Use a reader for files larger than 32 MiB")
		}
		if r.Op == "readTextFile" {
			return text(b, false), nil
		}
		return byteValue(b), nil
	case "replaceFile":
		return replaceFile(ctx, path, r)
	case "writeFile", "appendFile", "createFile":
		b, err := content(r, 1)
		if err != nil {
			return nil, err
		}
		if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return nil, err
		}
		if r.Op == "createFile" {
			err = publish(ctx, path, b)
			if os.IsExist(err) {
				return false, nil
			}
			return err == nil, err
		}
		flags := os.O_CREATE | os.O_WRONLY
		if r.Op == "appendFile" {
			flags |= os.O_APPEND
		}
		if err := checkContext(ctx); err != nil {
			return nil, err
		}
		f, err := openRegular(path, flags)
		if err != nil {
			return nil, err
		}
		if _, err = f.Write(b); err == nil && r.Op == "writeFile" {
			err = f.Truncate(int64(len(b)))
		}
		if e := f.Close(); err == nil {
			err = e
		}
		return nil, err
	case "truncateFile":
		n, err := arg[*float64](r, 1)
		if err != nil || n == nil || !natural(*n) {
			return nil, invalid("Invalid file size")
		}
		f, err := openRegular(path, os.O_WRONLY)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		if err := checkContext(ctx); err != nil {
			return nil, err
		}
		return nil, f.Truncate(int64(*n))
	case "flushFile", "flushDir":
		var f *os.File
		if r.Op == "flushDir" {
			f, err = openDirectory(path)
		} else {
			f, err = openRegular(path, syncAccess)
		}
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return nil, f.Sync()
	case "renameFile":
		dest, err := arg[string](r, 1)
		if err != nil {
			return nil, err
		}
		to, err := resolve(r.Cwd, dest)
		if err != nil {
			return nil, err
		}
		return nil, os.Rename(path, to)
	case "createDir":
		opts, err := arg[struct {
			Recursive *bool `json:"recursive"`
		}](r, 1)
		if err != nil {
			return nil, err
		}
		if opts.Recursive == nil || *opts.Recursive {
			return nil, os.MkdirAll(path, 0700)
		}
		return nil, os.Mkdir(path, 0700)
	case "remove":
		opts, err := arg[struct {
			Recursive bool `json:"recursive"`
			Force     bool `json:"force"`
		}](r, 1)
		if err != nil {
			return nil, err
		}
		item, err := os.Lstat(path)
		if err != nil {
			if opts.Force && os.IsNotExist(err) {
				return nil, nil
			}
			return nil, err
		}
		if opts.Recursive {
			err = os.RemoveAll(path)
		} else if item.IsDir() {
			return nil, &failure{Code: "is_directory", Message: "Recursive removal required", Path: path}
		} else {
			err = os.Remove(path)
		}
		if opts.Force && os.IsNotExist(err) {
			err = nil
		}
		return nil, err
	case "createTempDir":
		prefix := raw
		if len(r.Args) == 0 || bytes.Equal(r.Args[0], []byte("null")) {
			prefix = "tmp-"
		}
		if prefix == "" || prefix == "." || prefix == ".." || strings.ContainsAny(prefix, "/\\\x00") {
			return nil, invalid("Invalid temporary directory prefix")
		}
		return os.MkdirTemp("", prefix+"*")
	case "createTempFile":
		opts, err := arg[struct {
			Prefix string `json:"prefix"`
			Suffix string `json:"suffix"`
		}](r, 0)
		if err != nil {
			return nil, err
		}
		f, err := w.tempFile(opts.Prefix, opts.Suffix)
		if err != nil {
			return nil, err
		}
		p := f.Name()
		err = f.Close()
		return p, err
	case "openBinaryReader", "openTextLineReader":
		opts, err := arg[struct {
			NoFollow bool `json:"noFollow"`
		}](r, 1)
		if err != nil {
			return nil, err
		}
		f, err := openRegularReader(path, opts.NoFollow)
		if err != nil {
			return nil, err
		}
		kind := "binary"
		if r.Op == "openTextLineReader" {
			kind = "lines"
		}
		return w.open(r, &resource{kind: kind, path: path, file: f, noFollow: opts.NoFollow, lines: bufio.NewReader(f), first: true})
	case "listDir", "openDirReader":
		stat, err := os.Stat(path)
		if err != nil {
			return nil, err
		}
		if !stat.IsDir() {
			return nil, &failure{Code: "not_directory", Message: "Expected a directory", Path: path}
		}
		entries, err := os.ReadDir(path)
		if err != nil {
			return nil, err
		}
		if r.Op == "openDirReader" {
			names := make([]string, len(entries))
			for i, e := range entries {
				names[i] = e.Name()
			}
			return w.open(r, &resource{kind: "directory", path: path, names: names})
		}
		values := []info{}
		for _, e := range entries {
			if err := checkContext(ctx); err != nil {
				return nil, err
			}
			v, err := directoryEntry(filepath.Join(path, e.Name()))
			if err != nil {
				return nil, err
			}
			if v != nil {
				values = append(values, *v)
			}
		}
		return values, nil
	case "listFiles", "openFileSearch":
		opts, err := arg[listOptions](r, 1)
		if err != nil {
			return nil, err
		}
		idx, err := list(ctx, path, opts, r.Op == "openFileSearch")
		if err != nil {
			return nil, err
		}
		if r.Op == "openFileSearch" {
			return w.open(r, &resource{kind: "search", path: path, search: idx})
		}
		return map[string]any{"entries": idx.entries, "truncated": idx.truncated}, nil
	case "watch":
		return w.watch(r)
	case "cleanup":
		return nil, nil
	default:
		return nil, invalid("Unknown environment operation")
	}
}
func (w *worker) resource(ctx context.Context, res *resource, r request) (any, error) {
	if err := checkContext(ctx); err != nil {
		return nil, err
	}
	switch r.Op {
	case "info":
		if res.kind != "binary" {
			break
		}
		s, err := res.file.Stat()
		if err != nil {
			return nil, err
		}
		entry := describe(res.path, s)
		if res.noFollow {
			entry.ReplaceRevision = replaceRevision(s)
		}
		return entry, nil
	case "read":
		if res.kind != "binary" {
			break
		}
		offset, err := arg[float64](r, 0)
		if err != nil {
			return nil, err
		}
		length, err := arg[float64](r, 1)
		if err != nil {
			return nil, err
		}
		if !natural(offset) || !natural(length) {
			return nil, invalid("Invalid byte range")
		}
		b, err := readAt(res.file, int64(offset), int64(length))
		return byteValue(b), err
	case "scanLines":
		if res.kind != "binary" {
			break
		}
		opts, err := arg[struct {
			StartLine float64  `json:"startLine"`
			EndLine   *float64 `json:"endLine"`
		}](r, 0)
		if err != nil {
			return nil, err
		}
		if !natural(opts.StartLine) || (opts.EndLine != nil && (!natural(*opts.EndLine) || *opts.EndLine <= opts.StartLine)) {
			return nil, invalid("Invalid line range")
		}
		return scan(ctx, res.file, int64(opts.StartLine), opts.EndLine)
	case "readLine":
		if res.kind != "lines" {
			break
		}
		line, terminated, err := nextLine(res.lines, res.first)
		if err == io.EOF {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		res.first = false
		return map[string]any{"text": line, "terminated": terminated}, nil
	case "next":
		if res.kind != "directory" {
			break
		}
		max, err := arg[float64](r, 0)
		if err != nil {
			return nil, err
		}
		if !natural(max) || max == 0 {
			return nil, invalid("Invalid page size")
		}
		entries := []info{}
		next := res.offset
		for next < len(res.names) && len(entries) < int(max) {
			if err := checkContext(ctx); err != nil {
				return nil, err
			}
			v, err := directoryEntry(filepath.Join(res.path, res.names[next]))
			if err != nil {
				return nil, err
			}
			if v != nil {
				entries = append(entries, *v)
			}
			next++
		}
		res.offset = next
		return map[string]any{"entries": entries, "done": res.offset == len(res.names)}, nil
	case "query":
		if res.kind != "search" {
			break
		}
		query, err := arg[string](r, 0)
		if err != nil {
			return nil, err
		}
		opts, err := arg[struct {
			Limit *float64 `json:"limit"`
		}](r, 1)
		if err != nil {
			return nil, err
		}
		limit := 20
		if opts.Limit != nil {
			if !natural(*opts.Limit) || *opts.Limit == 0 {
				return nil, invalid("Invalid search limit")
			}
			limit = int(*opts.Limit)
		}
		return res.search.query(ctx, query, limit)
	}
	return nil, invalid("Operation is not available on this resource")
}
func scan(ctx context.Context, file *os.File, startLine int64, endLine *float64) (any, error) {
	stat, err := file.Stat()
	if err != nil {
		return nil, err
	}
	size := stat.Size()
	start, end, firstEnd, lastStart := size, size, size, size
	var pos, line, selectedBytes, firstBytes, lineStart, lineBytes int64
	reader := bufio.NewReaderSize(io.NewSectionReader(file, 0, size), 64*1024)
	// The decoder consumes each incomplete UTF-8 suffix only after the next chunk arrives.
	var pending []byte
	for {
		if err := checkContext(ctx); err != nil {
			return nil, err
		}
		part, err := reader.ReadSlice('\n')
		if err != nil && err != io.EOF && err != bufio.ErrBufferFull {
			return nil, err
		}
		terminated := len(part) > 0 && part[len(part)-1] == '\n'
		if terminated {
			part = part[:len(part)-1]
		}
		if line >= startLine && (endLine == nil || line < int64(*endLine)) {
			data := part
			if len(pending) > 0 {
				data = append(pending, part...)
				pending = nil
			}
			if pos == 0 {
				data = bytesTrimBOM(data)
			}
			for len(data) > 0 {
				if err == bufio.ErrBufferFull && !utf8.FullRune(data) {
					pending = append([]byte(nil), data...)
					break
				}
				r, n := decode(data)
				lineBytes += int64(utf8.RuneLen(r))
				data = data[n:]
			}
		}
		pos += int64(len(part))
		if err == bufio.ErrBufferFull {
			continue
		}
		if line == startLine {
			start = lineStart
			firstEnd = pos
			firstBytes = lineBytes
		}
		if line >= startLine && (endLine == nil || line < int64(*endLine)) {
			if line > startLine {
				selectedBytes++
			}
			selectedBytes += lineBytes
			end = pos
			lastStart = lineStart
		}
		if err == io.EOF {
			break
		}
		line++
		pos++
		lineStart = pos
		lineBytes = 0
	}
	return map[string]any{"newlines": line, "start": start, "end": end, "firstLineEnd": firstEnd,
		"lastLineStart": lastStart, "selectedBytes": selectedBytes, "firstLineBytes": firstBytes}, nil
}
