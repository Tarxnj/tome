package main

import (
	"cmp"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

func (idx *fileIndex) expand(ctx context.Context, prefix string) error {
	if prefix == "" || idx.truncated || len(idx.parked) == 0 {
		return nil
	}
	// A cancelled expansion leaves the original index available for a retry.
	next := *idx
	next.parked = nil
	next.deadline = time.Now().Add(30 * time.Second)
	for _, folder := range idx.parked {
		if !strings.HasPrefix(prefix, strings.ToLower(folder.path)+"/") {
			next.parked = append(next.parked, folder)
			continue
		}
		if info, err := os.Lstat(filepath.Join(idx.root, folder.path)); err != nil || !info.IsDir() {
			continue
		}
		if err := next.walk(ctx, folder, prefix); err != nil {
			return err
		}
		if next.truncated {
			break
		}
	}
	*idx = next
	return nil
}

type searchMatch struct {
	Path   string `json:"path"`
	Dir    bool   `json:"dir"`
	Marks  []int  `json:"marks,omitempty"`
	score  int
	length int
}

func rank(path, prefix string, words []string, hits []bool) int {
	folded := strings.ToLower(path)
	tail, ok := strings.CutPrefix(folded, prefix)
	if !ok || tail == "" || len(words) == 0 && strings.Contains(tail, "/") {
		return -1
	}
	score := 0
	for _, term := range words {
		word, exclude := strings.CutPrefix(term, "!")
		anchored := strings.HasPrefix(word, "^")
		literal := anchored || strings.HasPrefix(word, "'")
		if literal {
			word = word[1:]
		}
		word, end := strings.CutSuffix(word, "$")
		if word == "" {
			continue
		}
		at := strings.Index(tail, word)
		if end {
			at = strings.LastIndex(tail, word)
		}
		exact := at >= 0 && (!anchored || at == 0) && (!end || at+len(word) == len(tail))
		if exclude {
			if exact {
				return -1
			}
			continue
		}
		if exact {
			score += 100
			base := strings.LastIndexByte(tail, '/') + 1
			if at >= base {
				score += 60
			}
			if at == base {
				score += 30
			}
			if hits != nil {
				for i := range word {
					hits[len(prefix)+at+i] = true
				}
			}
			continue
		}
		if literal || end {
			return -1
		}
		at = 0
		for _, r := range word {
			step := strings.IndexRune(tail[at:], r)
			if step == -1 {
				return -1
			}
			if step == 0 {
				score += 3
			} else {
				score++
			}
			at += step
			if hits != nil {
				hits[len(prefix)+at] = true
			}
			at += utf8.RuneLen(r)
		}
	}
	return score
}

func (idx *fileIndex) query(ctx context.Context, query string, limit int) (any, error) {
	text := strings.ToLower(strings.TrimSpace(query))
	slash := strings.LastIndexByte(text, '/') + 1
	prefix, words := text[:slash], strings.Fields(text[slash:])
	if err := idx.expand(ctx, prefix); err != nil {
		return nil, err
	}
	matches := []searchMatch{}
	for _, e := range idx.entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		score := rank(e.Path, prefix, words, nil)
		if score < 0 {
			continue
		}
		length := 0
		for _, r := range e.Path {
			length += utf16.RuneLen(r)
		}
		matches = append(matches, searchMatch{Path: e.Path, Dir: e.Kind == "directory", score: score, length: length})
	}
	slices.SortFunc(matches, func(a, b searchMatch) int {
		if len(words) == 0 && a.Dir != b.Dir {
			if a.Dir {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(b.score, a.score), cmp.Compare(a.length, b.length), strings.Compare(a.Path, b.Path))
	})
	matches = matches[:min(limit, len(matches))]
	for i := range matches {
		if len(words) == 0 {
			break
		}
		m := &matches[i]
		hits := make([]bool, len(strings.ToLower(m.Path)))
		rank(m.Path, prefix, words, hits)
		// Consumers address JavaScript strings in UTF-16 code units.
		offset, pos := 0, 0
		for _, r := range m.Path {
			if hits[offset] {
				m.Marks = append(m.Marks, pos)
			}
			offset += utf8.RuneLen(unicode.ToLower(r))
			pos += utf16.RuneLen(r)
		}
	}
	return map[string]any{"matches": matches, "complete": true, "scanned": len(idx.entries), "truncated": idx.truncated}, nil
}
