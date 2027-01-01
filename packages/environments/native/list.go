package main

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type entry struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
}
type listOptions struct {
	Hidden     *bool    `json:"hidden"`
	Gitignore  *bool    `json:"gitignore"`
	Exclude    []string `json:"exclude"`
	Defer      []string `json:"defer"`
	MaxEntries *float64 `json:"maxEntries"`
	MaxBytes   *float64 `json:"maxBytes"`
	TimeoutMs  *float64 `json:"timeoutMs"`
}
type ignoreRule struct {
	base      string
	pattern   *regexp.Regexp
	negate    bool
	directory bool
}

func rulePattern(pattern string) *regexp.Regexp {
	anchored := strings.Contains(strings.TrimPrefix(pattern, "/"), "/") || strings.HasPrefix(pattern, "/")
	pattern = strings.TrimPrefix(pattern, "/")
	var out strings.Builder
	if !caseSensitivePaths {
		out.WriteString("(?i)")
	}
	if anchored {
		out.WriteString("^")
	} else {
		out.WriteString("(^|/)")
	}
	chars := []rune(pattern)
	for i := 0; i < len(chars); i++ {
		switch chars[i] {
		case '*':
			if i+1 < len(chars) && chars[i+1] == '*' {
				i++
				if i+1 < len(chars) && chars[i+1] == '/' {
					i++
					out.WriteString("(.*/)?")
				} else {
					out.WriteString(".*")
				}
			} else {
				out.WriteString("[^/]*")
			}
		case '?':
			out.WriteString("[^/]")
		case '[':
			end := i + 1
			for end < len(chars) && chars[end] != ']' && chars[end] != '/' && chars[end] != '\\' {
				end++
			}
			if end >= len(chars) || chars[end] != ']' || end == i+1 {
				out.WriteString("\\[")
				continue
			}
			set := string(chars[i+1 : end])
			if set[0] == '!' || set[0] == '^' {
				set = "^/" + set[1:]
			}
			out.WriteString("[" + set + "]")
			i = end
		case '\\':
			if i+1 < len(chars) {
				i++
				out.WriteString(regexp.QuoteMeta(string(chars[i])))
			} else {
				out.WriteString("\\\\")
			}
		default:
			out.WriteString(regexp.QuoteMeta(string(chars[i])))
		}
	}
	out.WriteString("$")
	patternRE, err := regexp.Compile(out.String())
	if err != nil {
		return nil
	}
	return patternRE
}
func readIgnoreFile(path string) []byte {
	file, err := openRegularReader(path, true)
	if err != nil {
		return nil
	}
	defer file.Close()
	b, err := io.ReadAll(io.LimitReader(file, 1024*1024+1))
	if err != nil || len(b) > 1024*1024 {
		return nil
	}
	return b
}

func pointer(path, prefix string) string {
	line := strings.TrimRight(string(readIgnoreFile(path)), "\r\n")
	if !strings.HasPrefix(line, prefix) || len(line) == len(prefix) {
		return ""
	}
	target, err := literalPath(filepath.Dir(path), line[len(prefix):])
	if err != nil {
		return ""
	}
	return target
}

func workTree(dir string) (string, string) {
	for ; ; dir = filepath.Dir(dir) {
		marker := filepath.Join(dir, ".git")
		if stat, err := os.Lstat(marker); err == nil {
			if !stat.IsDir() {
				marker = pointer(marker, "gitdir: ")
			}
			if marker != "" {
				head, err := os.Lstat(filepath.Join(marker, "HEAD"))
				if err == nil && head.Mode().IsRegular() {
					common := pointer(filepath.Join(marker, "commondir"), "")
					if common == "" {
						common = marker
					}
					return dir, common
				}
			}
		}
		if filepath.Dir(dir) == dir {
			return "", ""
		}
	}
}

func addRules(rules []ignoreRule, base, file string) []ignoreRule {
	rules = rules[:len(rules):len(rules)]
	b := readIgnoreFile(file)
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimRight(strings.TrimSuffix(line, "\r"), " ")
		if line == "" || line[0] == '#' {
			continue
		}
		negate := line[0] == '!'
		if negate {
			line = line[1:]
		}
		directory := strings.HasSuffix(line, "/")
		line = strings.TrimSuffix(line, "/")
		if line == "" {
			continue
		}
		pattern := rulePattern(line)
		if pattern != nil {
			rules = append(rules, ignoreRule{base, pattern, negate, directory})
		}
	}
	return rules
}
func ignored(rules []ignoreRule, path string, dir bool) bool {
	ignored := false
	for _, r := range rules {
		rel, err := filepath.Rel(r.base, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			continue
		}
		rel = filepath.ToSlash(rel)
		if (!r.directory || dir) && r.pattern.MatchString(rel) {
			ignored = !r.negate
		}
	}
	return ignored
}

type searchFolder struct {
	path  string
	rules []ignoreRule
}

type fileIndex struct {
	root                       string
	excluded                   map[string]bool
	hideDots                   bool
	ignore                     bool
	deferNames                 []string
	parked                     []searchFolder
	entries                    []entry
	truncated                  bool
	maxEntries, maxBytes, used int
	deadline                   time.Time
}

func list(ctx context.Context, root string, opts listOptions, search bool) (*fileIndex, error) {
	idx := &fileIndex{
		root: root, excluded: map[string]bool{".git": true}, entries: []entry{},
		hideDots:   opts.Hidden != nil && !*opts.Hidden,
		maxEntries: 100000, maxBytes: 32 * 1024 * 1024,
		deadline: time.Now().Add(30 * time.Second),
	}
	for _, n := range []*float64{opts.MaxEntries, opts.MaxBytes, opts.TimeoutMs} {
		if n != nil && !natural(*n) {
			return nil, invalid("Invalid listing limit")
		}
	}
	if search {
		idx.maxEntries = 500000
		idx.deferNames = opts.Defer
	}
	if opts.MaxEntries != nil {
		idx.maxEntries = int(*opts.MaxEntries)
	}
	if search && idx.maxEntries == 0 {
		return nil, invalid("Expected a positive file index limit")
	}
	if opts.MaxBytes != nil {
		idx.maxBytes = int(*opts.MaxBytes)
	}
	if opts.TimeoutMs != nil {
		const maxMillis = (1<<63 - 1) / time.Millisecond
		idx.deadline = time.Now().Add(min(time.Duration(*opts.TimeoutMs), maxMillis) * time.Millisecond)
	}
	st, err := os.Stat(root)
	if err != nil {
		return nil, err
	}
	if !st.IsDir() {
		return nil, &failure{Code: "not_directory", Message: "Expected a directory", Path: root}
	}
	for _, n := range opts.Exclude {
		idx.excluded[n] = true
	}
	var rules []ignoreRule
	if opts.Gitignore == nil || *opts.Gitignore {
		idx.ignore = search
		if gitRoot, common := workTree(root); gitRoot != "" {
			idx.ignore = true
			rules = addRules(rules, gitRoot, filepath.Join(common, "info", "exclude"))
			var parents []string
			for p := root; p != gitRoot; p = filepath.Dir(p) {
				parents = append(parents, filepath.Dir(p))
			}
			for i := len(parents) - 1; i >= 0; i-- {
				rules = addRules(rules, parents[i], filepath.Join(parents[i], ".gitignore"))
			}
		}
	}
	return idx, idx.walk(ctx, searchFolder{rules: rules}, "")
}

func (idx *fileIndex) deferred(name string) bool {
	for _, pattern := range idx.deferNames {
		if pattern == name || strings.HasPrefix(pattern, "*.") && strings.HasSuffix(name, pattern[1:]) {
			return true
		}
	}
	return false
}

func (idx *fileIndex) walk(ctx context.Context, folder searchFolder, prefix string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if time.Now().After(idx.deadline) {
		idx.truncated = true
		return nil
	}
	dir := filepath.Join(idx.root, folder.path)
	rules := folder.rules
	if idx.ignore {
		rules = addRules(rules, dir, filepath.Join(dir, ".gitignore"))
	}
	children, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, child := range children {
		if err := ctx.Err(); err != nil {
			return err
		}
		name := child.Name()
		if idx.excluded[name] || (idx.hideDots && strings.HasPrefix(name, ".")) {
			continue
		}
		if ignored(rules, filepath.Join(dir, name), child.IsDir()) {
			continue
		}
		rel := name
		if folder.path != "" {
			rel = folder.path + "/" + name
		}
		kind := "file"
		if child.Type()&os.ModeSymlink != 0 {
			kind = "symlink"
		} else if child.IsDir() {
			kind = "directory"
		} else if !child.Type().IsRegular() {
			continue
		}
		cost := len(rel) + 2
		if len(idx.entries) >= idx.maxEntries || idx.used+cost > idx.maxBytes || time.Now().After(idx.deadline) {
			idx.truncated = true
			return nil
		}
		idx.used += cost
		idx.entries = append(idx.entries, entry{rel, kind})
		if kind == "directory" {
			next := searchFolder{path: rel, rules: rules}
			if idx.deferred(name) && !strings.HasPrefix(prefix, strings.ToLower(rel)+"/") {
				idx.parked = append(idx.parked, next)
			} else if err := idx.walk(ctx, next, prefix); err != nil || idx.truncated {
				return err
			}
		}
	}
	return nil
}
