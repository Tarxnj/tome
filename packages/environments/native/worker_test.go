package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func createFile(t *testing.T, root, path, stringValue string) {
	t.Helper()
	target := filepath.Join(root, path)
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte(stringValue), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestIgnoreCaseMatchesPathIdentity(t *testing.T) {
	rule := rulePattern("*.HTML")
	if !rule.MatchString("page.HTML") || rule.MatchString("page.html") == caseSensitivePaths {
		t.Fatalf("ignore pattern did not follow path case sensitivity %t", caseSensitivePaths)
	}
}

func TestGitRoot(t *testing.T) {
	root := t.TempDir()
	createFile(t, root, ".git/not-a-repo", "")
	createFile(t, root, ".gitignore", "*.local")
	createFile(t, root, "keep.local", "")
	if dir, _ := workTree(root); dir != "" {
		t.Fatal("An empty marker is not a worktree")
	}
	linked := filepath.Join(root, "linked")
	createFile(t, linked, ".git", "gitdir: ../.git/worktrees/test\n")
	createFile(t, root, ".git/worktrees/test/HEAD", "ref: refs/heads/branch\n")
	createFile(t, root, ".git/worktrees/test/commondir", "../..\n")
	createFile(t, root, ".git/info/exclude", "*.local\n")
	createFile(t, linked, ".gitignore", "cache/**/é*\n")
	createFile(t, linked, "cache/é.bin", "")
	createFile(t, linked, "hidden.local", "")
	createFile(t, linked, "visible", "")
	index, err := list(context.Background(), linked, listOptions{}, false)
	if err != nil {
		t.Fatal(err)
	}
	if got := index.entries; len(got) != 3 || got[2].Path != "visible" {
		t.Fatal(got)
	}
}

func TestFileReadersFollowTheOpenHandle(t *testing.T) {
	for _, noFollow := range []bool{false, true} {
		dir := t.TempDir()
		createFile(t, dir, "chapter", "draft")
		path := filepath.Join(dir, "chapter")
		f, err := openRegularReader(path, noFollow)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if err := os.Rename(path, filepath.Join(dir, "previous")); err != nil {
			t.Fatal(err)
		}
		createFile(t, dir, "chapter", "final")
		if data, err := readAt(f, 0, 5); err != nil || string(data) != "draft" {
			t.Fatalf("noFollow=%t, expected original file, got %q, %v", noFollow, data, err)
		}
	}
}

func TestReaderLinkPolicy(t *testing.T) {
	dir := t.TempDir()
	createFile(t, dir, "chapter", "content")
	link := filepath.Join(dir, "link")
	if err := os.Symlink("chapter", link); err != nil {
		t.Skipf("Unable to create a symlink: %v", err)
	}
	f, err := openRegularReader(link, false)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	if f, err := openRegularReader(link, true); err == nil {
		f.Close()
		t.Fatal("Expected the no-follow reader to refuse the link")
	}
}

func TestScanSplitCharacters(t *testing.T) {
	root := t.TempDir()
	body := bytes.Repeat([]byte("x"), 65535)
	body = append(body, []byte("🔵abc\n")...)
	body = append(body, 226, 130)
	createFile(t, root, "test", string(body))
	f, err := os.Open(filepath.Join(root, "test"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	got, err := scan(context.Background(), f, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	m := got.(map[string]any)
	if m["selectedBytes"] != int64(len(body)+1) || m["newlines"] != int64(1) {
		t.Fatal(m)
	}
}

func TestSinglePublisher(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := backup(context.Background(), request{Cwd: dir, Args: []json.RawMessage{[]byte("\"create\""), []byte("\"snapshot\""), []byte("{\"$bytes\":\"aGk=\"}")}})
			if err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatal(err, entries)
	}
	got, err := os.ReadFile(filepath.Join(dir, "snapshot"))
	if err != nil || string(got) != "hi" {
		t.Fatal(err, string(got))
	}
}

func TestWriteRequiresContent(t *testing.T) {
	root := t.TempDir()
	createFile(t, root, "chapter", "keep this")
	w := &worker{}
	path := json.RawMessage(`"chapter"`)
	for _, input := range []string{`null`, `{}`, `{"$bytes":null}`, `{"$bytes":"YQ==","unexpected":true}`, `{"$bytes":"YQ==\n"}`, `{"$bytes":"?"}`} {
		req := request{Op: "writeFile", Cwd: root, Args: []json.RawMessage{path, json.RawMessage(input)}}
		if _, err := w.operation(context.Background(), req); err == nil || fileFailure(err, "").Code != "invalid" {
			t.Errorf("write with %s returned %v", input, err)
		}
		if saved, err := os.ReadFile(filepath.Join(root, "chapter")); err != nil || string(saved) != "keep this" {
			t.Fatalf("write with %s changed the original: %q %v", input, saved, err)
		}
	}
	for _, input := range []string{`""`, `{"$bytes":""}`} {
		createFile(t, root, "chapter", "old content")
		_, err := w.operation(context.Background(), request{Op: "writeFile", Cwd: root, Args: []json.RawMessage{path, json.RawMessage(input)}})
		if err != nil {
			t.Fatal(err)
		}
		if info, err := os.Stat(filepath.Join(root, "chapter")); err != nil || info.Size() != 0 {
			t.Fatal("explicit empty content should replace the file")
		}
	}
}
