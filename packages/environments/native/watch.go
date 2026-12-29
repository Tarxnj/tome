package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type watchTarget struct {
	Path      string `json:"path"`
	Recursive bool   `json:"recursive"`
	Exclude   struct {
		Hidden bool     `json:"hidden"`
		Names  []string `json:"names"`
	} `json:"exclude"`
}

func snapshot(targets []watchTarget) (map[string]string, bool) {
	values := map[string]string{}
	overflow := false
	for _, t := range targets {
		var visit func(string, int)
		visit = func(path string, depth int) {
			if len(values) >= 10000 {
				overflow = true
				return
			}
			s, err := os.Stat(path)
			if err != nil {
				values[path] = "missing"
				return
			}
			values[path] = fmt.Sprintf("%d:%d:%d", s.Size(), s.ModTime().UnixNano(), s.Mode())
			if !s.IsDir() || (depth > 0 && !t.Recursive) {
				return
			}
			children, err := os.ReadDir(path)
			if err != nil {
				values[path] = "unreadable"
				return
			}
			for _, c := range children {
				skip := t.Exclude.Hidden && strings.HasPrefix(c.Name(), ".")
				for _, name := range t.Exclude.Names {
					if name == c.Name() {
						skip = true
					}
				}
				if skip {
					continue
				}
				p := filepath.Join(path, c.Name())
				if c.Type()&os.ModeSymlink != 0 {
					v, err := os.Lstat(p)
					if err == nil {
						values[p] = fmt.Sprintf("link:%d:%d", v.Size(), v.ModTime().UnixNano())
					}
					continue
				}
				visit(p, depth+1)
			}
		}
		visit(t.Path, 0)
	}
	return values, overflow
}
func (w *worker) watch(r request) (any, error) {
	targets, err := arg[[]watchTarget](r, 0)
	if err != nil {
		return nil, err
	}
	if len(targets) > 256 {
		return nil, invalid("Too many watch targets")
	}
	for i := range targets {
		p, err := resolve(r.Cwd, targets[i].Path)
		if err != nil {
			return nil, err
		}
		targets[i].Path = p
	}
	previous, previousOverflow := snapshot(targets)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	res := &resource{kind: "watch", stop: cancel, done: done}
	go func() {
		defer close(done)
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				current, overflow := snapshot(targets)
				paths := []string{}
				for p, v := range current {
					if previous[p] != v {
						paths = append(paths, p)
					}
				}
				for p := range previous {
					if _, ok := current[p]; !ok {
						paths = append(paths, p)
					}
				}
				previous = current
				if overflow || previousOverflow {
					w.send(map[string]any{"id": r.ID, "kind": "change", "change": map[string]any{"kind": "overflow"}})
				} else if len(paths) > 0 {
					w.send(map[string]any{"id": r.ID, "kind": "change", "change": map[string]any{"kind": "paths", "paths": paths}})
				}
				previousOverflow = overflow
			}
		}
	}()
	return w.open(r, res)
}
