package watcher

import (
	"io"
	"log/slog"
	"testing"

	"github.com/k8s-drift-alert/agent/internal/models"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func TestHandleUpdateSkipsDeniedNamespaces(t *testing.T) {
	w := &Watcher{
		logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		namespaceDenylist: toSet([]string{"kube-system"}),
		pendingEvents:     make(map[string]*debounceEntry),
		eventQueue:        make(chan *models.DriftEvent, 1),
		stopCh:            make(chan struct{}),
	}

	oldObj := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{
			Namespace:       "kube-system",
			Name:            "coredns",
			UID:             "dep-1",
			ResourceVersion: "1",
		},
		Spec: appsv1.DeploymentSpec{Replicas: int32Ptr(1)},
	}
	newObj := oldObj.DeepCopy()
	newObj.ResourceVersion = "2"
	newObj.Spec.Replicas = int32Ptr(2)

	w.handleUpdate(oldObj, newObj, "Deployment")

	if len(w.pendingEvents) != 0 {
		t.Fatalf("expected no pending events for denied namespace, got %d", len(w.pendingEvents))
	}
}

func TestIsNamespaceDenied(t *testing.T) {
	w := &Watcher{namespaceDenylist: toSet([]string{"kube-system", "ingress-nginx"})}

	if !w.isNamespaceDenied("kube-system") {
		t.Fatal("expected kube-system to be denied")
	}
	if w.isNamespaceDenied("payments") {
		t.Fatal("expected payments namespace to be allowed")
	}
	if w.isNamespaceDenied("") {
		t.Fatal("expected empty namespace to remain allowed")
	}
}

func TestToSetIgnoresEmptyValues(t *testing.T) {
	set := toSet([]string{"kube-system", "", "kube-public"})

	if len(set) != 2 {
		t.Fatalf("expected 2 entries, got %d", len(set))
	}
	if _, ok := set[""]; ok {
		t.Fatal("expected empty values to be excluded")
	}
}

func int32Ptr(v int32) *int32 {
	return &v
}
