package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/butttons/nod/internal/api"
	"github.com/butttons/nod/internal/bridge"
	"github.com/butttons/nod/internal/config"
	"github.com/butttons/nod/internal/detect"
	"github.com/butttons/nod/internal/guide"
	"github.com/butttons/nod/internal/mcp"
	"github.com/butttons/nod/internal/output"
)

var (
	version = "0.1.0"
	commit  = "dev"
)

type stringSliceFlag []string

func (s *stringSliceFlag) String() string { return strings.Join(*s, ",") }
func (s *stringSliceFlag) Set(v string) error {
	*s = append(*s, v)
	return nil
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	// Extract global --config flag before subcommand if present.
	var configPath string
	var rest []string
	for i := 0; i < len(args); i++ {
		if args[i] == "--config" && i+1 < len(args) {
			configPath = args[i+1]
			i++
			continue
		}
		if strings.HasPrefix(args[i], "--config=") {
			configPath = strings.TrimPrefix(args[i], "--config=")
			continue
		}
		rest = append(rest, args[i])
	}

	if len(rest) == 0 {
		printUsage(stdout)
		return 0
	}

	cmd := rest[0]
	cmdArgs := rest[1:]

	switch cmd {
	case "help", "-h", "--help":
		printUsage(stdout)
		return 0
	case "version", "-v", "--version":
		return cmdVersion(cmdArgs, stdout)
	case "guide":
		return cmdGuide(cmdArgs, stdout, stderr)
	case "config":
		return cmdConfig(configPath, cmdArgs, stdout, stderr)
	case "doctor":
		return cmdDoctor(configPath, cmdArgs, stdout, stderr)
	case "ask":
		return cmdAsk(configPath, cmdArgs, stdin, stdout, stderr)
	case "list", "ls":
		return cmdList(configPath, cmdArgs, stdout, stderr)
	case "get":
		return cmdGet(configPath, cmdArgs, stdout, stderr)
	case "answer":
		return cmdAnswer(configPath, cmdArgs, stdout, stderr)
	case "snooze":
		return cmdSnooze(configPath, cmdArgs, stdout, stderr)
	case "mcp":
		return cmdMCP(configPath, cmdArgs, stdin, stdout, stderr)
	case "bridge":
		return cmdBridge(configPath, cmdArgs, stdout, stderr)
	default:
		output.Errorf(stderr, fmt.Sprintf("unknown command %q", cmd), "nod guide")
		return 2
	}
}

func printUsage(w io.Writer) {
	fmt.Fprint(w, `nod — Human-in-the-loop decision queue for AI agents

Usage:
  nod [--config <path>] <command> [flags]

Commands:
  ask <question>    Create a decision card (optional --wait)
  list              List decisions (compact TSV when piped, --json for full JSON)
  get <id>          Show full decision details, diff, and answer
  answer <id>       Answer a decision (choice, freeform, optional --pin to tape)
  snooze <id>       Snooze a decision for N minutes
  doctor            Fast <1s preflight check (config, env, binaries, health)
  guide [topic]     Offline embedded cheat sheets (overview, ask, mcp, bridge, config, auth)
  config <subcmd>   init | path | schema
  mcp               Run stdio JSON-RPC 2.0 MCP server
  bridge            Run local host bridge daemon (configurable on_pin / on_wake hooks)
  version           Print version, commit, and Go version

Run "nod guide" for offline documentation.
`)
}

func loadClient(configPath string, stderr io.Writer) (config.Config, *api.Client, bool) {
	cfg, err := config.Load(configPath)
	if err != nil {
		output.Errorf(stderr, err.Error(), "nod config init --force")
		return cfg, nil, false
	}
	if cfg.URL == "" {
		output.Errorf(stderr, "nod URL is not configured", "nod config init  # or: export NOD_URL=https://nod.example.com")
		return cfg, nil, false
	}
	return cfg, api.NewClient(cfg), true
}

func cmdVersion(args []string, stdout io.Writer) int {
	fs := flag.NewFlagSet("version", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	wantJSON := fs.Bool("json", false, "JSON output")
	_ = fs.Parse(args)

	info := map[string]string{
		"version": version,
		"commit":  commit,
		"go":      runtime.Version(),
		"os":      runtime.GOOS + "/" + runtime.GOARCH,
	}
	if *wantJSON {
		_ = output.WriteJSON(stdout, info)
		return 0
	}
	if output.IsTTY(stdout) {
		fmt.Fprintf(stdout, "nod %s (commit %s, %s, %s/%s)\n", version, commit, runtime.Version(), runtime.GOOS, runtime.GOARCH)
	} else {
		fmt.Fprintf(stdout, "%s\t%s\t%s\n", version, commit, runtime.Version())
	}
	return 0
}

func cmdGuide(args []string, stdout, stderr io.Writer) int {
	topic := "overview"
	if len(args) > 0 {
		topic = args[0]
	}
	text, err := guide.Get(topic)
	if err != nil {
		output.Errorf(stderr, err.Error(), "nod guide overview")
		return 2
	}
	fmt.Fprint(stdout, text)
	return 0
}

func cmdConfig(configPath string, args []string, stdout, stderr io.Writer) int {
	sub := "path"
	if len(args) > 0 {
		sub = args[0]
	}
	switch sub {
	case "path":
		p := configPath
		if p == "" {
			p = config.DefaultPath()
		}
		fmt.Fprintln(stdout, p)
		return 0
	case "schema":
		fmt.Fprint(stdout, string(config.SchemaJSON))
		if !strings.HasSuffix(string(config.SchemaJSON), "\n") {
			fmt.Fprintln(stdout)
		}
		return 0
	case "init":
		fs := flag.NewFlagSet("config init", flag.ContinueOnError)
		fs.SetOutput(stderr)
		force := fs.Bool("force", false, "overwrite existing config")
		if err := fs.Parse(args[1:]); err != nil {
			return 2
		}
		p := configPath
		if p == "" {
			p = config.DefaultPath()
		}
		if err := config.InitFile(p, *force); err != nil {
			output.Errorf(stderr, err.Error(), fmt.Sprintf("nod config init --force  # to overwrite %s", p))
			return 1
		}
		fmt.Fprintf(stdout, "wrote %s\n", p)
		output.Footer(stdout, output.ResolveMode(stdout, false), "nod doctor")
		return 0
	default:
		output.Errorf(stderr, fmt.Sprintf("unknown config subcommand %q (expected: init, path, schema)", sub), "nod guide config")
		return 2
	}
}

type doctorCheck struct {
	Name   string `json:"name"`
	Status string `json:"status"` // pass | warn | fail
	Detail string `json:"detail"`
	Fix    string `json:"fix,omitempty"`
}

func cmdDoctor(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("doctor", flag.ContinueOnError)
	fs.SetOutput(stderr)
	wantJSON := fs.Bool("json", false, "JSON output")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	var checks []doctorCheck
	failed := false

	// 1. Config parsing
	cfg, err := config.Load(configPath)
	if err != nil {
		failed = true
		checks = append(checks, doctorCheck{
			Name:   "config",
			Status: "fail",
			Detail: err.Error(),
			Fix:    "nod config init --force",
		})
	} else if !cfg.FileExists {
		checks = append(checks, doctorCheck{
			Name:   "config",
			Status: "warn",
			Detail: fmt.Sprintf("not found at %s (using defaults/env)", cfg.Path),
			Fix:    "nod config init",
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "config",
			Status: "pass",
			Detail: cfg.Path,
		})
	}

	// 2. URL & auth headers
	if cfg.URL == "" {
		failed = true
		checks = append(checks, doctorCheck{
			Name:   "url",
			Status: "fail",
			Detail: "missing",
			Fix:    "export NOD_URL=https://nod.example.com",
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "url",
			Status: "pass",
			Detail: cfg.URL,
		})
	}

	if cfg.APIToken != "" {
		checks = append(checks, doctorCheck{
			Name:   "auth.bearer",
			Status: "pass",
			Detail: "configured",
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "auth.bearer",
			Status: "warn",
			Detail: "not set (Authorization header omitted)",
			Fix:    "export NOD_API_TOKEN=<token>",
		})
	}

	hasCFID := cfg.CFAccessClientID != ""
	hasCFSecret := cfg.CFAccessClientSecret != ""
	switch {
	case hasCFID && hasCFSecret:
		checks = append(checks, doctorCheck{
			Name:   "auth.cf_access",
			Status: "pass",
			Detail: "client id + secret configured",
		})
	case hasCFID != hasCFSecret:
		checks = append(checks, doctorCheck{
			Name:   "auth.cf_access",
			Status: "warn",
			Detail: "only one of CF Access client id/secret is set",
			Fix:    "export NOD_CF_ACCESS_CLIENT_ID=... NOD_CF_ACCESS_CLIENT_SECRET=...",
		})
	}

	// 3. Binary presence (git only; hooks are optional)
	if path, err := exec.LookPath("git"); err == nil {
		checks = append(checks, doctorCheck{
			Name:   "bin.git",
			Status: "pass",
			Detail: path,
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "bin.git",
			Status: "warn",
			Detail: `"git" not found in PATH (repo/branch auto-detection disabled)`,
			Fix:    "install git to enable repo/branch auto-detection",
		})
	}

	// 4. Optional bridge hooks status
	if cfg.Hooks.OnPin != "" {
		checks = append(checks, doctorCheck{
			Name:   "hook.on_pin",
			Status: "pass",
			Detail: "configured",
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "hook.on_pin",
			Status: "pass",
			Detail: "not configured (optional)",
		})
	}
	if cfg.Hooks.OnWake != "" {
		checks = append(checks, doctorCheck{
			Name:   "hook.on_wake",
			Status: "pass",
			Detail: "configured",
		})
	} else {
		checks = append(checks, doctorCheck{
			Name:   "hook.on_wake",
			Status: "pass",
			Detail: "not configured (optional)",
		})
	}

	// 5. Health check with tight <750ms timeout
	if cfg.URL != "" {
		c := api.NewClient(cfg)
		ctx, cancel := context.WithTimeout(context.Background(), 750*time.Millisecond)
		start := time.Now()
		h, err := c.Health(ctx)
		elapsed := time.Since(start).Round(time.Millisecond)
		cancel()
		if err != nil {
			failed = true
			checks = append(checks, doctorCheck{
				Name:   "health",
				Status: "fail",
				Detail: fmt.Sprintf("GET /.well-known/health failed (%s): %v", elapsed, err),
				Fix:    fmt.Sprintf("verify %s is reachable and auth headers are valid", cfg.URL),
			})
		} else {
			detail := fmt.Sprintf("ok (%s)", elapsed)
			if h.Version != "" {
				detail = fmt.Sprintf("ok v%s (%s)", h.Version, elapsed)
			}
			checks = append(checks, doctorCheck{
				Name:   "health",
				Status: "pass",
				Detail: detail,
			})
		}
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, map[string]any{
			"ok":     !failed,
			"checks": checks,
		})
	} else if mode == output.ModePiped {
		for _, ch := range checks {
			line := fmt.Sprintf("%s\t%s\t%s", ch.Status, ch.Name, output.SingleLine(ch.Detail, 120))
			if ch.Fix != "" {
				line += "\tfix:" + ch.Fix
			}
			fmt.Fprintln(stdout, line)
		}
	} else {
		for _, ch := range checks {
			badge := "[PASS]"
			if ch.Status == "warn" {
				badge = "[WARN]"
			} else if ch.Status == "fail" {
				badge = "[FAIL]"
			}
			fmt.Fprintf(stdout, "%-6s %-16s %s\n", badge, ch.Name, ch.Detail)
			if ch.Fix != "" {
				fmt.Fprintf(stdout, "       next: %s\n", ch.Fix)
			}
		}
	}

	if failed {
		return 1
	}
	return 0
}

func cmdAsk(configPath string, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("ask", flag.ContinueOnError)
	fs.SetOutput(stderr)
	optionsStr := fs.String("options", "", "comma-separated options (supports Label or Label::Description)")
	recommended := fs.Int("recommended", 0, "1-based index of recommended option")
	blocking := fs.Bool("blocking", false, "mark priority as blocking")
	kind := fs.String("kind", "", "decision kind: choice|multi|approval|freeform")
	wait := fs.Bool("wait", false, "wait until answered (WS + polling fallback)")
	timeout := fs.Duration("timeout", 10*time.Minute, "timeout for --wait")
	diffPath := fs.String("diff", "", "path to diff file, or - for stdin")
	summary := fs.String("summary", "", "short context summary")
	noWake := fs.Bool("no-wake", false, "disable on_wake hook on answer")
	wantJSON := fs.Bool("json", false, "JSON output")
	var links stringSliceFlag
	fs.Var(&links, "link", "reference URL (repeatable)")

	// Allow question before or after flags by manually separating positional args if needed.
	question, flagArgs := splitPositionalFirst(args)
	if err := fs.Parse(flagArgs); err != nil {
		return 2
	}
	if question == "" && fs.NArg() > 0 {
		question = strings.Join(fs.Args(), " ")
	}
	question = strings.TrimSpace(question)
	if question == "" {
		output.Errorf(stderr, "question is required", `nod ask "Ship v1 now?" --options "Ship,Wait" --recommended 1`)
		return 2
	}

	cfg, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}

	var opts []api.Option
	if strings.TrimSpace(*optionsStr) != "" {
		parts := strings.Split(*optionsStr, ",")
		opts = mcp.BuildOptions(parts, *recommended)
	}

	resolvedKind := strings.TrimSpace(*kind)
	if resolvedKind == "" {
		if len(opts) > 0 {
			resolvedKind = "choice"
		} else {
			resolvedKind = "freeform"
		}
	}

	priority := "async"
	if *blocking {
		priority = "blocking"
	}

	var diffText string
	if *diffPath == "-" {
		b, err := io.ReadAll(io.LimitReader(stdin, 2<<20))
		if err != nil {
			output.Errorf(stderr, "read diff from stdin: "+err.Error(), "nod ask ...")
			return 1
		}
		diffText = string(b)
	} else if *diffPath != "" {
		b, err := os.ReadFile(*diffPath)
		if err != nil {
			output.Errorf(stderr, "read diff file: "+err.Error(), "check --diff path and retry")
			return 1
		}
		diffText = string(b)
	}

	var linkObjs []api.Link
	for _, u := range links {
		u = strings.TrimSpace(u)
		if u != "" {
			linkObjs = append(linkObjs, api.Link{Label: u, URL: u})
		}
	}

	agent := detect.Detect(cfg.Host)
	req := api.CreateDecisionRequest{
		Question: question,
		Options:  opts,
		Kind:     resolvedKind,
		Priority: priority,
		Context: api.Context{
			Summary: *summary,
			Diff:    api.DiffField(diffText),
			Links:   linkObjs,
		},
		Agent:     agent,
		WakePaseo: !*noWake,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	d, err := client.CreateDecision(ctx, req)
	cancel()
	if err != nil {
		output.Errorf(stderr, err.Error(), "nod doctor")
		return 1
	}

	if *wait {
		waitCtx, waitCancel := context.WithTimeout(context.Background(), *timeout)
		defer waitCancel()
		answered, err := client.WaitForAnswer(waitCtx, d.ID, 2*time.Second)
		if err != nil {
			output.Errorf(stderr, fmt.Sprintf("timed out waiting for %s: %v", d.ID, err), fmt.Sprintf("nod get %s", d.ID))
			return 1
		}
		d = answered
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, d)
		return 0
	}
	if mode == output.ModePiped {
		if d.Answer != nil {
			fmt.Fprintf(stdout, "%s\t%s\t%s\n", d.ID, d.Status, output.SingleLine(d.FormatAnswer(), 200))
		} else {
			fmt.Fprintf(stdout, "%s\t%s\t%s\n", d.ID, d.Status, d.Priority)
		}
		return 0
	}

	fmt.Fprintf(stdout, "decision %s (%s, %s)\n", d.ID, d.Status, d.Priority)
	fmt.Fprintf(stdout, "  Q: %s\n", d.Question)
	if d.Answer != nil {
		fmt.Fprintf(stdout, "  A: %s\n", d.FormatAnswer())
	} else {
		output.Footer(stdout, mode, fmt.Sprintf("nod get %s", d.ID), fmt.Sprintf("nod answer %s --choice A", d.ID))
	}
	return 0
}

func cmdList(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("list", flag.ContinueOnError)
	fs.SetOutput(stderr)
	status := fs.String("status", "", "filter by status")
	priority := fs.String("priority", "", "filter by priority")
	host := fs.String("host", "", "filter by host")
	repo := fs.String("repo", "", "filter by repo")
	q := fs.String("q", "", "search query")
	limit := fs.Int("limit", 0, "max results")
	wantJSON := fs.Bool("json", false, "JSON output")
	full := fs.Bool("full", false, "disable output truncation")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	_, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	res, err := client.ListDecisions(ctx, api.ListDecisionsQuery{
		Status:   *status,
		Priority: *priority,
		Host:     *host,
		Repo:     *repo,
		Q:        *q,
		Limit:    *limit,
	})
	cancel()
	if err != nil {
		output.Errorf(stderr, err.Error(), "nod doctor")
		return 1
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, res)
		return 0
	}

	if len(res.Decisions) == 0 {
		if mode == output.ModeTTY {
			fmt.Fprintln(stdout, "no decisions found")
			output.Footer(stdout, mode, `nod ask "Your question?" --options "A,B"`)
		}
		return 0
	}

	rows := make([]string, 0, len(res.Decisions))
	for _, d := range res.Decisions {
		if mode == output.ModePiped {
			rows = append(rows, fmt.Sprintf("%s\t%s\t%s\t%s\t%s",
				d.ID, d.Status, d.Priority, d.Agent.Repo, output.SingleLine(d.Question, 100)))
		} else {
			meta := d.Agent.Repo
			if d.Agent.Host != "" {
				if meta != "" {
					meta += "@" + d.Agent.Host
				} else {
					meta = d.Agent.Host
				}
			}
			line := fmt.Sprintf("%-10s %-9s %-8s %-22s %s",
				shortID(d.ID), d.Status, d.Priority, meta, output.SingleLine(d.Question, 72))
			rows = append(rows, line)
		}
	}

	bounded, _ := output.BoundSlice(rows, output.DefaultMaxLines, output.DefaultHead, output.DefaultTail, *full)
	if mode == output.ModeTTY {
		fmt.Fprintf(stdout, "%-10s %-9s %-8s %-22s %s\n", "ID", "STATUS", "PRIORITY", "REPO@HOST", "QUESTION")
		fmt.Fprint(stdout, bounded)
		output.Footer(stdout, mode, fmt.Sprintf("nod get %s", res.Decisions[0].ID))
	} else {
		fmt.Fprint(stdout, bounded)
	}
	return 0
}

func cmdGet(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("get", flag.ContinueOnError)
	fs.SetOutput(stderr)
	wantJSON := fs.Bool("json", false, "JSON output")
	full := fs.Bool("full", false, "disable output truncation")
	id, flagArgs := splitPositionalFirst(args)
	if err := fs.Parse(flagArgs); err != nil {
		return 2
	}
	if id == "" && fs.NArg() > 0 {
		id = fs.Arg(0)
	}
	if strings.TrimSpace(id) == "" {
		output.Errorf(stderr, "decision id is required", "nod list")
		return 2
	}

	_, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	d, err := client.GetDecision(ctx, id)
	cancel()
	if err != nil {
		output.Errorf(stderr, err.Error(), "nod list")
		return 1
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, d)
		return 0
	}
	if mode == output.ModePiped {
		ans := ""
		if d.Answer != nil {
			ans = output.SingleLine(d.FormatAnswer(), 200)
		}
		fmt.Fprintf(stdout, "%s\t%s\t%s\t%s\t%s\n",
			d.ID, d.Status, d.Priority, output.SingleLine(d.Question, 140), ans)
		return 0
	}

	fmt.Fprintf(stdout, "ID:       %s\n", d.ID)
	fmt.Fprintf(stdout, "Status:   %s (%s, %s)\n", d.Status, d.Priority, d.Kind)
	fmt.Fprintf(stdout, "Question: %s\n", d.Question)
	if d.Agent.Host != "" || d.Agent.Repo != "" || d.Agent.AgentID != "" {
		fmt.Fprintf(stdout, "Origin:   host=%s repo=%s branch=%s\n", d.Agent.Host, d.Agent.Repo, d.Agent.Branch)
		if d.Agent.Lineage != "" || d.Agent.AgentTitle != "" {
			fmt.Fprintf(stdout, "Lineage:  %s (%s)\n", d.Agent.Lineage, d.Agent.AgentTitle)
		}
	}
	if d.Context.Summary != "" {
		fmt.Fprintf(stdout, "Summary:  %s\n", d.Context.Summary)
	}
	if len(d.Options) > 0 {
		fmt.Fprintln(stdout, "Options:")
		for _, o := range d.Options {
			rec := ""
			if o.Recommended {
				rec = " [recommended]"
			}
			desc := ""
			if o.Description != "" {
				desc = " — " + o.Description
			}
			fmt.Fprintf(stdout, "  [%s] %s%s%s\n", o.Key, o.Label, rec, desc)
		}
	}
	if len(d.Context.Links) > 0 {
		fmt.Fprintln(stdout, "Links:")
		for _, l := range d.Context.Links {
			fmt.Fprintf(stdout, "  - %s\n", l.URL)
		}
	}
	if d.Context.Diff != "" {
		fmt.Fprintln(stdout, "Diff:")
		diff, _ := output.BoundLines(string(d.Context.Diff), output.DefaultMaxLines, output.DefaultHead, output.DefaultTail, *full)
		fmt.Fprintln(stdout, diff)
	}
	if d.Answer != nil {
		fmt.Fprintf(stdout, "Answer:   %s\n", d.FormatAnswer())
		if d.Answer.PinToTape {
			fmt.Fprintf(stdout, "Pinned:   yes (ttl=%s)\n", d.Answer.PinTTL)
		}
	} else {
		output.Footer(stdout, mode,
			fmt.Sprintf("nod answer %s --choice A", d.ID),
			fmt.Sprintf("nod snooze %s --minutes 15", d.ID),
		)
	}
	return 0
}

func cmdAnswer(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("answer", flag.ContinueOnError)
	fs.SetOutput(stderr)
	var choices stringSliceFlag
	fs.Var(&choices, "choice", "choice key to select (repeatable)")
	freeform := fs.String("freeform", "", "freeform answer text")
	pin := fs.Bool("pin", false, "mark answer for pinning (triggers hooks.on_pin if configured)")
	ttl := fs.String("ttl", "forever", "optional TTL for pinned answers (e.g. 7d, 30d, forever)")
	wantJSON := fs.Bool("json", false, "JSON output")

	id, flagArgs := splitPositionalFirst(args)
	if err := fs.Parse(flagArgs); err != nil {
		return 2
	}
	if id == "" && fs.NArg() > 0 {
		id = fs.Arg(0)
	}
	if strings.TrimSpace(id) == "" {
		output.Errorf(stderr, "decision id is required", "nod list")
		return 2
	}
	if len(choices) == 0 && strings.TrimSpace(*freeform) == "" {
		output.Errorf(stderr, "provide at least one --choice or --freeform", fmt.Sprintf("nod answer %s --choice A", id))
		return 2
	}

	_, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	d, err := client.AnswerDecision(ctx, id, api.AnswerRequest{
		ChoiceKeys: choices,
		Freeform:   *freeform,
		PinToTape:  *pin,
		PinTTL:     *ttl,
	})
	cancel()
	if err != nil {
		output.Errorf(stderr, err.Error(), fmt.Sprintf("nod get %s", id))
		return 1
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, d)
		return 0
	}
	if mode == output.ModePiped {
		fmt.Fprintf(stdout, "%s\t%s\t%s\n", d.ID, d.Status, output.SingleLine(d.FormatAnswer(), 200))
		return 0
	}
	fmt.Fprintf(stdout, "answered %s: %s\n", d.ID, d.FormatAnswer())
	return 0
}

func cmdSnooze(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("snooze", flag.ContinueOnError)
	fs.SetOutput(stderr)
	minutes := fs.Int("minutes", 15, "snooze duration in minutes")
	wantJSON := fs.Bool("json", false, "JSON output")

	id, flagArgs := splitPositionalFirst(args)
	if err := fs.Parse(flagArgs); err != nil {
		return 2
	}
	if id == "" && fs.NArg() > 0 {
		id = fs.Arg(0)
	}
	if strings.TrimSpace(id) == "" {
		output.Errorf(stderr, "decision id is required", "nod list")
		return 2
	}

	_, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	d, err := client.SnoozeDecision(ctx, id, *minutes)
	cancel()
	if err != nil {
		output.Errorf(stderr, err.Error(), fmt.Sprintf("nod get %s", id))
		return 1
	}

	mode := output.ResolveMode(stdout, *wantJSON)
	if mode == output.ModeJSON {
		_ = output.WriteJSON(stdout, d)
		return 0
	}
	if mode == output.ModePiped {
		fmt.Fprintf(stdout, "%s\t%s\t%s\n", d.ID, d.Status, d.SnoozedUntil)
		return 0
	}
	fmt.Fprintf(stdout, "snoozed %s for %dm (until %s)\n", d.ID, *minutes, d.SnoozedUntil)
	return 0
}

func cmdMCP(configPath string, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("mcp", flag.ContinueOnError)
	fs.SetOutput(stderr)
	if err := fs.Parse(args); err != nil {
		return 2
	}
	cfg, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv := &mcp.Server{
		Client:  client,
		Cfg:     cfg,
		Version: version,
		In:      stdin,
		Out:     stdout,
		Err:     stderr,
	}
	if err := srv.Run(ctx); err != nil && err != context.Canceled {
		output.Errorf(stderr, err.Error(), "nod doctor")
		return 1
	}
	return 0
}

func cmdBridge(configPath string, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("bridge", flag.ContinueOnError)
	fs.SetOutput(stderr)
	dryRun := fs.Bool("dry-run", false, "log rendered hook commands without executing them")
	hbInterval := fs.Duration("heartbeat-interval", 60*time.Second, "periodic heartbeat interval (0 to disable)")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	cfg, client, ok := loadClient(configPath, stderr)
	if !ok {
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	b := &bridge.Bridge{
		Client:            client,
		Cfg:               cfg,
		DryRun:            *dryRun,
		HeartbeatInterval: *hbInterval,
		Log:               stderr,
	}
	if err := b.Run(ctx); err != nil && err != context.Canceled {
		output.Errorf(stderr, err.Error(), "nod doctor")
		return 1
	}
	return 0
}

// splitPositionalFirst lets users write `nod get <id> --json` or `nod ask "Q?" --blocking`
// with Go's standard flag package (which stops parsing at the first positional argument).
func splitPositionalFirst(args []string) (string, []string) {
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		return args[0], args[1:]
	}
	return "", args
}

func shortID(id string) string {
	if len(id) > 10 {
		return id[:10]
	}
	return id
}
