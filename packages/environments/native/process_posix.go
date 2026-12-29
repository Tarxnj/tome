//go:build !windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
)

const nonblock = syscall.O_NONBLOCK
const syncAccess = os.O_RDONLY

func openDirectory(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_RDONLY|syscall.O_DIRECTORY|nonblock, 0)
}
func configureProcess(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }
func exitCode(state *os.ProcessState) int {
	if status, ok := state.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return 128 + int(status.Signal())
	}
	return state.ExitCode()
}
func killProcess(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	if err != nil {
		return cmd.Process.Kill()
	}
	return nil
}
func openReader(path string, noFollow bool) (*os.File, error) {
	if !noFollow {
		return os.OpenFile(path, os.O_RDONLY|nonblock, 0)
	}
	file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|nonblock, 0)
	if errors.Is(err, syscall.ELOOP) {
		return nil, invalid("Symbolic link refused")
	}
	return file, err
}
