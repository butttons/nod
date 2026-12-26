package bridge

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/butttons/nod/internal/api"
	"github.com/butttons/nod/internal/config"
	"github.com/butttons/nod/internal/detect"
)

func TestShellQuoteAndRenderHook(t *testing.T) {
	got := RenderHook(
		"pin-cmd --id {{decision_id}} --ttl {{ttl}} --msg {{summary}} --free {{freeform}}",
		map[string]string{
			"decision_id": "dec-1",
			"ttl":         "7d",
			"summary":     "Q: Ship it's $(rm -rf /)? -> A: A: Yes",
			"freeform":    "don't break; echo pwned",
		},
	)
	want := "pin-cmd --id 'dec-1' --ttl '7d' --msg 'Q: Ship it'\\''s $(rm -rf /)? -> A: A: Yes' --free 'don'\\''t break; echo pwned'"
	if got != want {
		t.Fatalf("RenderHook mismatch:\n got: %s\nwant: %s", got, want)
	}
}

func TestHandleEventOnPinAndOnWakeHooks(t *testing.T) {
	var cmds []string
	var logBuf bytes.Buffer
	b := &Bridge{
		Cfg: config.Config{
			Hooks: config.Hooks{
				OnPin:  "custom-pin --id {{decision_id}} --ttl {{ttl}} --choice {{choice}} --q {{question}} --f {{freeform}} --s {{summary}}",
				OnWake: "custom-wake --srv {{server_id}} --agent {{agent_id}} --id {{decision_id}} --host {{host}} --ans {{answer}}",
			},
		},
		Log: &logBuf,
		RunShell: func(_ context.Context, cmdStr string) error {
			cmds = append(cmds, cmdStr)
			return nil
		},
	}

	ev := api.WSEvent{
		Type: "decision.answered",
		Decision: &api.Decision{
			ID:        "dec-99",
			Question:  "Use D1 or KV?",
			Options:   []api.Option{{Key: "A", Label: "D1"}, {Key: "B", Label: "KV"}},
			Status:    "answered",
			WakePaseo: true,
			Agent:     detect.AgentInfo{AgentID: "agent-xyz", ServerID: "srv-abc", Host: "host-1"},
			Answer: &api.Answer{
				ChoiceKeys: []string{"A"},
				Freeform:   "it's faster",
				PinToTape:  true,
				PinTTL:     "7d",
			},
		},
	}

	b.HandleEvent(context.Background(), ev)
	if len(cmds) != 2 {
		t.Fatalf("expected 2 hook invocations, got %d: %+v", len(cmds), cmds)
	}
	if !strings.Contains(cmds[0], "custom-pin --id 'dec-99' --ttl '7d' --choice 'A'") {
		t.Fatalf("unexpected on_pin command: %s", cmds[0])
	}
	if !strings.Contains(cmds[0], `'it'\''s faster'`) {
		t.Fatalf("expected shell-escaped freeform in on_pin: %s", cmds[0])
	}
	if !strings.Contains(cmds[1], "custom-wake --srv 'srv-abc' --agent 'agent-xyz' --id 'dec-99' --host 'host-1'") {
		t.Fatalf("unexpected on_wake command: %s", cmds[1])
	}
}

func TestHandleEventUnsetHooksAndDryRun(t *testing.T) {
	var calls int
	var logBuf bytes.Buffer
	b := &Bridge{
		Cfg:    config.Config{},
		DryRun: true,
		Log:    &logBuf,
		RunShell: func(_ context.Context, _ string) error {
			calls++
			return nil
		},
	}

	ev := api.WSEvent{
		Type: "decision.answered",
		Decision: &api.Decision{
			ID:        "dec-100",
			Question:  "Keep strict lint?",
			WakePaseo: true,
			Answer: &api.Answer{
				Freeform:  "Yes",
				PinToTape: true,
				PinTTL:    "forever",
			},
		},
	}
	b.HandleEvent(context.Background(), ev)
	if calls != 0 {
		t.Fatalf("expected 0 executions, got %d", calls)
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "hooks.on_pin is not configured; skipping") ||
		!strings.Contains(logs, "hooks.on_wake is not configured; skipping") {
		t.Fatalf("expected graceful skip logs, got %q", logs)
	}
}

func TestHandleEventHookFailureDoesNotCrash(t *testing.T) {
	var logBuf bytes.Buffer
	b := &Bridge{
		Cfg: config.Config{
			Hooks: config.Hooks{OnWake: "failing-cmd {{agent_id}}"},
		},
		Log: &logBuf,
		RunShell: func(_ context.Context, _ string) error {
			return errors.New("exit status 127")
		},
	}
	ev := api.WSEvent{
		Type: "decision.answered",
		Decision: &api.Decision{
			ID:        "dec-101",
			Question:  "Continue?",
			WakePaseo: true,
			Agent:     detect.AgentInfo{AgentID: "agent-1"},
			Answer:    &api.Answer{Freeform: "yes"},
		},
	}
	b.HandleEvent(context.Background(), ev)
	if !strings.Contains(logBuf.String(), "on_wake error: exit status 127") {
		t.Fatalf("expected logged hook error, got %q", logBuf.String())
	}
}
