//go:build (linux && !android) || darwin

package main

import (
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

func ioctl(file *os.File, op uintptr, data unsafe.Pointer) error {
	fd, err := file.SyscallConn()
	if err != nil {
		return err
	}
	var errno syscall.Errno
	if err := fd.Control(func(n uintptr) {
		_, _, errno = syscall.Syscall(syscall.SYS_IOCTL, n, op, uintptr(data))
	}); err != nil {
		return err
	}
	if errno != 0 {
		return errno
	}
	return nil
}

func openPTY() (master, slave *os.File, err error) {
	master, err = os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return
	}
	path, err := slavePath(master)
	if err == nil {
		slave, err = os.OpenFile(path, os.O_RDWR|syscall.O_NOCTTY, 0)
	}
	if err != nil {
		master.Close()
	}
	return
}

func setSize(file *os.File, columns, rows uint16) error {
	if columns == 0 || rows == 0 {
		return invalid("Invalid terminal dimensions")
	}
	size := [4]uint16{rows, columns}
	return ioctl(file, syscall.TIOCSWINSZ, unsafe.Pointer(&size))
}

func foreground(file *os.File) int {
	var group int32
	if ioctl(file, syscall.TIOCGPGRP, unsafe.Pointer(&group)) != nil {
		return 0
	}
	return int(group)
}

func runShell(cwd string, columns, rows uint16) (*exec.Cmd, *os.File, error) {
	master, slave, err := openPTY()
	if err != nil {
		return nil, nil, err
	}
	defer slave.Close()
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	cmd := exec.Command(shell, "-i")
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "PWD="+cwd)
	cmd.Dir = cwd
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err = setSize(master, columns, rows); err == nil {
		err = cmd.Start()
	}
	if err != nil {
		master.Close()
		return nil, nil, err
	}
	return cmd, master, nil
}
