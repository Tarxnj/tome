//go:build (linux && !android) || darwin

package main

import (
	"bufio"
	"bytes"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestTerminalReplay(t *testing.T) {
	var history terminalHistory
	history.append([]byte("a🙂"))
	got, offset, err := history.read(3)
	if err != nil || offset != 3 || !bytes.Equal(got, []byte{0x99, 0x82}) {
		t.Fatal(got, offset, err)
	}
	history.append(bytes.Repeat([]byte("a"), terminalHistorySize+20))
	history.append([]byte("end"))
	for i := 0; i < 2; i++ {
		data, offset, err := history.read(1)
		if err != nil || len(data) != terminalHistorySize || offset != 28 || !bytes.HasSuffix(data, []byte("end")) {
			t.Fatal(len(data), offset, err)
		}
	}
	if _, _, err := history.read(history.end + 1); err == nil {
		t.Fatal("accepted a future position")
	}
}

func TestTerminalOverrun(t *testing.T) {
	for start := int64(1); start <= 5; start++ {
		s := terminalShell{id: "one"}
		s.history.append([]byte("a🙂"))
		s.history.append(bytes.Repeat([]byte("x"), terminalHistorySize-5+int(start)))
		info, data, err := s.replay(terminalRequest{Instance: "one"})
		offset := int64(5)
		if start == 1 {
			offset = start
		}
		if err != nil || info["skipped"] != offset || info["offset"] != offset || int64(len(data)) != s.history.end-offset {
			t.Fatalf("bad replay after wrap at %d: %v, %d bytes, %v", start, info, len(data), err)
		}
		info, data, err = s.replay(terminalRequest{Instance: "one", Offset: start})
		if err != nil || info["skipped"] != int64(0) || info["offset"] != start || len(data) != terminalHistorySize {
			t.Fatalf("clipped continuous replay at %d: %v, %d bytes, %v", start, info, len(data), err)
		}
	}
}

func TestTerminalExpiry(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	s, err := newTerminalShell(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.stop()
	now := time.Now()
	if s.expire(now) || !s.live() {
		t.Fatal("expired a fresh shell")
	}
	if s.expire(now.Add(terminalIdle + time.Second)) {
		t.Fatal("expired before final output")
	}
	select {
	case <-s.done:
	case <-time.After(4 * time.Second):
		t.Fatal("idle terminal still running")
	}
	if s.live() || s.expire(time.Now()) || !s.expire(time.Now().Add(terminalFinal)) {
		t.Fatal("wrong final replay lifetime")
	}
}

func TestTerminalScope(t *testing.T) {
	q := terminalRequest{Action: "open", Name: "../other", Cwd: os.TempDir(), Scope: string(bytes.Repeat([]byte{'a'}, 64))}
	if _, err := q.endpoint(); err == nil {
		t.Fatal("accepted an invalid name")
	}
	q.Name = "main"
	path, err := q.endpoint()
	if err != nil {
		t.Fatal(err)
	}
	q.Cwd = t.TempDir()
	if changed, err := q.endpoint(); err != nil || path == changed {
		t.Fatal("workspace scopes overlap")
	}
}

func TestTerminalAttachmentFrames(t *testing.T) {
	header := `{"scope":"` + strings.Repeat("a", 64) + `","cwd":"/tmp/tome-a2a-171717/project","name":"build"}`
	resize := `{"columns":82,"rows":27}` + "\n"
	for _, split := range []int{1, len(header), len(header) + 1, len(header) + 4} {
		body := header + "\n" + resize
		input := bufio.NewReader(io.MultiReader(strings.NewReader(body[:split]), strings.NewReader(body[split:])))
		q, err := readAttachment(input)
		if err != nil || q.Name != "build" || q.Action != "attach" {
			t.Fatal(q, err)
		}
		data, err := io.ReadAll(input)
		if err != nil || string(data) != resize {
			t.Fatalf("split %d, remaining %q, error %v", split, data, err)
		}
	}
}

// Identify the first viewer selected by the pump without relying on map order.
type terminalReader struct {
	net.Conn
	peer    net.Conn
	started chan<- net.Conn
	once    sync.Once
}

func (r *terminalReader) Write(b []byte) (int, error) {
	r.once.Do(func() { r.started <- r.peer })
	return r.Conn.Write(b)
}

func TestStalledTerminalViewer(t *testing.T) {
	master, shell, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	s := terminalShell{master: master, viewers: make(map[net.Conn]bool), done: make(chan struct{})}
	started := make(chan net.Conn, 2)
	for range 2 {
		c, peer := net.Pipe()
		defer peer.Close()
		defer c.Close()
		s.viewers[&terminalReader{Conn: c, peer: peer, started: started}] = true
	}
	go s.pump()
	if _, err := shell.Write([]byte("abc")); err != nil {
		t.Fatal(err)
	}
	shell.Close()
	next := func() net.Conn {
		select {
		case c := <-started:
			return c
		case <-time.After(4 * time.Second):
			t.Fatal("output never reached both viewers")
		}
		return nil
	}
	stalled, reader := next(), next()
	reader.SetReadDeadline(time.Now().Add(4 * time.Second))
	var data [7]byte
	if _, err := io.ReadFull(reader, data[:]); err != nil || string(data[:]) != "\x00\x00\x00\x03abc" {
		t.Fatalf("active viewer lost the frame: %v, %v", data, err)
	}
	stalled.Close()
	tail, err := io.ReadAll(reader)
	if err != nil || !bytes.Equal(tail, make([]byte, 4)) {
		t.Fatalf("expected exit frame, got %v, %v", tail, err)
	}
	<-s.done
}
