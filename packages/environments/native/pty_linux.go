//go:build !android

package main

import (
	"os"
	"strconv"
	"syscall"
	"unsafe"
)

func slavePath(master *os.File) (string, error) {
	var unlock, number uint32
	if err := ioctl(master, syscall.TIOCSPTLCK, unsafe.Pointer(&unlock)); err != nil {
		return "", err
	}
	if err := ioctl(master, syscall.TIOCGPTN, unsafe.Pointer(&number)); err != nil {
		return "", err
	}
	return "/dev/pts/" + strconv.FormatUint(uint64(number), 10), nil
}
