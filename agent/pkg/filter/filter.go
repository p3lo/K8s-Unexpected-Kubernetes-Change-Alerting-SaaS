package filter

import (
	"reflect"

	"github.com/k8s-drift-alert/agent/internal/models"
)

// NoisePaths defines metadata fields that change constantly and should be ignored.
var NoisePaths = map[string]bool{
	"/metadata/resourceVersion":  true,
	"/metadata/generation":       true,
	"/metadata/managedFields":    true,
	"/metadata/creationTimestamp": true,
	"/metadata/uid":              true,
	"/status":                    true,
}

// IsNoisePatch returns true if every operation in the patch touches only noise fields.
func IsNoisePatch(patch []models.JSONPatchOperation) bool {
	if len(patch) == 0 {
		return true
	}
	for _, op := range patch {
		if !IsNoisePath(op.Path) {
			return false
		}
	}
	return true
}

// IsNoisePath reports whether a JSON Patch path points to a noise field.
func IsNoisePath(path string) bool {
	if NoisePaths[path] {
		return true
	}
	// Also treat any sub-path under /status as noise
	if len(path) >= 7 && path[:7] == "/status" {
		return true
	}
	// And any sub-path under /metadata/managedFields
	if len(path) >= 23 && path[:23] == "/metadata/managedFields" {
		return true
	}
	return false
}

// StripNoiseFields returns a shallow copy of obj with noise top-level keys removed.
// It works on map[string]interface{} representations of a Kubernetes object.
func StripNoiseFields(obj map[string]interface{}) map[string]interface{} {
	if obj == nil {
		return nil
	}
	out := make(map[string]interface{}, len(obj))
	for k, v := range obj {
		switch k {
		case "status":
			continue
		case "metadata":
			if m, ok := v.(map[string]interface{}); ok {
				cleanMeta := make(map[string]interface{}, len(m))
				for mk, mv := range m {
					switch mk {
					case "resourceVersion", "managedFields", "generation", "creationTimestamp", "uid":
						continue
					default:
						cleanMeta[mk] = mv
					}
				}
				out[k] = cleanMeta
			} else {
				out[k] = v
			}
		default:
			out[k] = v
		}
	}
	return out
}

// EqualAfterStripping compares two objects after removing noise fields.
func EqualAfterStripping(a, b map[string]interface{}) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	cleanA := StripNoiseFields(a)
	cleanB := StripNoiseFields(b)
	return reflect.DeepEqual(cleanA, cleanB)
}
