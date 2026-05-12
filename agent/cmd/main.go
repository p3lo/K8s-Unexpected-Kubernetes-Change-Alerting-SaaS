package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/k8s-drift-alert/agent/pkg/config"
	"github.com/k8s-drift-alert/agent/pkg/k8s"
	"github.com/k8s-drift-alert/agent/pkg/logger"
	"github.com/k8s-drift-alert/agent/pkg/watcher"
	"github.com/k8s-drift-alert/agent/pkg/webhook"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		// logger not yet available
		slog.Default().Error("failed to load configuration", "error", err)
		os.Exit(1)
	}

	log := logger.New(cfg.LogLevel, cfg.LogFormat)
	log.Info("starting k8s-drift-agent", "cluster", cfg.ClusterID, "version", "1.0.0")

	// Kubernetes client
	client, _, err := k8s.NewClient(cfg.InCluster, cfg.KubeconfigPath)
	if err != nil {
		logger.Fatal(log, "failed to create kubernetes client", err)
	}
	log.Info("kubernetes client initialized")

	// Webhook sender
	wh := webhook.NewSender(
		cfg.WebhookURL,
		cfg.WebhookAPIKey,
		cfg.WebhookTimeout,
		cfg.WebhookInsecure,
		cfg.WebhookRetryMax,
		cfg.WebhookRetryBase,
		log,
	)

	// Watcher
	w := watcher.New(
		cfg.ClusterID,
		client,
		cfg.ResyncInterval,
		cfg.WatchedResources,
		cfg.NamespaceDenylist,
		wh,
		cfg.DebounceWindow,
		cfg.SendBufferSize,
		cfg.WorkerPoolSize,
		log,
	)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Graceful shutdown on SIGINT / SIGTERM
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		sig := <-sigCh
		log.Info("received shutdown signal", "signal", sig.String())
		cancel()
	}()

	if err := w.Start(ctx); err != nil {
		logger.Fatal(log, "watcher error", err)
	}

	log.Info("k8s-drift-agent stopped gracefully")
}
