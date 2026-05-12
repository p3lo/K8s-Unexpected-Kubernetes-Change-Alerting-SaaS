package diff

import (
	"fmt"
	"reflect"
	"strings"

	"github.com/google/go-cmp/cmp"
	"github.com/k8s-drift-alert/agent/internal/models"
	"github.com/k8s-drift-alert/agent/pkg/filter"
)

// ComputeDiff compares old and new objects and returns a ResourceDiff.
// It strips noise fields first, then generates a JSON Patch.
func ComputeDiff(oldObj, newObj map[string]interface{}) (*models.ResourceDiff, error) {
	// Strip Kubernetes noise fields before diffing
	cleanOld := filter.StripNoiseFields(oldObj)
	cleanNew := filter.StripNoiseFields(newObj)

	if reflect.DeepEqual(cleanOld, cleanNew) {
		return &models.ResourceDiff{HasChanges: false}, nil
	}

	patch, err := generatePatch(cleanOld, cleanNew, "")
	if err != nil {
		return nil, fmt.Errorf("generate patch: %w", err)
	}

	// Filter out any remaining noise paths from the patch
	patch = filterNoiseFromPatch(patch)

	// Extract specs for display if present
	oldSpec, _ := cleanOld["spec"].(map[string]interface{})
	newSpec, _ := cleanNew["spec"].(map[string]interface{})

	return &models.ResourceDiff{
		HasChanges: len(patch) > 0,
		JSONPatch:  patch,
		OldSpec:    oldSpec,
		NewSpec:    newSpec,
	}, nil
}

// filterNoiseFromPatch removes operations that touch noise paths.
func filterNoiseFromPatch(patch []models.JSONPatchOperation) []models.JSONPatchOperation {
	var clean []models.JSONPatchOperation
	for _, op := range patch {
		if !filter.IsNoisePath(op.Path) {
			clean = append(clean, op)
		}
	}
	return clean
}

// generatePatch recursively produces a JSON Patch (RFC 6902) from two maps.
func generatePatch(oldVal, newVal interface{}, path string) ([]models.JSONPatchOperation, error) {
	if reflect.DeepEqual(oldVal, newVal) {
		return nil, nil
	}

	oldMap, oldIsMap := oldVal.(map[string]interface{})
	newMap, newIsMap := newVal.(map[string]interface{})

	if oldIsMap && newIsMap {
		return generateObjectPatch(oldMap, newMap, path)
	}

	oldSlice, oldIsSlice := oldVal.([]interface{})
	newSlice, newIsSlice := newVal.([]interface{})

	if oldIsSlice && newIsSlice {
		return generateSlicePatch(oldSlice, newSlice, path)
	}

	// Scalar replacement
	if newVal == nil {
		return []models.JSONPatchOperation{{Op: "remove", Path: path}}, nil
	}
	return []models.JSONPatchOperation{{Op: "replace", Path: path, Value: newVal}}, nil
}

func generateObjectPatch(oldMap, newMap map[string]interface{}, path string) ([]models.JSONPatchOperation, error) {
	var patch []models.JSONPatchOperation

	// Removed keys
	for k := range oldMap {
		if _, ok := newMap[k]; !ok {
			p := joinPath(path, k)
			patch = append(patch, models.JSONPatchOperation{Op: "remove", Path: p})
		}
	}

	// Added or changed keys
	for k, newV := range newMap {
		oldV, exists := oldMap[k]
		p := joinPath(path, k)
		if !exists {
			patch = append(patch, models.JSONPatchOperation{Op: "add", Path: p, Value: newV})
		} else {
			subPatch, err := generatePatch(oldV, newV, p)
			if err != nil {
				return nil, err
			}
			patch = append(patch, subPatch...)
		}
	}

	return patch, nil
}

func generateSlicePatch(oldSlice, newSlice []interface{}, path string) ([]models.JSONPatchOperation, error) {
	// For slices we do a simple replacement to avoid complex array diffing.
	// In practice K8s specs rarely have large unordered slices.
	if cmp.Equal(oldSlice, newSlice) {
		return nil, nil
	}
	return []models.JSONPatchOperation{{Op: "replace", Path: path, Value: newSlice}}, nil
}

func joinPath(base, key string) string {
	if base == "" {
		return "/" + escapeJSONPointer(key)
	}
	return base + "/" + escapeJSONPointer(key)
}

func escapeJSONPointer(s string) string {
	// RFC 6902 escaping: ~ -> ~0, / -> ~1
	s = strings.ReplaceAll(s, "~", "~0")
	s = strings.ReplaceAll(s, "/", "~1")
	return s
}
