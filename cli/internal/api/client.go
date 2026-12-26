package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/butttons/nod/internal/config"
	"github.com/coder/websocket"
)

// Client talks to the nod Worker REST and WebSocket API.
type Client struct {
	BaseURL              string
	APIToken             string
	CFAccessClientID     string
	CFAccessClientSecret string
	HTTP                 *http.Client
}

// APIError captures non-2xx HTTP responses with a helpful status code.
type APIError struct {
	StatusCode int
	Method     string
	Path       string
	Body       string
}

func (e *APIError) Error() string {
	msg := fmt.Sprintf("%s %s returned HTTP %d", e.Method, e.Path, e.StatusCode)
	if strings.TrimSpace(e.Body) != "" {
		body := strings.TrimSpace(e.Body)
		if len(body) > 200 {
			body = body[:200] + "..."
		}
		msg += ": " + body
	}
	return msg
}

// NewClient constructs a Client from resolved config.
func NewClient(cfg config.Config) *Client {
	return &Client{
		BaseURL:              strings.TrimRight(strings.TrimSpace(cfg.URL), "/"),
		APIToken:             cfg.APIToken,
		CFAccessClientID:     cfg.CFAccessClientID,
		CFAccessClientSecret: cfg.CFAccessClientSecret,
		HTTP: &http.Client{
			Timeout: 10 * time.Second,
		},
	}
}

// Headers returns the auth and Cloudflare Access headers sent on every request.
func (c *Client) Headers() http.Header {
	h := make(http.Header)
	if c.APIToken != "" {
		h.Set("Authorization", "Bearer "+c.APIToken)
	}
	if c.CFAccessClientID != "" {
		h.Set("CF-Access-Client-Id", c.CFAccessClientID)
	}
	if c.CFAccessClientSecret != "" {
		h.Set("CF-Access-Client-Secret", c.CFAccessClientSecret)
	}
	return h
}

func (c *Client) ensureBaseURL() error {
	if c.BaseURL == "" {
		return errors.New("nod URL is not configured (set url in ~/.config/nod/config.jsonc or export NOD_URL)")
	}
	return nil
}

func (c *Client) doJSON(ctx context.Context, method, path string, in any, out any) error {
	if err := c.ensureBaseURL(); err != nil {
		return err
	}
	var body io.Reader
	if in != nil {
		buf, err := json.Marshal(in)
		if err != nil {
			return fmt.Errorf("marshal request: %w", err)
		}
		body = bytes.NewReader(buf)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, body)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	for k, vals := range c.Headers() {
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")

	hc := c.HTTP
	if hc == nil {
		hc = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return fmt.Errorf("read response: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &APIError{
			StatusCode: resp.StatusCode,
			Method:     method,
			Path:       path,
			Body:       string(respBytes),
		}
	}

	if out != nil && len(bytes.TrimSpace(respBytes)) > 0 {
		if err := json.Unmarshal(respBytes, out); err != nil {
			return fmt.Errorf("decode response from %s %s: %w", method, path, err)
		}
	}
	return nil
}

// Health calls GET /.well-known/health with the provided context.
func (c *Client) Health(ctx context.Context) (HealthResponse, error) {
	var out HealthResponse
	err := c.doJSON(ctx, http.MethodGet, "/.well-known/health", nil, &out)
	return out, err
}

// CreateDecision calls POST /v1/decisions.
func (c *Client) CreateDecision(ctx context.Context, req CreateDecisionRequest) (Decision, error) {
	var out DecisionResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/decisions", req, &out); err != nil {
		return Decision{}, err
	}
	return out.Decision, nil
}

// ListDecisions calls GET /v1/decisions with optional query filters.
func (c *Client) ListDecisions(ctx context.Context, q ListDecisionsQuery) (ListDecisionsResponse, error) {
	vals := url.Values{}
	if q.Status != "" {
		vals.Set("status", q.Status)
	}
	if q.Priority != "" {
		vals.Set("priority", q.Priority)
	}
	if q.Host != "" {
		vals.Set("host", q.Host)
	}
	if q.Repo != "" {
		vals.Set("repo", q.Repo)
	}
	if q.Q != "" {
		vals.Set("q", q.Q)
	}
	if q.Limit > 0 {
		vals.Set("limit", strconv.Itoa(q.Limit))
	}
	path := "/v1/decisions"
	if enc := vals.Encode(); enc != "" {
		path += "?" + enc
	}
	var out ListDecisionsResponse
	if err := c.doJSON(ctx, http.MethodGet, path, nil, &out); err != nil {
		return ListDecisionsResponse{}, err
	}
	return out, nil
}

// GetDecision calls GET /v1/decisions/:id.
func (c *Client) GetDecision(ctx context.Context, id string) (Decision, error) {
	var out DecisionResponse
	path := "/v1/decisions/" + url.PathEscape(strings.TrimSpace(id))
	if err := c.doJSON(ctx, http.MethodGet, path, nil, &out); err != nil {
		return Decision{}, err
	}
	return out.Decision, nil
}

// AnswerDecision calls POST /v1/decisions/:id/answer.
func (c *Client) AnswerDecision(ctx context.Context, id string, req AnswerRequest) (Decision, error) {
	var out DecisionResponse
	path := "/v1/decisions/" + url.PathEscape(strings.TrimSpace(id)) + "/answer"
	if err := c.doJSON(ctx, http.MethodPost, path, req, &out); err != nil {
		return Decision{}, err
	}
	return out.Decision, nil
}

// SnoozeDecision calls POST /v1/decisions/:id/snooze.
func (c *Client) SnoozeDecision(ctx context.Context, id string, minutes int) (Decision, error) {
	var out DecisionResponse
	path := "/v1/decisions/" + url.PathEscape(strings.TrimSpace(id)) + "/snooze"
	if err := c.doJSON(ctx, http.MethodPost, path, SnoozeRequest{Minutes: minutes}, &out); err != nil {
		return Decision{}, err
	}
	return out.Decision, nil
}

// Heartbeat calls POST /v1/agents/heartbeat.
func (c *Client) Heartbeat(ctx context.Context, req HeartbeatRequest) error {
	return c.doJSON(ctx, http.MethodPost, "/v1/agents/heartbeat", req, nil)
}

// WSURL derives the ws:// or wss:// URL for GET /v1/ws from BaseURL.
func (c *Client) WSURL() (string, error) {
	if err := c.ensureBaseURL(); err != nil {
		return "", err
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil {
		return "", fmt.Errorf("parse base url: %w", err)
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		u.Scheme = "wss"
	case "http":
		u.Scheme = "ws"
	case "ws", "wss":
		// already ws
	default:
		return "", fmt.Errorf("unsupported URL scheme %q", u.Scheme)
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/v1/ws"
	u.RawQuery = ""
	return u.String(), nil
}

// SubscribeWS connects to GET /v1/ws and invokes onEvent for each decoded event until ctx is cancelled.
// It automatically reconnects with capped backoff on transient errors.
func (c *Client) SubscribeWS(ctx context.Context, onEvent func(WSEvent), onLog func(string)) error {
	wsURL, err := c.WSURL()
	if err != nil {
		return err
	}

	backoff := 1 * time.Second
	const maxBackoff = 30 * time.Second

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		dialCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		conn, _, err := websocket.Dial(dialCtx, wsURL, &websocket.DialOptions{
			HTTPHeader: c.Headers(),
		})
		cancel()
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if onLog != nil {
				onLog(fmt.Sprintf("ws connect error (%s): %v; retrying in %s", wsURL, err, backoff))
			}
			if !sleepCtx(ctx, backoff) {
				return ctx.Err()
			}
			backoff *= 2
			if backoff > maxBackoff {
				backoff = maxBackoff
			}
			continue
		}

		conn.SetReadLimit(4 << 20)
		backoff = 1 * time.Second
		if onLog != nil {
			onLog(fmt.Sprintf("ws connected: %s", wsURL))
		}

		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				_ = conn.Close(websocket.StatusNormalClosure, "")
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if onLog != nil {
					onLog(fmt.Sprintf("ws read error: %v; reconnecting", err))
				}
				break
			}
			var ev WSEvent
			if err := json.Unmarshal(data, &ev); err != nil {
				if onLog != nil {
					onLog(fmt.Sprintf("ws decode error: %v", err))
				}
				continue
			}
			if onEvent != nil {
				onEvent(ev)
			}
		}

		if !sleepCtx(ctx, backoff) {
			return ctx.Err()
		}
	}
}

// WaitForAnswer waits until decision id is answered, using WebSocket push with periodic GET fallback.
func (c *Client) WaitForAnswer(ctx context.Context, id string, pollInterval time.Duration) (Decision, error) {
	if pollInterval <= 0 {
		pollInterval = 2 * time.Second
	}

	// Fast check first in case it was already answered.
	if d, err := c.GetDecision(ctx, id); err == nil && isAnswered(d) {
		return d, nil
	}

	wsCtx, wsCancel := context.WithCancel(ctx)
	defer wsCancel()

	ansCh := make(chan Decision, 1)
	go func() {
		_ = c.SubscribeWS(wsCtx, func(ev WSEvent) {
			if ev.Type == "decision.answered" && ev.Decision != nil && ev.Decision.ID == id {
				select {
				case ansCh <- *ev.Decision:
				default:
				}
			}
		}, nil)
	}()

	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return Decision{}, ctx.Err()
		case d := <-ansCh:
			return d, nil
		case <-ticker.C:
			d, err := c.GetDecision(ctx, id)
			if err != nil {
				continue
			}
			if isAnswered(d) {
				return d, nil
			}
		}
	}
}

func isAnswered(d Decision) bool {
	return strings.EqualFold(d.Status, "answered") || d.Answer != nil
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
