// Copyright The Dagu Authors
// SPDX-License-Identifier: GPL-3.0-or-later

package dagfiles

import "strings"

// The results of dowild. An abort ends the retries of the "*" that called
// it: wildAbortAll every retry, wildAbortToStarStar those up to a "**".
const (
	wildMatch = iota
	wildNoMatch
	wildAbortAll
	wildAbortToStarStar
)

// wildmatch reports whether text, a path with slashes, matches pattern as
// Git matches a path to a rule of a .gitignore: "*", "?" and a class never
// match a slash, "**" between slashes matches any number of folders, and a
// backslash makes the next character match itself. It compares bytes, as
// Git does.
func wildmatch(pattern, text string) bool {
	return dowild(pattern, text) == wildMatch
}

// dowild is the matcher of Git's wildmatch.c with WM_PATHNAME.
func dowild(p, text string) int {
	pi, ti := 0, 0
	for ; pi < len(p); pi, ti = pi+1, ti+1 {
		pc := p[pi]
		if ti == len(text) && pc != '*' {
			return wildAbortAll
		}
		var tc byte
		if ti < len(text) {
			tc = text[ti]
		}
		switch pc {
		case '\\':
			// A trailing backslash matches nothing.
			pi++
			if pi == len(p) || tc != p[pi] {
				return wildNoMatch
			}
		case '?':
			if tc == '/' {
				return wildNoMatch
			}
		case '*':
			matchSlash := false
			pi++
			if pi < len(p) && p[pi] == '*' {
				second := pi
				for pi < len(p) && p[pi] == '*' {
					pi++
				}
				if (second < 2 || p[second-2] == '/') &&
					(pi == len(p) || p[pi] == '/' || strings.HasPrefix(p[pi:], `\/`)) {
					// "**/" may match no folder at all.
					if pi < len(p) && p[pi] == '/' && dowild(p[pi+1:], text[ti:]) == wildMatch {
						return wildMatch
					}
					matchSlash = true
				}
			}
			if pi == len(p) {
				// A trailing "**" matches the rest, a trailing "*" the
				// rest of one name.
				if !matchSlash && strings.IndexByte(text[ti:], '/') >= 0 {
					return wildAbortToStarStar
				}
				return wildMatch
			}
			if !matchSlash && p[pi] == '/' {
				// A "*" before a slash matches the rest of one name; the
				// loop then takes the slash.
				slash := strings.IndexByte(text[ti:], '/')
				if slash < 0 {
					return wildAbortAll
				}
				ti += slash
				continue
			}
			for ti < len(text) {
				if !globSpecial(p[pi]) {
					// Skip to the first byte that the literal after the
					// star matches, within one name for a single star.
					for ti < len(text) && (matchSlash || text[ti] != '/') && text[ti] != p[pi] {
						ti++
					}
					if ti == len(text) || text[ti] != p[pi] {
						if matchSlash {
							return wildAbortAll
						}
						return wildAbortToStarStar
					}
				}
				matched := dowild(p[pi:], text[ti:])
				if matched != wildNoMatch {
					if !matchSlash || matched != wildAbortToStarStar {
						return matched
					}
				} else if !matchSlash && text[ti] == '/' {
					return wildAbortToStarStar
				}
				ti++
			}
			return wildAbortAll
		case '[':
			next, result := matchClass(p, pi, tc)
			if result != wildMatch {
				return result
			}
			pi = next
		default:
			if tc != pc {
				return wildNoMatch
			}
		}
	}
	if ti < len(text) {
		return wildNoMatch
	}
	return wildMatch
}

// matchClass matches tc to the class that opens at p[open], and returns the
// index of the "]" that closes it. A class never matches a slash.
func matchClass(p string, open int, tc byte) (int, int) {
	pi := open + 1
	if pi == len(p) {
		return 0, wildAbortAll
	}
	pc := p[pi]
	negated := pc == '!' || pc == '^'
	if negated {
		pi++
		if pi == len(p) {
			return 0, wildAbortAll
		}
		pc = p[pi]
	}
	var prev byte
	matched := false
	for {
		switch {
		case pc == '\\':
			pi++
			if pi == len(p) {
				return 0, wildAbortAll
			}
			pc = p[pi]
			if tc == pc {
				matched = true
			}
		case pc == '-' && prev != 0 && pi+1 < len(p) && p[pi+1] != ']':
			pi++
			pc = p[pi]
			if pc == '\\' {
				pi++
				if pi == len(p) {
					return 0, wildAbortAll
				}
				pc = p[pi]
			}
			if tc >= prev && tc <= pc {
				matched = true
			}
			pc = 0 // A range ends with no character for the next one.
		case pc == '[' && pi+1 < len(p) && p[pi+1] == ':':
			name := pi + 2
			end := strings.IndexByte(p[name:], ']')
			if end < 0 {
				return 0, wildAbortAll
			}
			end += name
			if end == name || p[end-1] != ':' {
				// No "[:name:]": the "[" stands for itself.
				if tc == '[' {
					matched = true
				}
				break
			}
			in, known := inPOSIXClass(p[name:end-1], tc)
			if !known {
				return 0, wildAbortAll
			}
			if in {
				matched = true
			}
			pi = end
			pc = 0
		default:
			if tc == pc {
				matched = true
			}
		}
		prev = pc
		pi++
		if pi == len(p) {
			return 0, wildAbortAll
		}
		pc = p[pi]
		if pc == ']' {
			break
		}
	}
	if matched == negated || tc == '/' {
		return 0, wildNoMatch
	}
	return pi, wildMatch
}

// inPOSIXClass reports whether c, an ASCII character, is in the POSIX class
// called name, and false for known when there is no class of that name.
func inPOSIXClass(name string, c byte) (in, known bool) {
	lower := 'a' <= c && c <= 'z'
	upper := 'A' <= c && c <= 'Z'
	digit := '0' <= c && c <= '9'
	graph := '!' <= c && c <= '~'
	switch name {
	case "alnum":
		return lower || upper || digit, true
	case "alpha":
		return lower || upper, true
	case "blank":
		return c == ' ' || c == '\t', true
	case "cntrl":
		return c < ' ' || c == 0x7f, true
	case "digit":
		return digit, true
	case "graph":
		return graph, true
	case "lower":
		return lower, true
	case "print":
		return graph || c == ' ', true
	case "punct":
		return graph && !lower && !upper && !digit, true
	case "space":
		// Git's own set, without "\v" and "\f".
		return c == ' ' || c == '\t' || c == '\n' || c == '\r', true
	case "upper":
		return upper, true
	case "xdigit":
		return digit || 'a' <= c && c <= 'f' || 'A' <= c && c <= 'F', true
	}
	return false, false
}

// globSpecial reports whether c means more than itself in a pattern.
func globSpecial(c byte) bool {
	return c == '*' || c == '?' || c == '[' || c == '\\'
}
