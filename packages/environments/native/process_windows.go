//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
)

const nonblock = 0
const syncAccess = os.O_RDWR

func openDirectory(path string) (*os.File, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, &failure{Code: "not_directory", Message: "Expected a directory", Path: path}
	}
	return nil, &failure{Code: "not_supported", Message: "Directory sync is not supported on Windows"}
}
func configureProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000200, HideWindow: true}
}
func exitCode(state *os.ProcessState) int { return state.ExitCode() }
func killProcess(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	killer := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "taskkill.exe"), "/F", "/T", "/PID", strconv.Itoa(cmd.Process.Pid))
	killer.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := killer.Run(); err != nil {
		return cmd.Process.Kill()
	}
	return nil
}
func openReader(path string, noFollow bool) (*os.File, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	// Keep the open handle readable when an editor renames or replaces its file.
	const share = syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE
	flags := uint32(syscall.FILE_FLAG_BACKUP_SEMANTICS)
	if noFollow {
		flags |= syscall.FILE_FLAG_OPEN_REPARSE_POINT
	}
	h, err := syscall.CreateFile(p, syscall.GENERIC_READ, share, nil, syscall.OPEN_EXISTING, flags, 0)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(h), path)
	if !noFollow {
		return file, nil
	}
	info, err := file.Stat()
	if err != nil || info.Mode()&os.ModeSymlink != 0 {
		file.Close()
		if err != nil {
			return nil, err
		}
		return nil, invalid("Symbolic link refused")
	}
	return file, nil
}
