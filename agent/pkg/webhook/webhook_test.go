package webhook

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/k8s-drift-alert/agent/internal/models"
	"log/slog"
)

func TestSendSuccess(t *testing.T) {
	var received []byte
	var auth string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		received = body
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	sender := NewSender(ts.URL, "my-api-key", 5*time.Second, true, 3, 100*time.Millisecond, logger)

	event := &models.DriftEvent{
		ClusterID: "cluster-1",
		Namespace: "default",
		Kind:      "Deployment",
		Name:      "app",
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := sender.Send(ctx, event); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if auth != "Bearer my-api-key" {
		t.Errorf("expected Bearer my-api-key, got %s", auth)
	}

	var parsed models.DriftEvent
	if err := json.Unmarshal(received, &parsed); err != nil {
		t.Fatalf("failed to unmarshal received payload: %v", err)
	}
	if parsed.ClusterID != "cluster-1" {
		t.Errorf("expected cluster-1, got %s", parsed.ClusterID)
	}
}

func TestSendRetryThenSuccess(t *testing.T) {
	attempts := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		if attempts < 3 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	sender := NewSender(ts.URL, "key", 5*time.Second, true, 5, 50*time.Millisecond, logger)

	event := &models.DriftEvent{ClusterID: "c1", Kind: "Deployment", Name: "app"}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := sender.Send(ctx, event); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if attempts != 3 {
		t.Errorf("expected 3 attempts, got %d", attempts)
	}
}

func TestSendNoRetryOn4xx(t *testing.T) {
	attempts := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer ts.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	sender := NewSender(ts.URL, "key", 5*time.Second, true, 5, 50*time.Millisecond, logger)

	event := &models.DriftEvent{ClusterID: "c1", Kind: "Deployment", Name: "app"}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	err := sender.Send(ctx, event)
	if err == nil {
		t.Fatal("expected error for 401")
	}
	if attempts != 1 {
		t.Errorf("expected 1 attempt for 4xx, got %d", attempts)
	}
}
