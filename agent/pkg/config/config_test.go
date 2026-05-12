package config

import (
	"os"
	"reflect"
	"testing"
	"time"
)

func TestLoadDefaults(t *testing.T) {
	os.Setenv("DRIFT_CLUSTER_ID", "test-cluster")
	os.Setenv("DRIFT_WEBHOOK_URL", "https://example.com/webhook")
	os.Setenv("DRIFT_WEBHOOK_API_KEY", "secret-key")
	defer os.Unsetenv("DRIFT_CLUSTER_ID")
	defer os.Unsetenv("DRIFT_WEBHOOK_URL")
	defer os.Unsetenv("DRIFT_WEBHOOK_API_KEY")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.ClusterID != "test-cluster" {
		t.Errorf("expected cluster ID test-cluster, got %s", cfg.ClusterID)
	}
	if cfg.WebhookURL != "https://example.com/webhook" {
		t.Errorf("unexpected webhook URL: %s", cfg.WebhookURL)
	}
	if cfg.WorkerPoolSize != 4 {
		t.Errorf("expected default worker pool size 4, got %d", cfg.WorkerPoolSize)
	}
	if cfg.ResyncInterval != 10*time.Minute {
		t.Errorf("unexpected resync interval: %v", cfg.ResyncInterval)
	}
	if !reflect.DeepEqual(cfg.WatchedResources, DefaultWatchedResources) {
		t.Errorf("expected default watched resources %v, got %v", DefaultWatchedResources, cfg.WatchedResources)
	}
	if !reflect.DeepEqual(cfg.NamespaceDenylist, DefaultNamespaceDenylist) {
		t.Errorf("expected default namespace denylist %v, got %v", DefaultNamespaceDenylist, cfg.NamespaceDenylist)
	}
}

func TestLoadMissingClusterID(t *testing.T) {
	os.Unsetenv("DRIFT_CLUSTER_ID")
	os.Setenv("DRIFT_WEBHOOK_URL", "https://example.com/webhook")
	os.Setenv("DRIFT_WEBHOOK_API_KEY", "key")
	defer os.Unsetenv("DRIFT_WEBHOOK_URL")
	defer os.Unsetenv("DRIFT_WEBHOOK_API_KEY")

	_, err := Load()
	if err == nil {
		t.Fatal("expected error for missing cluster ID")
	}
}

func TestLoadCustomWorkers(t *testing.T) {
	os.Setenv("DRIFT_CLUSTER_ID", "c1")
	os.Setenv("DRIFT_WEBHOOK_URL", "https://example.com/webhook")
	os.Setenv("DRIFT_WEBHOOK_API_KEY", "key")
	os.Setenv("DRIFT_WORKER_POOL_SIZE", "8")
	defer os.Clearenv()

	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.WorkerPoolSize != 8 {
		t.Errorf("expected worker pool size 8, got %d", cfg.WorkerPoolSize)
	}
}

func TestLoadCustomNamespaceDenylist(t *testing.T) {
	os.Setenv("DRIFT_CLUSTER_ID", "c1")
	os.Setenv("DRIFT_WEBHOOK_URL", "https://example.com/webhook")
	os.Setenv("DRIFT_WEBHOOK_API_KEY", "key")
	os.Setenv("DRIFT_NAMESPACE_DENYLIST", "foo, Bar ,baz")
	defer os.Clearenv()

	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	expected := []string{"foo", "bar", "baz"}
	if !reflect.DeepEqual(cfg.NamespaceDenylist, expected) {
		t.Fatalf("expected namespace denylist %v, got %v", expected, cfg.NamespaceDenylist)
	}
}

func TestValidateInvalidWorkers(t *testing.T) {
	cfg := &Config{
		ClusterID:        "c1",
		WebhookURL:       "https://example.com",
		WebhookAPIKey:    "key",
		WatchedResources: []string{"deployments"},
		WorkerPoolSize:   0,
	}
	if err := cfg.Validate(); err == nil {
		t.Error("expected validation error for worker pool size 0")
	}
}
