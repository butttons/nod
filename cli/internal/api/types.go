package api

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/butttons/nod/internal/detect"
)

// DiffField accepts either a raw diff string or a normalized diff object
// ({file, added, removed, hunk}) from the server while marshaling as a string.
type DiffField string

// UnmarshalJSON decodes either a JSON string or a normalized diff object.
func (d *DiffField) UnmarshalJSON(data []byte) error {
	if string(data) == "null" {
		*d = ""
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		*d = DiffField(s)
		return nil
	}
	var obj struct {
		File    string `json:"file"`
		Added   int    `json:"added"`
		Removed int    `json:"removed"`
		Hunk    string `json:"hunk"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	if obj.File != "" && obj.Hunk != "" {
		*d = DiffField(fmt.Sprintf("%s (+%d -%d)\n%s", obj.File, obj.Added, obj.Removed, obj.Hunk))
	} else {
		*d = DiffField(obj.Hunk)
	}
	return nil
}

// HostSummary accepts either a host object from GET /v1/decisions or a bare host string.
type HostSummary struct {
	Host          string `json:"host"`
	Online        bool   `json:"online,omitempty"`
	AgentCount    int    `json:"agentCount,omitempty"`
	WaitingCount  int    `json:"waitingCount,omitempty"`
	BlockingCount int    `json:"blockingCount,omitempty"`
	LastSeenAt    string `json:"lastSeenAt,omitempty"`
}

// UnmarshalJSON decodes either a HostSummary object or a plain string.
func (h *HostSummary) UnmarshalJSON(data []byte) error {
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		h.Host = s
		return nil
	}
	type alias HostSummary
	var a alias
	if err := json.Unmarshal(data, &a); err != nil {
		return err
	}
	*h = HostSummary(a)
	return nil
}

// Option represents a selectable choice on a decision card.
type Option struct {
	Key         string `json:"key"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
	Recommended bool   `json:"recommended,omitempty"`
}

// Link represents an external reference link attached to a decision context.
type Link struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// MetaItem represents a key-value metadata pair attached to a decision context.
type MetaItem struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

// Context holds optional supporting context for a decision.
type Context struct {
	Summary string     `json:"summary,omitempty"`
	Diff    DiffField  `json:"diff,omitempty"`
	Links   []Link     `json:"links,omitempty"`
	Meta    []MetaItem `json:"meta,omitempty"`
}

// Answer represents the human answer attached to a decision.
type Answer struct {
	ChoiceKeys []string `json:"choiceKeys,omitempty"`
	Freeform   string   `json:"freeform,omitempty"`
	Pin        bool     `json:"pin,omitempty"`
	PinToTape  bool     `json:"pinToTape,omitempty"`
	PinTTL     string   `json:"pinTtl,omitempty"`
	AnsweredAt string   `json:"answeredAt,omitempty"`
}

// Decision represents a canonical nod decision card.
type Decision struct {
	ID           string           `json:"id"`
	Question     string           `json:"question"`
	Options      []Option         `json:"options,omitempty"`
	Kind         string           `json:"kind"`
	Priority     string           `json:"priority"`
	Status       string           `json:"status"`
	Context      Context          `json:"context,omitempty"`
	Agent        detect.AgentInfo `json:"agent,omitempty"`
	Wake         *bool            `json:"wake,omitempty"`
	WakePaseo    bool             `json:"wakePaseo"`
	Answer       *Answer          `json:"answer,omitempty"`
	SnoozedUntil string           `json:"snoozedUntil,omitempty"`
	CreatedAt    string           `json:"createdAt,omitempty"`
	UpdatedAt    string           `json:"updatedAt,omitempty"`
}

// ShouldWake returns true if either wake or wakePaseo is enabled on the decision.
func (d Decision) ShouldWake() bool {
	if d.Wake != nil {
		return *d.Wake
	}
	return d.WakePaseo
}

// AgentRecord represents an agent entry returned by GET /v1/decisions.
type AgentRecord struct {
	AgentID       string `json:"agentId"`
	Title         string `json:"title,omitempty"`
	Host          string `json:"host,omitempty"`
	ServerID      string `json:"serverId,omitempty"`
	ParentAgentID string `json:"parentAgentId,omitempty"`
	Repo          string `json:"repo,omitempty"`
	Branch        string `json:"branch,omitempty"`
	Status        string `json:"status,omitempty"`
	LastSeenAt    string `json:"lastSeenAt,omitempty"`
}

// Stats holds summary counts returned by GET /v1/decisions.
type Stats struct {
	Pending  int `json:"pending"`
	Answered int `json:"answered"`
	Snoozed  int `json:"snoozed"`
	Blocking int `json:"blocking"`
	Total    int `json:"total"`
}

// CreateDecisionRequest is the body for POST /v1/decisions.
type CreateDecisionRequest struct {
	Question  string           `json:"question"`
	Options   []Option         `json:"options,omitempty"`
	Kind      string           `json:"kind"`
	Priority  string           `json:"priority"`
	Context   Context          `json:"context,omitempty"`
	Agent     detect.AgentInfo `json:"agent"`
	WakePaseo bool             `json:"wakePaseo"`
}

// DecisionResponse wraps a single decision from the API.
type DecisionResponse struct {
	Decision Decision `json:"decision"`
}

// ListDecisionsQuery defines query parameters for GET /v1/decisions.
type ListDecisionsQuery struct {
	Status   string
	Priority string
	Host     string
	Repo     string
	Q        string
	Limit    int
}

// ListDecisionsResponse is the response from GET /v1/decisions.
type ListDecisionsResponse struct {
	Decisions []Decision    `json:"decisions"`
	Agents    []AgentRecord `json:"agents,omitempty"`
	Hosts     []HostSummary `json:"hosts,omitempty"`
	Stats     Stats         `json:"stats,omitempty"`
}

// AnswerRequest is the body for POST /v1/decisions/:id/answer.
type AnswerRequest struct {
	ChoiceKeys []string `json:"choiceKeys,omitempty"`
	Freeform   string   `json:"freeform,omitempty"`
	PinToTape  bool     `json:"pinToTape,omitempty"`
	PinTTL     string   `json:"pinTtl,omitempty"`
}

// SnoozeRequest is the body for POST /v1/decisions/:id/snooze.
type SnoozeRequest struct {
	Minutes int `json:"minutes"`
}

// HeartbeatRequest is the body for POST /v1/agents/heartbeat.
type HeartbeatRequest struct {
	AgentID       string `json:"agentId"`
	Title         string `json:"title,omitempty"`
	Host          string `json:"host,omitempty"`
	ServerID      string `json:"serverId,omitempty"`
	ParentAgentID string `json:"parentAgentId,omitempty"`
	Repo          string `json:"repo,omitempty"`
	Branch        string `json:"branch,omitempty"`
	Status        string `json:"status,omitempty"`
}

// HealthResponse is returned by GET /.well-known/health.
type HealthResponse struct {
	OK      bool   `json:"ok"`
	Status  string `json:"status,omitempty"`
	Version string `json:"version,omitempty"`
}

// WSEvent represents a message received over GET /v1/ws.
type WSEvent struct {
	Type     string    `json:"type"`
	Decision *Decision `json:"decision,omitempty"`
	Message  string    `json:"message,omitempty"`
}

// FormatAnswer returns a concise human-readable summary of a decision's answer.
func (d Decision) FormatAnswer() string {
	if d.Answer == nil {
		return ""
	}
	var parts []string
	if len(d.Answer.ChoiceKeys) > 0 {
		optMap := make(map[string]string, len(d.Options))
		for _, o := range d.Options {
			optMap[o.Key] = o.Label
		}
		var labels []string
		for _, k := range d.Answer.ChoiceKeys {
			if lbl, ok := optMap[k]; ok && lbl != "" {
				labels = append(labels, k+": "+lbl)
			} else {
				labels = append(labels, k)
			}
		}
		parts = append(parts, strings.Join(labels, ", "))
	}
	if f := strings.TrimSpace(d.Answer.Freeform); f != "" {
		parts = append(parts, f)
	}
	return strings.Join(parts, " | ")
}
