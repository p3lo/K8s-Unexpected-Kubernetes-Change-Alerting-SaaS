package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

var (
	DefaultWatchedResources  = []string{"deployments", "statefulsets", "configmaps", "ingresses"}
	DefaultNamespaceDenylist = []string{"kube-system", "kube-public", "kube-node-lease", "cert-manager", "external-dns", "ingress-nginx"}
)

// Config holds all configuration for the agent.
type Config struct {
	// Identity
	ClusterID string `json:"clusterId"`

	// Kubernetes
	KubeconfigPath string        `json:"kubeconfigPath"`
	InCluster      bool          `json:"inCluster"`
	ResyncInterval time.Duration `json:"resyncInterval"`

	// Watched resources (comma-separated list)
	WatchedResources  []string `json:"watchedResources"`
	NamespaceDenylist []string `json:"namespaceDenylist"`

	// Webhook
	WebhookURL       string        `json:"webhookUrl"`
	WebhookAPIKey    string        `json:"webhookApiKey"`
	WebhookTimeout   time.Duration `json:"webhookTimeout"`
	WebhookInsecure  bool          `json:"webhookInsecure"`
	WebhookRetryMax  int           `json:"webhookRetryMax"`
	WebhookRetryBase time.Duration `json:"webhookRetryBase"`

	// Buffering / Debounce
	DebounceWindow time.Duration `json:"debounceWindow"`
	SendBufferSize int           `json:"sendBufferSize"`
	WorkerPoolSize int           `json:"workerPoolSize"`

	// Observability
	LogLevel  string `json:"logLevel"`
	LogFormat string `json:"logFormat"`
}

// Load loads configuration from environment variables with sensible defaults.
func Load() (*Config, error) {
	cfg := &Config{
		ClusterID:         getEnv("DRIFT_CLUSTER_ID", ""),
		KubeconfigPath:    getEnv("KUBECONFIG", ""),
		InCluster:         getEnvBool("DRIFT_IN_CLUSTER", true),
		ResyncInterval:    getEnvDuration("DRIFT_RESYNC_INTERVAL", 10*time.Minute),
		WatchedResources:  getEnvStringSlice("DRIFT_WATCH_RESOURCES", DefaultWatchedResources),
		NamespaceDenylist: getEnvStringSlice("DRIFT_NAMESPACE_DENYLIST", DefaultNamespaceDenylist),
		WebhookURL:        getEnv("DRIFT_WEBHOOK_URL", ""),
		WebhookAPIKey:     getEnv("DRIFT_WEBHOOK_API_KEY", ""),
		WebhookTimeout:    getEnvDuration("DRIFT_WEBHOOK_TIMEOUT", 30*time.Second),
		WebhookInsecure:   getEnvBool("DRIFT_WEBHOOK_INSECURE", false),
		WebhookRetryMax:   getEnvInt("DRIFT_WEBHOOK_RETRY_MAX", 5),
		WebhookRetryBase:  getEnvDuration("DRIFT_WEBHOOK_RETRY_BASE", 1*time.Second),
		DebounceWindow:    getEnvDuration("DRIFT_DEBOUNCE_WINDOW", 5*time.Second),
		SendBufferSize:    getEnvInt("DRIFT_SEND_BUFFER_SIZE", 1000),
		WorkerPoolSize:    getEnvInt("DRIFT_WORKER_POOL_SIZE", 4),
		LogLevel:          getEnv("DRIFT_LOG_LEVEL", "info"),
		LogFormat:         getEnv("DRIFT_LOG_FORMAT", "json"),
	}

	if err := cfg.Validate(); err != nil {
		return nil, err
	}

	return cfg, nil
}

// Validate ensures the configuration is safe and complete.
func (c *Config) Validate() error {
	if c.ClusterID == "" {
		return fmt.Errorf("DRIFT_CLUSTER_ID is required")
	}
	if c.WebhookURL == "" {
		return fmt.Errorf("DRIFT_WEBHOOK_URL is required")
	}
	if c.WebhookAPIKey == "" {
		return fmt.Errorf("DRIFT_WEBHOOK_API_KEY is required")
	}
	if len(c.WatchedResources) == 0 {
		return fmt.Errorf("at least one resource must be watched")
	}
	if c.WorkerPoolSize < 1 {
		return fmt.Errorf("worker pool size must be at least 1")
	}
	if c.SendBufferSize < 1 {
		return fmt.Errorf("send buffer size must be at least 1")
	}
	if c.WebhookRetryMax < 0 {
		return fmt.Errorf("webhook retry max must be non-negative")
	}
	return nil
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getEnvBool(key string, fallback bool) bool {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func getEnvInt(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	i, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return i
}

func getEnvDuration(key string, fallback time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return fallback
	}
	return d
}

func getEnvStringSlice(key string, fallback []string) []string {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	parts := strings.Split(v, ",")
	var out []string
	for _, p := range parts {
		p = strings.TrimSpace(strings.ToLower(p))
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}
