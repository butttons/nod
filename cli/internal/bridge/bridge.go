package bridge

import (
	"context"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"time"

	"github.com/butttons/nod/internal/api"
	"github.com/butttons/nod/internal/config"
	"github.com/butttons/nod/internal/detect"
)

// ShellRunner executes a shell command string (mockable in tests).
type ShellRunner func(ctx context.Context, cmdStr string) error

// ExecShellRunner executes cmdStr via `sh -c <cmdStr>`.
func ExecShellRunner(ctx context.Context, cmdStr string) error {
	cmd := exec.CommandContext(ctx, "sh", "-c", cmdStr)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("hook failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// Bridge subscribes to /v1/ws and runs optional configured hooks on answered decisions.
type Bridge struct {
	Client            *api.Client
	Cfg               config.Config
	DryRun            bool
	HeartbeatInterval time.Duration
	Log               io.Writer
	RunShell          ShellRunner
}

// Run starts the optional heartbeat loop and subscribes to /v1/ws until ctx is cancelled.
func (b *Bridge) Run(ctx context.Context) error {
	if b.HeartbeatInterval > 0 {
		go b.heartbeatLoop(ctx)
	}
	b.logf("bridge: listening on %s (dry-run=%v, on_pin=%v, on_wake=%v)",
		b.Client.BaseURL, b.DryRun, b.Cfg.Hooks.OnPin != "", b.Cfg.Hooks.OnWake != "")
	return b.Client.SubscribeWS(ctx, func(ev api.WSEvent) {
		b.HandleEvent(ctx, ev)
	}, func(msg string) {
		b.logf("bridge: %s", msg)
	})
}

func (b *Bridge) heartbeatLoop(ctx context.Context) {
	info := detect.Detect(b.Cfg.Host)
	agentID := info.AgentID
	if agentID == "" {
		agentID = "bridge-" + info.Host
	}
	send := func() {
		hbCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		err := b.Client.Heartbeat(hbCtx, api.HeartbeatRequest{
			AgentID:       agentID,
			Title:         "nod-bridge",
			Host:          info.Host,
			ServerID:      info.ServerID,
			ParentAgentID: info.ParentAgentID,
			Repo:          info.Repo,
			Branch:        info.Branch,
			Status:        "online",
		})
		if err != nil {
			b.logf("bridge: heartbeat error: %v", err)
		}
	}
	send()
	t := time.NewTicker(b.HeartbeatInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			send()
		}
	}
}

// HandleEvent processes a single WebSocket event safely (never panics or crashes the daemon).
func (b *Bridge) HandleEvent(ctx context.Context, ev api.WSEvent) {
	if ev.Type != "decision.answered" || ev.Decision == nil {
		return
	}
	d := *ev.Decision
	if d.Answer == nil {
		return
	}

	// 1. Run hooks.on_pin when answer requests pinning.
	if d.Answer.Pin || d.Answer.PinToTape {
		tpl := strings.TrimSpace(b.Cfg.Hooks.OnPin)
		if tpl == "" {
			b.logf("bridge: on_pin requested for %s but hooks.on_pin is not configured; skipping", d.ID)
		} else {
			cmdStr := RenderHook(tpl, map[string]string{
				"summary":     FormatSummary(d),
				"ttl":         strings.TrimSpace(d.Answer.PinTTL),
				"decision_id": d.ID,
				"choice":      strings.Join(d.Answer.ChoiceKeys, ","),
				"question":    strings.Join(strings.Fields(d.Question), " "),
				"freeform":    strings.TrimSpace(d.Answer.Freeform),
			})
			b.execHook(ctx, "on_pin", cmdStr)
		}
	}

	// 2. Run hooks.on_wake when decision requests waking the originating agent.
	if d.ShouldWake() {
		tpl := strings.TrimSpace(b.Cfg.Hooks.OnWake)
		if tpl == "" {
			b.logf("bridge: on_wake requested for %s but hooks.on_wake is not configured; skipping", d.ID)
		} else {
			cmdStr := RenderHook(tpl, map[string]string{
				"server_id":   strings.TrimSpace(d.Agent.ServerID),
				"agent_id":    strings.TrimSpace(d.Agent.AgentID),
				"decision_id": d.ID,
				"answer":      FormatAnswerSummary(d),
				"host":        strings.TrimSpace(d.Agent.Host),
			})
			b.execHook(ctx, "on_wake", cmdStr)
		}
	}
}

func (b *Bridge) execHook(ctx context.Context, label, cmdStr string) {
	if b.DryRun {
		b.logf("bridge: [dry-run] %s: %s", label, cmdStr)
		return
	}
	runner := b.RunShell
	if runner == nil {
		runner = ExecShellRunner
	}
	actCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := runner(actCtx, cmdStr); err != nil {
		b.logf("bridge: %s error: %v", label, err)
		return
	}
	b.logf("bridge: %s ok", label)
}

// RenderHook replaces {{key}} placeholders in tpl with POSIX single-quoted shell-escaped values.
func RenderHook(tpl string, vars map[string]string) string {
	args := make([]string, 0, len(vars)*2)
	for k, v := range vars {
		args = append(args, "{{"+k+"}}", ShellQuote(v))
	}
	return strings.NewReplacer(args...).Replace(tpl)
}

// ShellQuote safely wraps s in POSIX single quotes, escaping embedded single quotes.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// FormatSummary creates a concise single-line summary (`Q: ... -> A: ...`) for hooks.
func FormatSummary(d api.Decision) string {
	q := strings.Join(strings.Fields(d.Question), " ")
	a := strings.Join(strings.Fields(d.FormatAnswer()), " ")
	if a == "" {
		a = "(no answer)"
	}
	return fmt.Sprintf("Q: %s -> A: %s", q, a)
}

// FormatAnswerSummary creates the concise answer string passed to hooks.on_wake.
func FormatAnswerSummary(d api.Decision) string {
	ans := strings.Join(strings.Fields(d.FormatAnswer()), " ")
	if ans == "" {
		ans = "(empty)"
	}
	return fmt.Sprintf("[nod decision %s answered] Q: %s | A: %s", d.ID, strings.Join(strings.Fields(d.Question), " "), ans)
}

func (b *Bridge) logf(format string, args ...any) {
	if b.Log == nil {
		return
	}
	fmt.Fprintf(b.Log, format+"\n", args...)
}
