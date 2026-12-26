package mcp

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"github.com/butttons/nod/internal/api"
	"github.com/butttons/nod/internal/config"
	"github.com/butttons/nod/internal/detect"
)

const (
	protocolVersion = "2024-11-05"
	serverName      = "nod"
)

// Server implements a newline-delimited JSON-RPC 2.0 MCP server over stdio.
// All logs go strictly to Err so Out remains protocol-clean.
type Server struct {
	Client  *api.Client
	Cfg     config.Config
	Version string
	In      io.Reader
	Out     io.Writer
	Err     io.Writer

	mu sync.Mutex // guards writes to Out
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcNotification struct {
	JSONRPC string `json:"jsonrpc"`
	Method  string `json:"method"`
	Params  any    `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// Run starts the background WS listener (when Client.BaseURL is set) and processes
// JSON-RPC requests line-by-line until stdin EOF or ctx cancellation.
func (s *Server) Run(ctx context.Context) error {
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Background WS listener emits MCP notifications/message on decision.answered.
	if s.Client != nil && s.Client.BaseURL != "" {
		go func() {
			_ = s.Client.SubscribeWS(runCtx, func(ev api.WSEvent) {
				if ev.Type == "decision.answered" && ev.Decision != nil {
					s.NotifyAnswered(*ev.Decision)
				}
			}, func(msg string) {
				s.logf("mcp: %s", msg)
			})
		}()
	}

	scanner := bufio.NewScanner(s.In)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)

	for scanner.Scan() {
		if runCtx.Err() != nil {
			return runCtx.Err()
		}
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		s.handleLine(runCtx, []byte(line))
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("mcp read stdin: %w", err)
	}
	return nil
}

// NotifyAnswered emits an MCP notifications/message event for an answered decision.
func (s *Server) NotifyAnswered(d api.Decision) {
	payload := map[string]any{
		"type":     "decision.answered",
		"id":       d.ID,
		"question": d.Question,
		"status":   d.Status,
		"answer":   d.Answer,
		"summary":  d.FormatAnswer(),
	}
	_ = s.writeJSON(rpcNotification{
		JSONRPC: "2.0",
		Method:  "notifications/message",
		Params: map[string]any{
			"level":  "info",
			"logger": "nod",
			"data":   payload,
		},
	})
}

func (s *Server) handleLine(ctx context.Context, line []byte) {
	var req rpcRequest
	if err := json.Unmarshal(line, &req); err != nil {
		_ = s.writeJSON(rpcResponse{
			JSONRPC: "2.0",
			Error:   &rpcError{Code: -32700, Message: "parse error: " + err.Error()},
		})
		return
	}

	// Notifications have no ID and expect no response.
	isNotification := len(req.ID) == 0 || string(req.ID) == "null"

	switch req.Method {
	case "initialize":
		ver := s.Version
		if ver == "" {
			ver = "0.1.0"
		}
		_ = s.writeJSON(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": protocolVersion,
				"capabilities": map[string]any{
					"tools":   map[string]any{},
					"logging": map[string]any{},
				},
				"serverInfo": map[string]any{
					"name":    serverName,
					"version": ver,
				},
			},
		})
	case "notifications/initialized":
		// no response
	case "ping":
		if !isNotification {
			_ = s.writeJSON(rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Result:  map[string]any{},
			})
		}
	case "tools/list":
		_ = s.writeJSON(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"tools": toolDefinitions(),
			},
		})
	case "tools/call":
		res, rpcErr := s.callTool(ctx, req.Params)
		if rpcErr != nil {
			_ = s.writeJSON(rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   rpcErr,
			})
			return
		}
		_ = s.writeJSON(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  res,
		})
	default:
		if !isNotification {
			_ = s.writeJSON(rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32601, Message: "method not found: " + req.Method},
			})
		}
	}
}

func toolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"name":        "nod_ask",
			"description": "Create a human-in-the-loop decision card in nod. Set wait=true to block until answered.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"question"},
				"properties": map[string]any{
					"question": map[string]any{"type": "string", "description": "The decision question to ask the human."},
					"options": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "Optional choices (supports \"Label\" or \"Label::Description\").",
					},
					"recommended": map[string]any{"type": "integer", "description": "1-based index of the recommended option."},
					"kind":        map[string]any{"type": "string", "enum": []string{"choice", "multi", "approval", "freeform"}},
					"blocking":    map[string]any{"type": "boolean", "description": "If true, sets priority to \"blocking\"."},
					"summary":     map[string]any{"type": "string"},
					"diff":        map[string]any{"type": "string"},
					"links":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
					"wait":        map[string]any{"type": "boolean", "description": "Wait for the answer before returning."},
					"timeoutSec":  map[string]any{"type": "integer", "description": "Timeout in seconds when wait=true (default 300)."},
					"wakePaseo":   map[string]any{"type": "boolean", "description": "Trigger hooks.on_wake in nod bridge when answered (default true)."},
				},
			},
		},
		{
			"name":        "nod_list",
			"description": "List pending or recent nod decisions with optional filters.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"status":   map[string]any{"type": "string"},
					"priority": map[string]any{"type": "string"},
					"host":     map[string]any{"type": "string"},
					"repo":     map[string]any{"type": "string"},
					"q":        map[string]any{"type": "string"},
					"limit":    map[string]any{"type": "integer"},
				},
			},
		},
		{
			"name":        "nod_status",
			"description": "Get the current status and answer for a specific nod decision ID.",
			"inputSchema": map[string]any{
				"type":       "object",
				"required":   []string{"id"},
				"properties": map[string]any{"id": map[string]any{"type": "string"}},
			},
		},
		{
			"name":        "nod_log",
			"description": "List answered nod decisions.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"repo":  map[string]any{"type": "string"},
					"host":  map[string]any{"type": "string"},
					"limit": map[string]any{"type": "integer"},
				},
			},
		},
	}
}

func (s *Server) callTool(ctx context.Context, raw json.RawMessage) (any, *rpcError) {
	var params struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(raw, &params); err != nil {
		return nil, &rpcError{Code: -32602, Message: "invalid tool call params: " + err.Error()}
	}

	switch params.Name {
	case "nod_ask":
		var args struct {
			Question    string   `json:"question"`
			Options     []string `json:"options"`
			Recommended int      `json:"recommended"`
			Kind        string   `json:"kind"`
			Blocking    bool     `json:"blocking"`
			Summary     string   `json:"summary"`
			Diff        string   `json:"diff"`
			Links       []string `json:"links"`
			Wait        bool     `json:"wait"`
			TimeoutSec  int      `json:"timeoutSec"`
			WakePaseo   *bool    `json:"wakePaseo"`
		}
		if err := json.Unmarshal(params.Arguments, &args); err != nil {
			return toolError("invalid nod_ask arguments: " + err.Error()), nil
		}
		if strings.TrimSpace(args.Question) == "" {
			return toolError("question is required"), nil
		}
		opts := BuildOptions(args.Options, args.Recommended)
		kind := strings.TrimSpace(args.Kind)
		if kind == "" {
			if len(opts) > 0 {
				kind = "choice"
			} else {
				kind = "freeform"
			}
		}
		priority := "async"
		if args.Blocking {
			priority = "blocking"
		}
		wake := true
		if args.WakePaseo != nil {
			wake = *args.WakePaseo
		}
		var links []api.Link
		for _, u := range args.Links {
			u = strings.TrimSpace(u)
			if u != "" {
				links = append(links, api.Link{Label: u, URL: u})
			}
		}
		d, err := s.Client.CreateDecision(ctx, api.CreateDecisionRequest{
			Question: args.Question,
			Options:  opts,
			Kind:     kind,
			Priority: priority,
			Context: api.Context{
				Summary: args.Summary,
				Diff:    api.DiffField(args.Diff),
				Links:   links,
			},
			Agent:     detect.Detect(s.Cfg.Host),
			WakePaseo: wake,
		})
		if err != nil {
			return toolError("create decision failed: " + err.Error()), nil
		}
		if args.Wait {
			timeout := 300 * time.Second
			if args.TimeoutSec > 0 {
				timeout = time.Duration(args.TimeoutSec) * time.Second
			}
			waitCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			answered, err := s.Client.WaitForAnswer(waitCtx, d.ID, 2*time.Second)
			if err != nil {
				return toolJSON(map[string]any{
					"id":      d.ID,
					"status":  d.Status,
					"waited":  true,
					"timeout": true,
					"error":   err.Error(),
				}), nil
			}
			return toolJSON(map[string]any{
				"id":       answered.ID,
				"status":   answered.Status,
				"answer":   answered.Answer,
				"summary":  answered.FormatAnswer(),
				"decision": answered,
			}), nil
		}
		return toolJSON(map[string]any{
			"id":       d.ID,
			"status":   d.Status,
			"priority": d.Priority,
			"decision": d,
		}), nil

	case "nod_list":
		var args api.ListDecisionsQuery
		if len(params.Arguments) > 0 {
			if err := json.Unmarshal(params.Arguments, &args); err != nil {
				return toolError("invalid nod_list arguments: " + err.Error()), nil
			}
		}
		res, err := s.Client.ListDecisions(ctx, args)
		if err != nil {
			return toolError("list decisions failed: " + err.Error()), nil
		}
		return toolJSON(res), nil

	case "nod_status":
		var args struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(params.Arguments, &args); err != nil || strings.TrimSpace(args.ID) == "" {
			return toolError("id is required"), nil
		}
		d, err := s.Client.GetDecision(ctx, args.ID)
		if err != nil {
			return toolError("get decision failed: " + err.Error()), nil
		}
		return toolJSON(map[string]any{
			"id":       d.ID,
			"status":   d.Status,
			"question": d.Question,
			"answer":   d.Answer,
			"summary":  d.FormatAnswer(),
			"decision": d,
		}), nil

	case "nod_log":
		var args struct {
			Repo  string `json:"repo"`
			Host  string `json:"host"`
			Limit int    `json:"limit"`
		}
		if len(params.Arguments) > 0 {
			if err := json.Unmarshal(params.Arguments, &args); err != nil {
				return toolError("invalid nod_log arguments: " + err.Error()), nil
			}
		}
		res, err := s.Client.ListDecisions(ctx, api.ListDecisionsQuery{
			Status: "answered",
			Repo:   args.Repo,
			Host:   args.Host,
			Limit:  args.Limit,
		})
		if err != nil {
			return toolError("list answered decisions failed: " + err.Error()), nil
		}
		return toolJSON(res), nil

	default:
		return nil, &rpcError{Code: -32601, Message: "unknown tool: " + params.Name}
	}
}

// BuildOptions converts ["Label", "Label::Description"] into keyed options A, B, C...
func BuildOptions(items []string, recommended int) []api.Option {
	if len(items) == 0 {
		return nil
	}
	opts := make([]api.Option, 0, len(items))
	for i, raw := range items {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		label, desc, _ := strings.Cut(raw, "::")
		label = strings.TrimSpace(label)
		desc = strings.TrimSpace(desc)
		key := string(rune('A' + (len(opts) % 26)))
		if len(opts) >= 26 {
			key = fmt.Sprintf("O%d", i+1)
		}
		opts = append(opts, api.Option{
			Key:         key,
			Label:       label,
			Description: desc,
			Recommended: recommended > 0 && (len(opts)+1) == recommended,
		})
	}
	return opts
}

func toolJSON(v any) map[string]any {
	b, _ := json.MarshalIndent(v, "", "  ")
	return map[string]any{
		"content": []map[string]any{
			{"type": "text", "text": string(b)},
		},
	}
}

func toolError(msg string) map[string]any {
	return map[string]any{
		"isError": true,
		"content": []map[string]any{
			{"type": "text", "text": msg},
		},
	}
}

func (s *Server) writeJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err = fmt.Fprintf(s.Out, "%s\n", b)
	return err
}

func (s *Server) logf(format string, args ...any) {
	if s.Err == nil {
		return
	}
	fmt.Fprintf(s.Err, format+"\n", args...)
}
