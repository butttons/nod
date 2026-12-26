package guide

import (
	"embed"
	"fmt"
	"sort"
	"strings"
)

//go:embed topics/*.md
var topicsFS embed.FS

// Topics lists all embedded offline guide topics in stable order.
func Topics() []string {
	entries, err := topicsFS.ReadDir("topics")
	if err != nil {
		return nil
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		out = append(out, strings.TrimSuffix(e.Name(), ".md"))
	}
	sort.Strings(out)
	// Put overview first for readability.
	for i, t := range out {
		if t == "overview" && i > 0 {
			copy(out[1:i+1], out[0:i])
			out[0] = "overview"
			break
		}
	}
	return out
}

// Get returns the embedded markdown cheat sheet for topic (defaults to "overview").
func Get(topic string) (string, error) {
	t := strings.ToLower(strings.TrimSpace(topic))
	if t == "" {
		t = "overview"
	}
	data, err := topicsFS.ReadFile("topics/" + t + ".md")
	if err != nil {
		return "", fmt.Errorf("unknown guide topic %q (available: %s)", t, strings.Join(Topics(), ", "))
	}
	return string(data), nil
}
