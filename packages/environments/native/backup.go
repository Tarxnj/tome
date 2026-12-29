package main

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
)

var objectName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$`)

func objectPath(r request, index int) (string, error) {
	name, err := arg[string](r, index)
	if err != nil || !objectName.MatchString(name) || !filepath.IsLocal(name) {
		return "", invalid("Invalid backup object.")
	}
	return filepath.Join(r.Cwd, name), nil
}

func readObject(r request, path string) (any, error) {
	limit, err := arg[int64](r, 2)
	if err != nil || len(r.Args) < 3 || limit < 0 || limit > maxFrame/2 {
		return nil, invalid("Invalid backup size limit.")
	}
	file, err := openNoFollow(path)
	if errors.Is(err, fs.ErrNotExist) {
		// A missing object must be distinguishable from a reply with no result.
		return json.RawMessage("null"), nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	if err = regular(file); err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() > limit {
		return nil, invalid("Backup object exceeds its size limit.")
	}
	data, err := readAt(file, 0, info.Size())
	if err != nil {
		return nil, err
	}
	after, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if after.Size() != int64(len(data)) || after.Size() != info.Size() {
		return nil, invalid("The backup object changed.")
	}
	return byteValue(data), nil
}

// Publish with a hard link so concurrent writers never replace an existing object.
func createObject(ctx context.Context, r request, target string) error {
	data, err := content(r, 2)
	if err != nil || len(data) > maxFrame/2 || len(r.Args[2]) == 0 || r.Args[2][0] != '{' {
		return invalid("Invalid backup contents.")
	}
	return publish(ctx, target, data)
}
func publish(ctx context.Context, target string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(target), ".upload-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync()
	}
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return os.Link(tmp.Name(), target)
}

func backup(ctx context.Context, r request) (any, error) {
	root, err := filepath.EvalSymlinks(r.Cwd)
	if err != nil || !filepath.IsAbs(r.Cwd) || root != filepath.Clean(r.Cwd) {
		return nil, invalid("Choose an existing, canonical private folder for remote backups.")
	}
	stat, err := os.Lstat(root)
	if err != nil || !stat.IsDir() {
		return nil, invalid("Choose a directory for backups.")
	}
	op, err := arg[string](r, 0)
	if err != nil {
		return nil, err
	}
	if op == "list" {
		items, err := os.ReadDir(root)
		if err != nil {
			return nil, err
		}
		names := []string{}
		for _, entry := range items {
			if objectName.MatchString(entry.Name()) && filepath.IsLocal(entry.Name()) {
				names = append(names, entry.Name())
			}
		}
		return names, nil
	}
	path, err := objectPath(r, 1)
	if err != nil {
		return nil, err
	}
	switch op {
	case "read":
		return readObject(r, path)
	case "create":
		err = createObject(ctx, r, path)
	case "copy", "remove":
		info, e := os.Lstat(path)
		if e != nil {
			if op == "remove" && errors.Is(e, fs.ErrNotExist) {
				return true, nil
			}
			return nil, e
		}
		if !info.Mode().IsRegular() {
			return nil, invalid("Expected a regular backup object.")
		}
		if op == "remove" {
			err = os.Remove(path)
			if errors.Is(err, fs.ErrNotExist) {
				return true, nil
			}
		} else {
			to, e := objectPath(r, 2)
			if e != nil {
				return nil, e
			}
			err = os.Link(path, to)
		}
	default:
		return nil, invalid("Unknown backup operation.")
	}
	if errors.Is(err, fs.ErrExist) {
		return false, nil
	}
	if err != nil {
		return nil, err
	}
	if runtime.GOOS != "windows" {
		dir, err := os.Open(root)
		if err != nil {
			return nil, err
		}
		defer dir.Close()
		if err = dir.Sync(); err != nil {
			return nil, err
		}
	}
	return true, nil
}
