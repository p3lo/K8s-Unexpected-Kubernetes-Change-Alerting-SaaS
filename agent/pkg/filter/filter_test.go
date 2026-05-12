package filter

import (
	"testing"

	"github.com/k8s-drift-alert/agent/internal/models"
)

func TestIsNoisePath(t *testing.T) {
	tests := []struct {
		path string
		want bool
	}{
		{"/status", true},
		{"/status/conditions", true},
		{"/metadata/resourceVersion", true},
		{"/metadata/managedFields", true},
		{"/metadata/managedFields/0/manager", true},
		{"/metadata/name", false},
		{"/spec", false},
		{"/spec/replicas", false},
	}
	for _, tc := range tests {
		t.Run(tc.path, func(t *testing.T) {
			if got := IsNoisePath(tc.path); got != tc.want {
				t.Errorf("IsNoisePath(%q) = %v, want %v", tc.path, got, tc.want)
			}
		})
	}
}

func TestIsNoisePatch(t *testing.T) {
	noise := []models.JSONPatchOperation{
		{Op: "replace", Path: "/metadata/resourceVersion", Value: "123"},
	}
	if !IsNoisePatch(noise) {
		t.Error("expected noise patch")
	}

	mixed := []models.JSONPatchOperation{
		{Op: "replace", Path: "/metadata/resourceVersion", Value: "123"},
		{Op: "replace", Path: "/spec/replicas", Value: 3},
	}
	if IsNoisePatch(mixed) {
		t.Error("expected non-noise patch")
	}
}

func TestStripNoiseFields(t *testing.T) {
	obj := map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "Deployment",
		"metadata": map[string]interface{}{
			"name":            "app",
			"namespace":       "default",
			"resourceVersion": "123",
			"managedFields":   []interface{}{"a"},
			"uid":             "abc",
		},
		"spec": map[string]interface{}{
			"replicas": 3,
		},
		"status": map[string]interface{}{
			"readyReplicas": 3,
		},
	}

	clean := StripNoiseFields(obj)
	if _, ok := clean["status"]; ok {
		t.Error("status should be stripped")
	}
	meta := clean["metadata"].(map[string]interface{})
	if _, ok := meta["resourceVersion"]; ok {
		t.Error("resourceVersion should be stripped")
	}
	if _, ok := meta["name"]; !ok {
		t.Error("name should be kept")
	}
}

func TestEqualAfterStripping(t *testing.T) {
	a := map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "app",
			"resourceVersion": "1",
		},
		"spec": map[string]interface{}{"replicas": 2},
	}
	b := map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "app",
			"resourceVersion": "2",
		},
		"spec": map[string]interface{}{"replicas": 2},
	}
	if !EqualAfterStripping(a, b) {
		t.Error("expected equal after stripping noise")
	}

	c := map[string]interface{}{
		"metadata": map[string]interface{}{"name": "app"},
		"spec":     map[string]interface{}{"replicas": 3},
	}
	if EqualAfterStripping(a, c) {
		t.Error("expected not equal")
	}
}
