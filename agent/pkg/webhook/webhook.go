package webhook

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/rand"
	"net/http"
	"time"

	"github.com/k8s-drift-alert/agent/internal/models"
)

// Sender handles secure delivery of drift events to the SaaS backend.
type Sender struct {
	url       string
	apiKey    string
	client    *http.Client
	retryMax  int
	retryBase time.Duration
	logger    *slog.Logger
}

// NewSender creates a webhook sender.
func NewSender(url, apiKey string, timeout time.Duration, insecure bool, retryMax int, retryBase time.Duration, logger *slog.Logger) *Sender {
	// Clone the default transport to preserve proxy, keep-alive and other settings.
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = &tls.Config{
		InsecureSkipVerify: insecure,
	}

	return &Sender{
		url:       url,
		apiKey:    apiKey,
		client:    &http.Client{Timeout: timeout, Transport: transport},
		retryMax:  retryMax,
		retryBase: retryBase,
		logger:    logger,
	}
}

// Send delivers a drift event to the backend with retry and exponential backoff.
func (s *Sender) Send(ctx context.Context, event *models.DriftEvent) error {
	payload, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal event: %w", err)
	}

	var lastErr error
	for attempt := 0; attempt <= s.retryMax; attempt++ {
		if attempt > 0 {
			backoff := s.calculateBackoff(attempt)
			s.logger.Warn("webhook retry", "attempt", attempt, "backoff", backoff, "error", lastErr)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
			}
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.url, bytes.NewReader(payload))
		if err != nil {
			return fmt.Errorf("create request: %w", err)
		}

		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+s.apiKey)
		req.Header.Set("X-Drift-Agent-Version", "1.0.0")

		resp, err := s.client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}

		// Read up to 4 KiB of the response body so we can log errors without
		// exhausting memory, then drain the rest to allow connection reuse.
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			s.logger.Info("webhook delivered", "status", resp.StatusCode, "event", event.UID)
			return nil
		}

		lastErr = fmt.Errorf("HTTP %d: %s", resp.StatusCode, string(body))

		// Do not retry on client errors (4xx) except 429 Too Many Requests
		if resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusTooManyRequests {
			return fmt.Errorf("webhook rejected: %w", lastErr)
		}
	}

	return fmt.Errorf("webhook failed after %d attempts: %w", s.retryMax+1, lastErr)
}

func (s *Sender) calculateBackoff(attempt int) time.Duration {
	// Exponential backoff with full jitter: sleep = rand(0, base * 2^attempt)
	max := s.retryBase * (1 << attempt)
	if max <= 0 {
		max = s.retryBase
	}
	jitter := time.Duration(rand.Int63n(int64(max)))
	return jitter
}
