package output

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"
)

const (
	DefaultMaxLines = 40
	DefaultHead     = 20
	DefaultTail     = 10
)

// IsTTY reports whether w is connected to a character device (terminal).
func IsTTY(w io.Writer) bool {
	f, ok := w.(*os.File)
	if !ok {
		return false
	}
	fi, err := f.Stat()
	if err != nil {
		return false
	}
	return (fi.Mode() & os.ModeCharDevice) != 0
}

// Mode represents the active output rendering mode.
type Mode int

const (
	ModePiped Mode = iota
	ModeTTY
	ModeJSON
)

// ResolveMode chooses ModeJSON if wantJSON, ModeTTY if stdout is a TTY, else ModePiped.
func ResolveMode(w io.Writer, wantJSON bool) Mode {
	if wantJSON {
		return ModeJSON
	}
	if IsTTY(w) {
		return ModeTTY
	}
	return ModePiped
}

// WriteJSON encodes v as indented JSON on a TTY or compact JSON when piped.
func WriteJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	if IsTTY(w) {
		enc.SetIndent("", "  ")
	}
	return enc.Encode(v)
}

// BoundLines caps text output using head + tail omission when !full and lines exceed maxLines.
func BoundLines(s string, maxLines, head, tail int, full bool) (string, bool) {
	if full || s == "" {
		return s, false
	}
	if maxLines <= 0 {
		maxLines = DefaultMaxLines
	}
	if head <= 0 {
		head = DefaultHead
	}
	if tail <= 0 {
		tail = DefaultTail
	}
	lines := strings.Split(s, "\n")
	// Handle single trailing newline gracefully so line count matches visible lines.
	hasTrailingNL := strings.HasSuffix(s, "\n")
	if hasTrailingNL {
		lines = lines[:len(lines)-1]
	}
	if len(lines) <= maxLines || head+tail >= len(lines) {
		return s, false
	}
	omitted := len(lines) - head - tail
	out := make([]string, 0, head+tail+1)
	out = append(out, lines[:head]...)
	out = append(out, fmt.Sprintf("... (%d lines omitted; pass --full for all)", omitted))
	out = append(out, lines[len(lines)-tail:]...)
	res := strings.Join(out, "\n")
	if hasTrailingNL {
		res += "\n"
	}
	return res, true
}

// BoundSlice bounds a slice of formatted rows (head + tail) and returns the rendered text.
func BoundSlice(rows []string, maxRows, head, tail int, full bool) (string, bool) {
	if len(rows) == 0 {
		return "", false
	}
	raw := strings.Join(rows, "\n") + "\n"
	return BoundLines(raw, maxRows, head, tail, full)
}

// SingleLine collapses newlines and excess whitespace for compact piped output.
func SingleLine(s string, maxRunes int) string {
	fields := strings.Fields(s)
	out := strings.Join(fields, " ")
	if maxRunes > 0 {
		r := []rune(out)
		if len(r) > maxRunes {
			return string(r[:maxRunes-1]) + "…"
		}
	}
	return out
}

// Errorf prints a Blood-style HATEOAS error with a crisp reason and an exact runnable next command.
func Errorf(w io.Writer, reason string, nextCmd string) {
	fmt.Fprintf(w, "error: %s\n", strings.TrimSpace(reason))
	if strings.TrimSpace(nextCmd) != "" {
		fmt.Fprintf(w, "next: %s\n", strings.TrimSpace(nextCmd))
	}
}

// Footer prints a helpful next-command footer on TTY only.
func Footer(w io.Writer, mode Mode, lines ...string) {
	if mode != ModeTTY || len(lines) == 0 {
		return
	}
	fmt.Fprintln(w)
	for _, l := range lines {
		fmt.Fprintf(w, "  next: %s\n", l)
	}
}
