package config

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

//go:embed schema.json
var SchemaJSON []byte

// Hooks holds optional shell command templates executed by `nod bridge`.
type Hooks struct {
	OnPin  string `json:"on_pin,omitempty"`
	OnWake string `json:"on_wake,omitempty"`
}

// Config holds nod CLI, MCP server, and host bridge configuration.
type Config struct {
	URL                  string `json:"url"`
	APIToken             string `json:"api_token,omitempty"`
	CFAccessClientID     string `json:"cf_access_client_id,omitempty"`
	CFAccessClientSecret string `json:"cf_access_client_secret,omitempty"`
	Host                 string `json:"host,omitempty"`
	Hooks                Hooks  `json:"hooks,omitempty"`

	// Path is the resolved config file path (not serialized).
	Path string `json:"-"`
	// FileExists indicates whether Path existed on disk when loaded.
	FileExists bool `json:"-"`
}

// DefaultConfig returns defaults before loading file or env overrides.
func DefaultConfig() Config {
	return Config{}
}

// DefaultPath returns ~/.config/nod/config.jsonc or NOD_CONFIG if set.
func DefaultPath() string {
	if p := strings.TrimSpace(os.Getenv("NOD_CONFIG")); p != "" {
		return p
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(".config", "nod", "config.jsonc")
	}
	return filepath.Join(home, ".config", "nod", "config.jsonc")
}

// Load reads config.jsonc from path (or DefaultPath() if empty) and applies env overrides.
// A missing default config file is NOT an error so env-only setups and `nod doctor` work cleanly.
func Load(path string) (Config, error) {
	cfg := DefaultConfig()
	explicit := path != ""
	if path == "" {
		path = DefaultPath()
	}
	cfg.Path = path

	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return cfg, fmt.Errorf("read config %s: %w", path, err)
		}
		if explicit {
			return cfg, fmt.Errorf("config file not found: %s", path)
		}
	} else {
		cfg.FileExists = true
		if err := ParseJSONC(data, &cfg); err != nil {
			return cfg, fmt.Errorf("parse config %s: %w", path, err)
		}
	}

	applyEnvOverrides(&cfg)
	cfg.URL = strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	cfg.Hooks.OnPin = strings.TrimSpace(cfg.Hooks.OnPin)
	cfg.Hooks.OnWake = strings.TrimSpace(cfg.Hooks.OnWake)
	return cfg, nil
}

func applyEnvOverrides(cfg *Config) {
	if v := strings.TrimSpace(os.Getenv("NOD_URL")); v != "" {
		cfg.URL = v
	}
	if v := strings.TrimSpace(os.Getenv("NOD_API_TOKEN")); v != "" {
		cfg.APIToken = v
	}
	if v := firstEnv("NOD_CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_ID"); v != "" {
		cfg.CFAccessClientID = v
	}
	if v := firstEnv("NOD_CF_ACCESS_CLIENT_SECRET", "CF_ACCESS_CLIENT_SECRET"); v != "" {
		cfg.CFAccessClientSecret = v
	}
	if v := strings.TrimSpace(os.Getenv("NOD_HOST")); v != "" {
		cfg.Host = v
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

// EffectiveHost returns cfg.Host if configured, otherwise os.Hostname().
func (c Config) EffectiveHost() string {
	if h := strings.TrimSpace(c.Host); h != "" {
		return h
	}
	h, err := os.Hostname()
	if err != nil {
		return "unknown"
	}
	return h
}

// DefaultTemplate returns a starter JSONC config file.
func DefaultTemplate() string {
	return `{
  // nod CLI / MCP / host bridge configuration
  // Run "nod config schema" for the full JSON Schema.
  "url": "https://nod.example.com",
  // "api_token": "your-bearer-token", // or export NOD_API_TOKEN
  // "cf_access_client_id": "",        // or export NOD_CF_ACCESS_CLIENT_ID
  // "cf_access_client_secret": "",    // or export NOD_CF_ACCESS_CLIENT_SECRET
  // "host": "my-workstation",         // optional override for os.Hostname()
  // "hooks": {
  //   "on_pin": "echo {{summary}} >> ~/.nod-pins.log",
  //   "on_wake": "notify-agent --id {{agent_id}} --msg {{answer}}",
  // },
}
`
}

// InitFile writes a starter JSONC template if the file does not already exist (unless overwrite is true).
func InitFile(path string, overwrite bool) error {
	if path == "" {
		path = DefaultPath()
	}
	if !overwrite {
		if _, err := os.Stat(path); err == nil {
			return fmt.Errorf("config already exists at %s", path)
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	if err := os.WriteFile(path, []byte(DefaultTemplate()), 0o600); err != nil {
		return fmt.Errorf("write config %s: %w", path, err)
	}
	return nil
}

// ParseJSONC strips // and /* */ comments and trailing commas, then unmarshals into dst.
func ParseJSONC(src []byte, dst any) error {
	cleaned := StripJSONC(src)
	if len(bytes.TrimSpace(cleaned)) == 0 {
		return nil
	}
	var raw map[string]any
	if err := json.Unmarshal(cleaned, &raw); err != nil {
		return err
	}
	return json.Unmarshal(cleaned, dst)
}

// StripJSONC removes JSONC line comments (//), block comments (/* */), and trailing commas
// while preserving string literals untouched.
func StripJSONC(src []byte) []byte {
	// Pass 1: strip comments
	var nocomments bytes.Buffer
	nocomments.Grow(len(src))
	inString := false
	escaped := false

	for i := 0; i < len(src); i++ {
		ch := src[i]
		if inString {
			nocomments.WriteByte(ch)
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				inString = false
			}
			continue
		}

		if ch == '"' {
			inString = true
			nocomments.WriteByte(ch)
			continue
		}

		if ch == '/' && i+1 < len(src) {
			next := src[i+1]
			if next == '/' {
				i += 2
				for i < len(src) && src[i] != '\n' {
					i++
				}
				if i < len(src) {
					nocomments.WriteByte('\n')
				}
				continue
			}
			if next == '*' {
				i += 2
				for i+1 < len(src) && !(src[i] == '*' && src[i+1] == '/') {
					if src[i] == '\n' {
						nocomments.WriteByte('\n')
					}
					i++
				}
				i++ // skip '/'
				continue
			}
		}

		nocomments.WriteByte(ch)
	}

	// Pass 2: strip trailing commas before '}' or ']'
	data := nocomments.Bytes()
	var out bytes.Buffer
	out.Grow(len(data))
	inString = false
	escaped = false

	for i := 0; i < len(data); i++ {
		ch := data[i]
		if inString {
			out.WriteByte(ch)
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				inString = false
			}
			continue
		}
		if ch == '"' {
			inString = true
			out.WriteByte(ch)
			continue
		}
		if ch == ',' {
			j := i + 1
			for j < len(data) && (data[j] == ' ' || data[j] == '\t' || data[j] == '\r' || data[j] == '\n') {
				j++
			}
			if j < len(data) && (data[j] == '}' || data[j] == ']') {
				continue
			}
		}
		out.WriteByte(ch)
	}

	return out.Bytes()
}
