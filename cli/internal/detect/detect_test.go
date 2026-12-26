package detect

import "testing"

func TestParseRepoSlug(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"git@github.com:butttons/nod.git", "butttons/nod"},
		{"https://github.com/butttons/nod.git", "butttons/nod"},
		{"https://github.com/butttons/nod/", "butttons/nod"},
		{"ssh://git@github.com/org/repo.git", "org/repo"},
		{"", ""},
	}
	for _, tc := range cases {
		if got := ParseRepoSlug(tc.in); got != tc.want {
			t.Errorf("ParseRepoSlug(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestDetectGenericNodEnvPrecedence(t *testing.T) {
	t.Setenv("NOD_AGENT_ID", "nod-agent-1")
	t.Setenv("NOD_PARENT_AGENT_ID", "nod-parent-0")
	t.Setenv("NOD_SERVER_ID", "nod-srv-1")
	t.Setenv("NOD_AGENT_TITLE", "Worker A")
	t.Setenv("NOD_LINEAGE", "root, nod-parent-0, nod-agent-1")
	// Fallback env vars must lose to NOD_*
	t.Setenv("PASEO_AGENT_ID", "fallback-agent")
	t.Setenv("PASEO_PARENT_AGENT_ID", "fallback-parent")
	t.Setenv("PASEO_SERVER_ID", "fallback-srv")
	t.Setenv("PASEO_AGENT_TITLE", "Fallback Title")

	info := Detect("custom-host")
	if info.Host != "custom-host" {
		t.Fatalf("expected custom-host, got %q", info.Host)
	}
	if info.AgentID != "nod-agent-1" || info.ParentAgentID != "nod-parent-0" {
		t.Fatalf("unexpected IDs: %+v", info)
	}
	if info.ServerID != "nod-srv-1" || info.AgentTitle != "Worker A" {
		t.Fatalf("unexpected server/title: %+v", info)
	}
	if info.Lineage != "root -> nod-parent-0 -> nod-agent-1" {
		t.Fatalf("unexpected lineage: %q", info.Lineage)
	}
}

func TestDetectFallbackEnv(t *testing.T) {
	t.Setenv("NOD_AGENT_ID", "")
	t.Setenv("NOD_PARENT_AGENT_ID", "")
	t.Setenv("NOD_SERVER_ID", "")
	t.Setenv("NOD_AGENT_TITLE", "")
	t.Setenv("NOD_LINEAGE", "")
	t.Setenv("PASEO_AGENT_ID", "agent-123")
	t.Setenv("PASEO_PARENT_AGENT_ID", "parent-001")
	t.Setenv("PASEO_SERVER_ID", "srv-1")
	t.Setenv("PASEO_AGENT_TITLE", "CLI Builder")

	info := Detect("")
	if info.AgentID != "agent-123" || info.ParentAgentID != "parent-001" {
		t.Fatalf("unexpected fallback IDs: %+v", info)
	}
	if info.ServerID != "srv-1" || info.AgentTitle != "CLI Builder" {
		t.Fatalf("unexpected fallback server/title: %+v", info)
	}
	if info.Lineage != "parent-001 -> agent-123" {
		t.Fatalf("unexpected fallback lineage: %q", info.Lineage)
	}
}
