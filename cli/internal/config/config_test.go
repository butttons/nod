package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseJSONC(t *testing.T) {
	raw := []byte(`{
  // line comment
  "url": "https://nod.example.com/api", /* inline block */
  /* multi-line
     block comment */
  "api_token": "tok_//not_a_comment",
  "host": "workstation-1",
  "hooks": {
    "on_pin": "echo {{summary}}",
    "on_wake": "notify --id {{agent_id}} --msg {{answer}}",
  },
}`)
	var cfg Config
	if err := ParseJSONC(raw, &cfg); err != nil {
		t.Fatalf("ParseJSONC failed: %v", err)
	}
	if cfg.URL != "https://nod.example.com/api" {
		t.Fatalf("unexpected URL: %q", cfg.URL)
	}
	if cfg.APIToken != "tok_//not_a_comment" {
		t.Fatalf("string literal corrupted: %q", cfg.APIToken)
	}
	if cfg.Host != "workstation-1" {
		t.Fatalf("unexpected Host: %q", cfg.Host)
	}
	if cfg.Hooks.OnPin != "echo {{summary}}" || cfg.Hooks.OnWake != "notify --id {{agent_id}} --msg {{answer}}" {
		t.Fatalf("unexpected Hooks: %+v", cfg.Hooks)
	}
}

func TestStripJSONCTrailingCommasInArraysAndObjects(t *testing.T) {
	in := []byte(`{"arr": [1, 2, 3,], "obj": {"a": "x,]",},}`)
	var got map[string]any
	if err := ParseJSONC(in, &got); err != nil {
		t.Fatalf("ParseJSONC failed: %v", err)
	}
	arr, ok := got["arr"].([]any)
	if !ok || len(arr) != 3 {
		t.Fatalf("unexpected arr: %#v", got["arr"])
	}
}

func TestLoadWithEnvOverrides(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.jsonc")
	content := `{
  // starter
  "url": "http://127.0.0.1:8787/",
  "api_token": "file-token",
}`
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NOD_URL", "https://override.example.com/")
	t.Setenv("NOD_API_TOKEN", "env-token")
	t.Setenv("NOD_HOST", "env-host")
	t.Setenv("CF_ACCESS_CLIENT_ID", "cf-id")
	t.Setenv("CF_ACCESS_CLIENT_SECRET", "cf-secret")

	cfg, err := Load(path)
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	if cfg.URL != "https://override.example.com" {
		t.Fatalf("expected trimmed env URL, got %q", cfg.URL)
	}
	if cfg.APIToken != "env-token" {
		t.Fatalf("expected env token, got %q", cfg.APIToken)
	}
	if cfg.Host != "env-host" {
		t.Fatalf("expected env host, got %q", cfg.Host)
	}
	if cfg.CFAccessClientID != "cf-id" || cfg.CFAccessClientSecret != "cf-secret" {
		t.Fatalf("expected CF Access fallback env vars, got %q / %q", cfg.CFAccessClientID, cfg.CFAccessClientSecret)
	}
	if !cfg.FileExists {
		t.Fatalf("expected FileExists=true")
	}
}

func TestSchemaIsValidJSON(t *testing.T) {
	var v map[string]any
	if err := ParseJSONC(SchemaJSON, &v); err != nil {
		t.Fatalf("embedded schema.json invalid: %v", err)
	}
	if v["title"] != "nod configuration" {
		t.Fatalf("unexpected schema title: %v", v["title"])
	}
}
