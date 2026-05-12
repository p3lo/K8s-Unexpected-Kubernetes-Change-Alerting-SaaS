package diff

import (
	"testing"
)

func TestComputeDiff_NoChanges(t *testing.T) {
	obj := map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata": map[string]interface{}{
			"name": "app",
		},
		"spec": map[string]interface{}{
			"replicas": 3,
		},
	}
	d, err := ComputeDiff(obj, obj)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if d.HasChanges {
		t.Error("expected no changes")
	}
}

func TestComputeDiff_SimpleChange(t *testing.T) {
	old := map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata": map[string]interface{}{
			"name": "app",
		},
		"spec": map[string]interface{}{
			"replicas": 2,
		},
	}
	new := map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata": map[string]interface{}{
			"name": "app",
		},
		"spec": map[string]interface{}{
			"replicas": 3,
		},
	}
	d, err := ComputeDiff(old, new)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !d.HasChanges {
		t.Fatal("expected changes")
	}
	if len(d.JSONPatch) == 0 {
		t.Error("expected non-empty patch")
	}

	found := false
	for _, op := range d.JSONPatch {
		if op.Path == "/spec/replicas" {
			found = true
			if op.Op != "replace" {
				t.Errorf("expected replace op, got %s", op.Op)
			}
		if op.Value != 3 {
			t.Errorf("expected value 3, got %v (type %T)", op.Value, op.Value)
		}
		}
	}
	if !found {
		t.Errorf("expected patch for /spec/replicas, got %+v", d.JSONPatch)
	}
}

func TestComputeDiff_AddRemove(t *testing.T) {
	old := map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata":   map[string]interface{}{"name": "cfg"},
		"data": map[string]interface{}{
			"key1": "val1",
		},
	}
	new := map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata":   map[string]interface{}{"name": "cfg"},
		"data": map[string]interface{}{
			"key2": "val2",
		},
	}
	d, err := ComputeDiff(old, new)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !d.HasChanges {
		t.Fatal("expected changes")
	}

	var hasRemove, hasAdd bool
	for _, op := range d.JSONPatch {
		if op.Op == "remove" && op.Path == "/data/key1" {
			hasRemove = true
		}
		if op.Op == "add" && op.Path == "/data/key2" {
			hasAdd = true
		}
	}
	if !hasRemove {
		t.Error("expected remove operation for key1")
	}
	if !hasAdd {
		t.Error("expected add operation for key2")
	}
}
