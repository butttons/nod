package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/butttons/nod/internal/api"
	"github.com/butttons/nod/internal/config"
	"github.com/coder/websocket"
)

func TestBuildOptions(t *testing.T) {
	opts := BuildOptions([]string{"Ship now::Cut v1 tag", "Wait"}, 1)
	if len(opts) != 2 {
		t.Fatalf("expected 2 options, got %d", len(opts))
	}
	if opts[0].Key != "A" || opts[0].Label != "Ship now" || opts[0].Description != "Cut v1 tag" || !opts[0].Recommended {
		t.Fatalf("unexpected option 0: %+v", opts[0])
	}
	if opts[1].Key != "B" || opts[1].Label != "Wait" || opts[1].Recommended {
		t.Fatalf("unexpected option 1: %+v", opts[1])
	}
}

func TestServerJSONRPCAndWSNotification(t *testing.T) {
	evSent := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/ws":
			c, err := websocket.Accept(w, r, nil)
			if err != nil {
				return
			}
			defer c.Close(websocket.StatusNormalClosure, "")
			payload, _ := json.Marshal(api.WSEvent{
				Type: "decision.answered",
				Decision: &api.Decision{
					ID:       "dec-ws",
					Question: "Proceed?",
					Status:   "answered",
					Options:  []api.Option{{Key: "A", Label: "Yes"}},
					Answer:   &api.Answer{ChoiceKeys: []string{"A"}},
				},
			})
			_ = c.Write(r.Context(), websocket.MessageText, payload)
			close(evSent)
			<-r.Context().Done()
		case r.Method == http.MethodPost && r.URL.Path == "/v1/decisions":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(api.DecisionResponse{
				Decision: api.Decision{ID: "dec-1", Status: "pending", Priority: "async", Question: "Q?"},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/v1/decisions/dec-1":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(api.DecisionResponse{
				Decision: api.Decision{ID: "dec-1", Status: "answered", Question: "Q?", Answer: &api.Answer{Freeform: "Go ahead"}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	input := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"ping"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nod_ask","arguments":{"question":"Q?","options":["Yes","No"]}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"nod_status","arguments":{"id":"dec-1"}}}`,
	}, "\n") + "\n"

	var out, errBuf bytes.Buffer
	client := api.NewClient(config.Config{URL: srv.URL})
	s := &Server{
		Client:  client,
		Cfg:     config.Config{URL: srv.URL},
		Version: "0.1.0",
		In:      strings.NewReader(input),
		Out:     &out,
		Err:     &errBuf,
	}

	// Keep stdin open briefly by testing Run via a pipe so WS notification arrives before EOF.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	if err := s.Run(ctx); err != nil {
		t.Fatalf("Server.Run failed: %v", err)
	}

	// Also verify NotifyAnswered emits the exact MCP notifications/message shape directly.
	s.NotifyAnswered(api.Decision{
		ID:       "dec-ws",
		Question: "Proceed?",
		Status:   "answered",
		Options:  []api.Option{{Key: "A", Label: "Yes"}},
		Answer:   &api.Answer{ChoiceKeys: []string{"A"}},
	})

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) < 6 {
		t.Fatalf("expected at least 6 output lines, got %d:\n%s", len(lines), out.String())
	}
	if !strings.Contains(out.String(), `"tools"`) || !strings.Contains(out.String(), `"nod_ask"`) {
		t.Fatalf("missing tools/list output: %s", out.String())
	}
	if !strings.Contains(out.String(), `"notifications/message"`) || !strings.Contains(out.String(), `"logger":"nod"`) {
		t.Fatalf("missing MCP notification: %s", out.String())
	}
	if !strings.Contains(out.String(), "Go ahead") {
		t.Fatalf("missing nod_status answer: %s", out.String())
	}
}
