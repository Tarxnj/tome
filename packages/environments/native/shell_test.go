package main

import (
	"bytes"
	"testing"
	"time"
	"unicode/utf8"
)

func TestMixedOutputWindows(t *testing.T) {
	chunks := []string{"x🌱", "🌱\né", "a\n", "文", "ab\n🦉\n", "\n", "\\", "y\n", "hello"}
	for _, maxLines := range []int{0, 1, 2, 6} {
		for _, maxBytes := range []int{0, 1, 3, 4, 8, 12, 20, 128} {
			keep := capture{ready: time.Now().Add(time.Hour), window: &outputWindow{MaxBytes: float64(maxBytes), MaxLines: float64(maxLines)}}
			var all []byte
			var streams []string
			for i, part := range chunks {
				channel := []string{"stdout", "stderr"}[(i/2)%2]
				for range len(part) {
					streams = append(streams, channel)
				}
				all = append(all, part...)
				keep.push(channel, []byte(part), nil)
				// Pick the shortest complete suffix with one character or newline beyond the limit.
				at := len(all)
				if maxLines > 0 && maxBytes > 0 {
					for at > 0 && len(all)-at <= maxBytes && bytes.Count(all[at:], []byte("\n")) <= maxLines {
						_, size := utf8.DecodeLastRune(all[:at])
						at -= size
					}
				}
				if keep.skippedBytes != at || keep.skippedLines != bytes.Count(all[:at], []byte("\n")) || keep.skippedEnd != (at > 0 && all[at-1] == '\n') {
					t.Fatalf("limits %d/%d, input %q: dropped %d bytes instead of %d", maxBytes, maxLines, all, keep.skippedBytes, at)
				}
				for _, s := range keep.segments {
					if len(s.data) == 0 || !utf8.Valid(s.data) || !bytes.HasPrefix(all[at:], s.data) {
						t.Fatalf("bad segment %q, remaining %q", s.data, all[at:])
					}
					for range len(s.data) {
						if s.stream != streams[at] {
							t.Fatalf("byte %d moved to %s", at, s.stream)
						}
						at++
					}
				}
				if at != len(all) {
					t.Fatal("missing output")
				}
			}
		}
	}
}

func TestStreamSplits(t *testing.T) {
	for _, input := range []string{"\ufeff\ufeffa猫\n🐈é", "a\xe1\x81\xff\xf0", "\xe0\x80\xf0\x90\x80", "foo\xe2\x82", "\x80\x81\x82b", "x\xf4\x90\x80\x80", "\xef\xbb"} {
		for split := 0; split <= len(input); split++ {
			c := capture{ready: time.Now().Add(time.Hour), window: &outputWindow{MaxBytes: 256, MaxLines: 4}}
			w := streamWriter{capture: &c, stream: "stdout"}
			// A caller can reuse its input buffer after Write returns.
			buf := make([]byte, len(input))
			for _, part := range []string{input[:split], input[split:]} {
				n := copy(buf, part)
				if size, err := w.Write(buf[:n]); err != nil || size != n {
					t.Fatalf("write %d: %v", size, err)
				}
				clear(buf)
			}
			w.finish()
			want := text([]byte(input), true)
			if len(c.segments) != 1 || string(c.segments[0].data) != want {
				t.Fatalf("input %x at %d: got %v, want %q", input, split, c.segments, want)
			}
		}
	}
}

func BenchmarkCommandWindow(b *testing.B) {
	for _, size := range []struct {
		name    string
		limit   int
		streams int
	}{{"small", 50 << 10, 1}, {"large", 4 << 20, 1}, {"mixed", 4 << 20, 2}} {
		b.Run(size.name, func(b *testing.B) {
			const total = 8 << 20
			chunk := bytes.Repeat([]byte("logline\n"), 4096)
			b.ReportAllocs()
			b.SetBytes(total)
			for b.Loop() {
				c := capture{ready: time.Now().Add(time.Hour), window: &outputWindow{
					MaxBytes: float64(size.limit), MaxLines: float64(size.limit / 8),
				}}
				pipes := [...]streamWriter{{stream: "stdout", capture: &c}, {stream: "stderr", capture: &c}}
				for i := range total / len(chunk) {
					if _, err := pipes[i%size.streams].Write(chunk); err != nil {
						b.Fatal(err)
					}
				}
				if c.pendingBytes != size.limit+1 || c.pendingBytes+c.skippedBytes != total {
					b.Fatal("bad output window")
				}
			}
		})
	}
}
