package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/butttons/nod/internal/config"
	"github.com/butttons/nod/internal/detect"
)

func TestClientAuthHeadersAndCRUD(t *testing.T) {
	var seenAuth, seenCFID, seenCFSecret string
	var seenQuery string
	var createdReq CreateDecisionRequest

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		seenCFID = r.Header.Get("CF-Access-Client-Id")
		seenCFSecret = r.Header.Get("CF-Access-Client-Secret")

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/.well-known/health":
			_ = json.NewEncoder(w).Encode(HealthResponse{OK: true, Version: "1.0.0"})
		case r.Method == http.MethodPost && r.URL.Path == "/v1/decisions":
			if err := json.NewDecoder(r.Body).Decode(&createdReq); err != nil {
				http.Error(w, err.Error(), 400)
				return
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(DecisionResponse{
				Decision: Decision{
					ID:        "dec-1",
					Question:  createdReq.Question,
					Options:   createdReq.Options,
					Kind:      createdReq.Kind,
					Priority:  createdReq.Priority,
					Status:    "pending",
					WakePaseo: createdReq.WakePaseo,
					Agent:     createdReq.Agent,
				},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/v1/decisions":
			seenQuery = r.URL.RawQuery
			_ = json.NewEncoder(w).Encode(ListDecisionsResponse{
				Decisions: []Decision{{ID: "dec-1", Question: "Ship?", Status: "pending", Priority: "blocking"}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/v1/decisions/dec-1/answer":
			var ar AnswerRequest
			_ = json.NewDecoder(r.Body).Decode(&ar)
			_ = json.NewEncoder(w).Encode(DecisionResponse{
				Decision: Decision{
					ID:     "dec-1",
					Status: "answered",
					Answer: &Answer{ChoiceKeys: ar.ChoiceKeys, Freeform: ar.Freeform, PinToTape: ar.PinToTape, PinTTL: ar.PinTTL},
				},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/v1/decisions/dec-1/snooze":
			_ = json.NewEncoder(w).Encode(DecisionResponse{
				Decision: Decision{ID: "dec-1", Status: "snoozed", SnoozedUntil: "2026-12-26T15:00:00Z"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := NewClient(config.Config{
		URL:                  srv.URL,
		APIToken:             "secret-tok",
		CFAccessClientID:     "id-1",
		CFAccessClientSecret: "sec-1",
	})

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	h, err := c.Health(ctx)
	if err != nil || !h.OK {
		t.Fatalf("Health failed: %v, %+v", err, h)
	}
	if seenAuth != "Bearer secret-tok" || seenCFID != "id-1" || seenCFSecret != "sec-1" {
		t.Fatalf("unexpected headers: auth=%q id=%q sec=%q", seenAuth, seenCFID, seenCFSecret)
	}

	d, err := c.CreateDecision(ctx, CreateDecisionRequest{
		Question:  "Deploy now?",
		Options:   []Option{{Key: "A", Label: "Yes", Recommended: true}, {Key: "B", Label: "No"}},
		Kind:      "choice",
		Priority:  "blocking",
		Agent:     detect.AgentInfo{Host: "laptop", Repo: "acme/app", Branch: "main"},
		WakePaseo: true,
	})
	if err != nil || d.ID != "dec-1" {
		t.Fatalf("CreateDecision failed: %v, %+v", err, d)
	}

	res, err := c.ListDecisions(ctx, ListDecisionsQuery{Status: "pending", Limit: 5})
	if err != nil || len(res.Decisions) != 1 {
		t.Fatalf("ListDecisions failed: %v, %+v", err, res)
	}
	if !strings.Contains(seenQuery, "status=pending") || !strings.Contains(seenQuery, "limit=5") {
		t.Fatalf("unexpected query: %q", seenQuery)
	}

	ans, err := c.AnswerDecision(ctx, "dec-1", AnswerRequest{ChoiceKeys: []string{"A"}, PinToTape: true, PinTTL: "7d"})
	if err != nil || ans.Status != "answered" || ans.Answer == nil || !ans.Answer.PinToTape {
		t.Fatalf("AnswerDecision failed: %v, %+v", err, ans)
	}

	snz, err := c.SnoozeDecision(ctx, "dec-1", 15)
	if err != nil || snz.Status != "snoozed" {
		t.Fatalf("SnoozeDecision failed: %v, %+v", err, snz)
	}
}
