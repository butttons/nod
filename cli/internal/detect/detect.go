package detect

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// AgentInfo mirrors the canonical `agent` payload sent to POST /v1/decisions.
type AgentInfo struct {
	Host          string `json:"host"`
	Repo          string `json:"repo,omitempty"`
	Branch        string `json:"branch,omitempty"`
	AgentID       string `json:"agentId,omitempty"`
	AgentTitle    string `json:"agentTitle,omitempty"`
	ServerID      string `json:"serverId,omitempty"`
	ParentAgentID string `json:"parentAgentId,omitempty"`
	Lineage       string `json:"lineage,omitempty"`
}

// Detect gathers hostname, git repo/branch, and agent metadata from environment variables.
// Prefers generic NOD_* env vars, with silent fallback to PASEO_* env vars if present.
// hostOverride replaces os.Hostname() when non-empty.
func Detect(hostOverride string) AgentInfo {
	host := strings.TrimSpace(hostOverride)
	if host == "" {
		if h, err := os.Hostname(); err == nil {
			host = h
		} else {
			host = "unknown"
		}
	}

	repo, branch := DetectGit("")
	agentID := firstEnv("NOD_AGENT_ID", "PASEO_AGENT_ID")
	parentID := firstEnv("NOD_PARENT_AGENT_ID", "PASEO_PARENT_AGENT_ID")
	serverID := firstEnv("NOD_SERVER_ID", "PASEO_SERVER_ID")
	title := firstEnv("NOD_AGENT_TITLE", "PASEO_AGENT_TITLE")

	lineage := ""
	if raw := strings.TrimSpace(os.Getenv("NOD_LINEAGE")); raw != "" {
		parts := strings.Split(raw, ",")
		cleaned := make([]string, 0, len(parts))
		for _, p := range parts {
			if s := strings.TrimSpace(p); s != "" {
				cleaned = append(cleaned, s)
			}
		}
		lineage = strings.Join(cleaned, " -> ")
	} else if parentID != "" && agentID != "" {
		lineage = parentID + " -> " + agentID
	} else if agentID != "" {
		lineage = agentID
	}

	return AgentInfo{
		Host:          host,
		Repo:          repo,
		Branch:        branch,
		AgentID:       agentID,
		AgentTitle:    title,
		ServerID:      serverID,
		ParentAgentID: parentID,
		Lineage:       lineage,
	}
}

func firstEnv(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

// DetectGit returns (repo, branch) for the given directory (or cwd if empty).
// Repo is parsed from the `origin` remote URL (e.g. "owner/repo"), falling back to the
// repo top-level directory basename.
func DetectGit(dir string) (repo string, branch string) {
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()

	remote := runGit(ctx, dir, "remote", "get-url", "origin")
	if remote != "" {
		repo = ParseRepoSlug(remote)
	}
	if repo == "" {
		top := runGit(ctx, dir, "rev-parse", "--show-toplevel")
		if top != "" {
			repo = filepath.Base(top)
		}
	}
	branch = runGit(ctx, dir, "rev-parse", "--abbrev-ref", "HEAD")
	return repo, branch
}

// ParseRepoSlug extracts "owner/name" (or "name") from SSH/HTTPS git remote URLs.
func ParseRepoSlug(remoteURL string) string {
	u := strings.TrimSpace(remoteURL)
	u = strings.TrimSuffix(u, ".git")
	u = strings.TrimSuffix(u, "/")
	if u == "" {
		return ""
	}
	// Handle SCP-like syntax: git@github.com:owner/repo
	if !strings.Contains(u, "://") {
		if idx := strings.Index(u, ":"); idx >= 0 && idx+1 < len(u) {
			return strings.TrimPrefix(u[idx+1:], "/")
		}
	}
	// Handle https://github.com/owner/repo or ssh://git@host/owner/repo
	if idx := strings.Index(u, "://"); idx >= 0 {
		rest := u[idx+3:]
		if slash := strings.Index(rest, "/"); slash >= 0 {
			return strings.TrimPrefix(rest[slash+1:], "/")
		}
	}
	return filepath.Base(u)
}

func runGit(ctx context.Context, dir string, args ...string) string {
	cmd := exec.CommandContext(ctx, "git", args...)
	if dir != "" {
		cmd.Dir = dir
	}
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return ""
	}
	return strings.TrimSpace(out.String())
}
