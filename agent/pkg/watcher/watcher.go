package watcher

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/k8s-drift-alert/agent/internal/models"
	"github.com/k8s-drift-alert/agent/pkg/diff"
	"github.com/k8s-drift-alert/agent/pkg/filter"
	"github.com/k8s-drift-alert/agent/pkg/webhook"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	netv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/informers"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/tools/cache"
)

// Watcher coordinates informers and dispatches drift events.
type Watcher struct {
	clusterID         string
	logger            *slog.Logger
	webhook           *webhook.Sender
	namespaceDenylist map[string]struct{}
	debounceWindow    time.Duration
	sendBufferSize    int
	workerPoolSize    int

	factory informers.SharedInformerFactory

	// Debounce state
	debounceMu    sync.Mutex
	pendingEvents map[string]*debounceEntry

	// Delivery
	eventQueue chan *models.DriftEvent
	stopCh     chan struct{}
	wg         sync.WaitGroup
}

type debounceEntry struct {
	lastUpdate time.Time
	event      *models.DriftEvent
}

// New creates a Watcher.
func New(
	clusterID string,
	client kubernetes.Interface,
	resync time.Duration,
	watched []string,
	namespaceDenylist []string,
	wh *webhook.Sender,
	debounce time.Duration,
	bufferSize int,
	workers int,
	logger *slog.Logger,
) *Watcher {
	w := &Watcher{
		clusterID:         clusterID,
		logger:            logger,
		webhook:           wh,
		namespaceDenylist: toSet(namespaceDenylist),
		debounceWindow:    debounce,
		sendBufferSize:    bufferSize,
		workerPoolSize:    workers,
		factory:           informers.NewSharedInformerFactory(client, resync),
		pendingEvents:     make(map[string]*debounceEntry),
		eventQueue:        make(chan *models.DriftEvent, bufferSize),
		stopCh:            make(chan struct{}),
	}
	w.registerInformers(watched)
	return w
}

// Start begins all informers and workers. Blocks until ctx is done.
func (w *Watcher) Start(ctx context.Context) error {
	w.logger.Info("starting watcher", "cluster", w.clusterID, "workers", w.workerPoolSize)

	// Start informers
	w.factory.Start(w.stopCh)
	w.factory.WaitForCacheSync(w.stopCh)
	w.logger.Info("informers synced")

	// Start worker pool
	for i := 0; i < w.workerPoolSize; i++ {
		w.wg.Add(1)
		go w.worker(ctx, i)
	}

	// Start debounce ticker
	go w.runDebounceTicker(ctx)

	// Wait for shutdown
	<-ctx.Done()
	close(w.stopCh)

	// Flush debounced events
	w.flushDebounced()

	close(w.eventQueue)
	w.wg.Wait()
	w.logger.Info("watcher stopped")
	return nil
}

func (w *Watcher) registerInformers(resources []string) {
	for _, r := range resources {
		switch r {
		case "deployments":
			inf := w.factory.Apps().V1().Deployments().Informer()
			w.addHandler(inf, "Deployment")
		case "statefulsets":
			inf := w.factory.Apps().V1().StatefulSets().Informer()
			w.addHandler(inf, "StatefulSet")
		case "daemonsets":
			inf := w.factory.Apps().V1().DaemonSets().Informer()
			w.addHandler(inf, "DaemonSet")
		case "configmaps":
			inf := w.factory.Core().V1().ConfigMaps().Informer()
			w.addHandler(inf, "ConfigMap")
		case "services":
			inf := w.factory.Core().V1().Services().Informer()
			w.addHandler(inf, "Service")
		case "ingresses":
			inf := w.factory.Networking().V1().Ingresses().Informer()
			w.addHandler(inf, "Ingress")
		case "roles":
			inf := w.factory.Rbac().V1().Roles().Informer()
			w.addHandler(inf, "Role")
		case "rolebindings":
			inf := w.factory.Rbac().V1().RoleBindings().Informer()
			w.addHandler(inf, "RoleBinding")
		case "clusterroles":
			inf := w.factory.Rbac().V1().ClusterRoles().Informer()
			w.addHandler(inf, "ClusterRole")
		case "clusterrolebindings":
			inf := w.factory.Rbac().V1().ClusterRoleBindings().Informer()
			w.addHandler(inf, "ClusterRoleBinding")
		default:
			w.logger.Warn("unknown resource type, skipping", "resource", r)
		}
	}
}

func (w *Watcher) addHandler(informer cache.SharedIndexInformer, kind string) {
	informer.AddEventHandler(cache.ResourceEventHandlerFuncs{
		UpdateFunc: func(oldObj, newObj any) {
			w.handleUpdate(oldObj, newObj, kind)
		},
	})
}

func (w *Watcher) handleUpdate(oldObj, newObj any, kind string) {
	oldMeta, err := metaAccessor(oldObj)
	if err != nil {
		w.logger.Error("failed to extract metadata from old object", "error", err)
		return
	}
	newMeta, err := metaAccessor(newObj)
	if err != nil {
		w.logger.Error("failed to extract metadata from new object", "error", err)
		return
	}

	key := fmt.Sprintf("%s/%s/%s/%s", kind, oldMeta.GetNamespace(), oldMeta.GetName(), oldMeta.GetUID())

	if w.isNamespaceDenied(oldMeta.GetNamespace()) || w.isNamespaceDenied(newMeta.GetNamespace()) {
		return
	}

	// Convert to generic maps for diffing
	oldMap, err := toMap(oldObj)
	if err != nil {
		w.logger.Error("failed to convert old object to map", "error", err)
		return
	}
	newMap, err := toMap(newObj)
	if err != nil {
		w.logger.Error("failed to convert new object to map", "error", err)
		return
	}

	// Strip noise and compare
	if filter.EqualAfterStripping(oldMap, newMap) {
		return // Only noise changed, ignore
	}

	diffResult, err := diff.ComputeDiff(oldMap, newMap)
	if err != nil {
		w.logger.Error("failed to compute diff", "error", err)
		return
	}

	if !diffResult.HasChanges || filter.IsNoisePatch(diffResult.JSONPatch) {
		return
	}

	event := models.ToDriftEvent(w.clusterID, oldMeta, newMeta, kind, diffResult)
	w.scheduleDebounce(key, event)
}

func (w *Watcher) isNamespaceDenied(namespace string) bool {
	if namespace == "" {
		return false
	}
	_, denied := w.namespaceDenylist[namespace]
	return denied
}

func toSet(values []string) map[string]struct{} {
	set := make(map[string]struct{}, len(values))
	for _, value := range values {
		if value == "" {
			continue
		}
		set[value] = struct{}{}
	}
	return set
}

func (w *Watcher) scheduleDebounce(key string, event *models.DriftEvent) {
	w.debounceMu.Lock()
	defer w.debounceMu.Unlock()

	w.pendingEvents[key] = &debounceEntry{
		lastUpdate: time.Now(),
		event:      event,
	}
}

func (w *Watcher) runDebounceTicker(ctx context.Context) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.flushExpiredDebounces()
		}
	}
}

func (w *Watcher) flushExpiredDebounces() {
	w.debounceMu.Lock()
	defer w.debounceMu.Unlock()

	now := time.Now()
	for key, entry := range w.pendingEvents {
		if now.Sub(entry.lastUpdate) >= w.debounceWindow {
			delete(w.pendingEvents, key)
			select {
			case w.eventQueue <- entry.event:
				// queued
			case <-w.stopCh:
				w.logger.Warn("dropping event, watcher shutting down", "event", key)
			default:
				w.logger.Warn("event queue full, dropping event", "event", key)
			}
		}
	}
}

func (w *Watcher) flushDebounced() {
	w.debounceMu.Lock()
	for key, entry := range w.pendingEvents {
		select {
		case w.eventQueue <- entry.event:
		default:
			w.logger.Warn("event queue full during shutdown, dropping event", "event", key)
		}
		delete(w.pendingEvents, key)
	}
	w.debounceMu.Unlock()
}

func (w *Watcher) worker(ctx context.Context, id int) {
	defer w.wg.Done()
	for event := range w.eventQueue {
		if err := w.webhook.Send(ctx, event); err != nil {
			w.logger.Error("failed to send webhook", "worker", id, "error", err)
		}
	}
}

// metaAccessor extracts metav1.Object from a runtime object.
// It handles DeletedFinalStateUnknown by unwrapping the inner object.
func metaAccessor(obj any) (metav1.Object, error) {
	if d, ok := obj.(cache.DeletedFinalStateUnknown); ok {
		obj = d.Obj
	}

	switch v := obj.(type) {
	case *appsv1.Deployment:
		return v, nil
	case *appsv1.StatefulSet:
		return v, nil
	case *appsv1.DaemonSet:
		return v, nil
	case *corev1.ConfigMap:
		return v, nil
	case *corev1.Service:
		return v, nil
	case *netv1.Ingress:
		return v, nil
	case *rbacv1.Role:
		return v, nil
	case *rbacv1.RoleBinding:
		return v, nil
	case *rbacv1.ClusterRole:
		return v, nil
	case *rbacv1.ClusterRoleBinding:
		return v, nil
	default:
		return nil, fmt.Errorf("unsupported object type %T", obj)
	}
}

// toMap converts any object into a map[string]interface{} via JSON round-trip.
func toMap(obj any) (map[string]any, error) {
	b, err := json.Marshal(obj)
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return m, nil
}
