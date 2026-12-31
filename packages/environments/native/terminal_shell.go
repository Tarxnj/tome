//go:build (linux && !android) || darwin

package main

import (
	"bufio"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"net"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

type terminalHistory struct {
	bytes [terminalHistorySize]byte
	end   int64
}

func (h *terminalHistory) append(data []byte) {
	h.end += int64(len(data))
	if len(data) > len(h.bytes) {
		data = data[len(data)-len(h.bytes):]
	}
	start := (h.end - int64(len(data))) % terminalHistorySize
	n := copy(h.bytes[start:], data)
	copy(h.bytes[:], data[n:])
}

func (h *terminalHistory) read(position int64) ([]byte, int64, error) {
	if position < 0 || position > h.end {
		return nil, 0, invalid("Invalid terminal cursor")
	}
	start := max(position, h.end-terminalHistorySize)
	data := make([]byte, h.end-start)
	n := copy(data, h.bytes[start%terminalHistorySize:])
	copy(data[n:], h.bytes[:])
	return data, start, nil
}

type terminalShell struct {
	mu            sync.Mutex
	input         sync.Mutex
	id            string
	cmd           *exec.Cmd
	master        *os.File
	done          chan struct{}
	history       terminalHistory
	viewers       map[net.Conn]bool
	columns, rows uint16
	lastUsed      time.Time
	ended         time.Time
}

func newTerminalShell(cwd string) (*terminalShell, error) {
	var key [16]byte
	if _, err := rand.Read(key[:]); err != nil {
		return nil, err
	}
	s := &terminalShell{id: hex.EncodeToString(key[:]), columns: 110, rows: 32, viewers: make(map[net.Conn]bool), lastUsed: time.Now(), done: make(chan struct{})}
	cmd, master, err := runShell(cwd, s.columns, s.rows)
	if err != nil {
		return nil, err
	}
	s.cmd, s.master = cmd, master
	go func() {
		cmd.Wait()
		// Drain the final PTY bytes even if another process inherited the slave.
		master.SetReadDeadline(time.Now().Add(time.Second))
	}()
	go s.pump()
	return s, nil
}

func (s *terminalShell) live() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ended.IsZero()
}

func (s *terminalShell) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.kill()
}

func (s *terminalShell) kill() {
	if !s.ended.IsZero() {
		return
	}
	if group := foreground(s.master); group > 0 && group != s.cmd.Process.Pid {
		_ = syscall.Kill(-group, syscall.SIGKILL)
	}
	_ = s.cmd.Process.Kill()
}

func (s *terminalShell) expire(now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ended.IsZero() {
		return now.Sub(s.ended) >= terminalFinal
	}
	if len(s.viewers) == 0 && now.Sub(s.lastUsed) >= terminalIdle {
		s.kill()
	}
	return false
}

// A zero-length frame marks process exit. A broken stream never means EOF.
func writeFrame(c net.Conn, data []byte, deadline time.Time) error {
	c.SetWriteDeadline(deadline)
	var header [4]byte
	binary.BigEndian.PutUint32(header[:], uint32(len(data)))
	frame := net.Buffers{header[:], data}
	_, err := frame.WriteTo(c)
	return err
}

const maxTerminalViewers = 8

func sendOutput(c net.Conn, data []byte, ended bool) {
	deadline := time.Now().Add(time.Second)
	if len(data) > 0 && writeFrame(c, data, deadline) != nil {
		c.Close()
		return
	}
	if ended {
		_ = writeFrame(c, nil, deadline)
		c.Close()
	}
}

// Wait for this frame before reusing its bytes. A stalled viewer has its own deadline.
func broadcast(viewers []net.Conn, data []byte, ended bool) {
	if len(viewers) == 1 {
		sendOutput(viewers[0], data, ended)
		return
	}
	var sent sync.WaitGroup
	sent.Add(len(viewers))
	for _, c := range viewers {
		go func() {
			defer sent.Done()
			sendOutput(c, data, ended)
		}()
	}
	sent.Wait()
}

func (s *terminalShell) pump() {
	defer close(s.done)
	defer s.master.Close()
	buffer := make([]byte, 32*1024)
	viewers := make([]net.Conn, 0, maxTerminalViewers)
	for {
		n, err := s.master.Read(buffer)
		s.mu.Lock()
		if n > 0 {
			s.history.append(buffer[:n])
		}
		if err != nil {
			s.ended = time.Now()
		}
		// Attachments arriving after the snapshot get these bytes from replay.
		for c := range s.viewers {
			viewers = append(viewers, c)
		}
		s.mu.Unlock()
		if len(viewers) > 0 {
			broadcast(viewers, buffer[:n], err != nil)
			clear(viewers)
			viewers = viewers[:0]
		}
		if err != nil {
			return
		}
	}
}

func (s *terminalShell) resize(columns, rows uint16) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := setSize(s.master, columns, rows); err != nil {
		return err
	}
	s.columns, s.rows = columns, rows
	return nil
}

func (s *terminalShell) write(data []byte) error {
	if len(data) > 65536 {
		return invalid("Terminal input too large")
	}
	s.input.Lock()
	defer s.input.Unlock()
	s.mu.Lock()
	s.lastUsed = time.Now()
	s.mu.Unlock()
	s.master.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, err := s.master.Write(data)
	return err
}

func (s *terminalShell) replay(q terminalRequest) (map[string]any, []byte, error) {
	from := int64(0)
	if q.Instance == s.id {
		from = q.Offset
	}
	data, start, err := s.history.read(from)
	if err != nil {
		return nil, nil, err
	}
	if start > from {
		// Only a gap resets the viewer's decoder. A continuous stream needs every byte.
		trim := 0
		for trim < min(len(data), utf8.UTFMax-1) && !utf8.RuneStart(data[trim]) {
			trim++
		}
		data = data[trim:]
		start += int64(trim)
	}
	s.lastUsed = time.Now()
	return map[string]any{"instance": s.id, "offset": start, "end": s.history.end, "skipped": start - from, "columns": s.columns, "rows": s.rows, "closed": !s.ended.IsZero()}, data, nil
}

func (s *terminalShell) read(q terminalRequest) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	info, data, err := s.replay(q)
	if err != nil {
		return nil, err
	}
	info["bytes"] = byteValue(data)
	info["foreground"] = "unknown"
	if group := foreground(s.master); group == s.cmd.Process.Pid {
		info["foreground"] = "shell"
	} else if group > 0 {
		info["foreground"] = "program"
	}
	return info, nil
}

func (s *terminalShell) attach(c net.Conn, q terminalRequest, input *bufio.Scanner) (any, error) {
	s.mu.Lock()
	if q.Instance != "" && q.Instance != s.id {
		s.mu.Unlock()
		return ended, nil
	}
	if len(s.viewers) >= maxTerminalViewers {
		s.mu.Unlock()
		return nil, invalid("Too many terminal viewers")
	}
	info, data, err := s.replay(q)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	c.SetDeadline(time.Time{})
	deadline := time.Now().Add(time.Second)
	c.SetWriteDeadline(deadline)
	err = json.NewEncoder(c).Encode(info)
	if err == nil && len(data) > 0 {
		err = writeFrame(c, data, deadline)
	}
	if err != nil || !s.ended.IsZero() {
		if err == nil {
			_ = writeFrame(c, nil, deadline)
		}
		s.mu.Unlock()
		return nil, nil
	}
	s.viewers[c] = true
	s.mu.Unlock()
	readTerminalInput(input, s)
	s.mu.Lock()
	delete(s.viewers, c)
	s.lastUsed = time.Now()
	s.mu.Unlock()
	return nil, nil
}
