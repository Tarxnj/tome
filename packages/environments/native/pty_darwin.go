package main

import (
	"bytes"
	"os"
	"syscall"
	"unsafe"
)

func slavePath(master *os.File) (string, error) {
	for _, op := range []uintptr{syscall.TIOCPTYGRANT, syscall.TIOCPTYUNLK} {
		if err := ioctl(master, op, nil); err != nil {
			return "", err
		}
	}
	var path [128]byte
	if err := ioctl(master, syscall.TIOCPTYGNAME, unsafe.Pointer(&path[0])); err != nil {
		return "", err
	}
	return string(bytes.TrimRight(path[:], "\x00")), nil
}
