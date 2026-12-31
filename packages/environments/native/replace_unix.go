//go:build linux || darwin

package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"
)

func replaceRevision(info os.FileInfo) string {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok || !info.Mode().IsRegular() || st.Nlink != 1 || st.Uid != uint32(os.Geteuid()) ||
		info.Mode()&0200 == 0 || info.Mode()&(os.ModeSetuid|os.ModeSetgid|os.ModeSticky) != 0 {
		return ""
	}
	mark := fmt.Sprintf("%d/%d/%d/%d/%d/%d/%d", st.Dev, st.Ino, st.Size, st.Mode, st.Gid, changedAt(st), info.ModTime().UnixNano())
	return fmt.Sprintf("%x", sha256.Sum256([]byte(mark)))
}

func replaceFile(ctx context.Context, path string, r request) (bool, error) {
	expected, err := arg[struct{ Revision, SHA256 string }](r, 1)
	if err != nil || !sha256Pattern.MatchString(expected.Revision) || !sha256Pattern.MatchString(expected.SHA256) {
		return false, invalid("Invalid file revision")
	}
	data, err := content(r, 2)
	if err != nil {
		return false, err
	}
	name, err := filepath.Rel(r.Cwd, path)
	if err != nil || !filepath.IsLocal(name) || name == "." {
		return false, invalid("Expected a file in the working folder")
	}
	root, err := filepath.EvalSymlinks(r.Cwd)
	if err != nil {
		return false, err
	}
	canonical, err := filepath.EvalSymlinks(path)
	if err != nil {
		return false, err
	}
	if canonical != filepath.Join(root, name) {
		return false, invalid("Cannot replace a symbolic link")
	}
	file, err := openRegular(canonical, os.O_RDWR|syscall.O_NOFOLLOW)
	if err != nil {
		return false, err
	}
	defer file.Close()
	original, err := file.Stat()
	if err != nil {
		return false, err
	}
	// Another save can replace the directory entry between open and stat.
	prev := original.Sys().(*syscall.Stat_t)
	if prev.Nlink == 0 {
		return false, nil
	}
	revision := replaceRevision(original)
	if revision == "" {
		return false, os.ErrPermission
	}
	if revision != expected.Revision {
		return false, nil
	}
	hash := sha256.New()
	if _, err = io.CopyN(hash, file, original.Size()); err != nil {
		if errors.Is(err, io.EOF) {
			return false, nil
		}
		return false, err
	}
	if fmt.Sprintf("%x", hash.Sum(nil)) != expected.SHA256 {
		return false, nil
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	// The Node and standalone workers compete for the same sibling file.
	key := sha256.Sum256([]byte(filepath.Base(canonical) + "\x00" + expected.SHA256))
	temp := filepath.Join(filepath.Dir(canonical), fmt.Sprintf(".tome-save-%x", key))
	next, err := os.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if os.IsExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	published := false
	defer func() {
		next.Close()
		if !published {
			os.Remove(temp)
		}
	}()
	if _, err := next.Write(data); err != nil {
		return false, err
	}
	staged, err := next.Stat()
	if err != nil {
		return false, err
	}
	if prev.Gid != staged.Sys().(*syscall.Stat_t).Gid {
		if err := next.Chown(-1, int(prev.Gid)); err != nil {
			return false, err
		}
	}
	if err := next.Chmod(original.Mode().Perm()); err != nil {
		return false, err
	}
	if err := next.Sync(); err != nil {
		return false, err
	}
	current, err := os.Lstat(canonical)
	if err != nil || replaceRevision(current) != revision {
		return false, nil
	}
	actual, err := os.Lstat(temp)
	if err != nil || !os.SameFile(staged, actual) || actual.Sys().(*syscall.Stat_t).Nlink != 1 {
		return false, nil
	}
	if target, err := filepath.EvalSymlinks(path); err != nil || target != canonical {
		return false, nil
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := os.Rename(temp, canonical); err != nil {
		return false, err
	}
	published = true
	return true, nil
}
