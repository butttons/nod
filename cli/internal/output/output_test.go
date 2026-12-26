package output

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
)

func TestBoundLinesTruncation(t *testing.T) {
	var lines []string
	for i := 1; i <= 60; i++ {
		lines = append(lines, fmt.Sprintf("line %d", i))
	}
	raw := strings.Join(lines, "\n") + "\n"

	bounded, truncated := BoundLines(raw, 40, 5, 3, false)
	if !truncated {
		t.Fatal("expected truncation")
	}
	if !strings.Contains(bounded, "... (52 lines omitted; pass --full for all)") {
		t.Fatalf("missing omission banner: %q", bounded)
	}
	if !strings.Contains(bounded, "line 1\n") || !strings.Contains(bounded, "line 60\n") {
		t.Fatalf("missing head/tail lines: %q", bounded)
	}

	full, truncated := BoundLines(raw, 40, 5, 3, true)
	if truncated || full != raw {
		t.Fatal("expected --full to disable truncation")
	}
}

func TestErrorfFormat(t *testing.T) {
	var buf bytes.Buffer
	Errorf(&buf, "nod URL missing", "export NOD_URL=https://nod.example.com")
	got := buf.String()
	want := "error: nod URL missing\nnext: export NOD_URL=https://nod.example.com\n"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestSingleLine(t *testing.T) {
	got := SingleLine("hello\n\tworld   again", 12)
	if got != "hello world…" {
		t.Fatalf("unexpected SingleLine: %q", got)
	}
}
