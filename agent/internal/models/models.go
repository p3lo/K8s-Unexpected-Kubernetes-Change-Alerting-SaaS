package models

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

const redactedValue = "[REDACTED]"

var secretLikeKeywords = []string{"password", "secret", "token", "key", "cert"}

// DriftEvent represents an unexpected Kubernetes change alert.
type DriftEvent struct {
	WorkspaceID     string                 `json:"workspaceId"`
	ClusterID       string                 `json:"clusterId"`
	EventID         string                 `json:"eventId"`
	Fingerprint     string                 `json:"fingerprint"`
	Namespace       string                 `json:"namespace"`
	Kind            string                 `json:"kind"`
	Name            string                 `json:"name"`
	Timestamp       time.Time              `json:"timestamp"`
	ChangedPaths    []string               `json:"changedPaths"`
	RepeatCount     int                    `json:"repeatCount"`
	SourceVersion   string                 `json:"sourceVersion"`
	RedactionFlags  []string               `json:"redactionFlags"`
	Diff            *ResourceDiff          `json:"diff,omitempty"`
	UID             string                 `json:"-"`
	ResourceVersion string                 `json:"-"`
	OldObject       map[string]interface{} `json:"-"`
	NewObject       map[string]interface{} `json:"-"`
}

// ResourceDiff contains the computed difference between two resource versions.
type ResourceDiff struct {
	HasChanges bool                   `json:"hasChanges"`
	JSONPatch  []JSONPatchOperation   `json:"jsonPatch,omitempty"`
	OldSpec    map[string]interface{} `json:"-"`
	NewSpec    map[string]interface{} `json:"-"`
}

// JSONPatchOperation represents a single RFC 6902 JSON Patch operation.
type JSONPatchOperation struct {
	Op    string      `json:"op"`
	Path  string      `json:"path"`
	Value interface{} `json:"value,omitempty"`
	From  string      `json:"from,omitempty"`
}

// ResourceIdentifier uniquely identifies a Kubernetes resource.
type ResourceIdentifier struct {
	Namespace string
	Name      string
	Kind      string
	UID       string
}

// ToDriftEvent creates a DriftEvent from an update event.
func ToDriftEvent(clusterID string, oldObj, newObj metav1.Object, kind string, diff *ResourceDiff) *DriftEvent {
	timestamp := time.Now().UTC()
	sanitizedDiff, changedPaths, redactionFlags := sanitizeResourceDiff(diff)
	workspaceID := resolveWorkspaceID(oldObj, newObj)
	sourceVersion := newObj.GetResourceVersion()
	fingerprint := buildFingerprint(workspaceID, clusterID, oldObj.GetNamespace(), kind, oldObj.GetName(), changedPaths)
	eventID := buildEventID(fingerprint, sourceVersion, timestamp)

	return &DriftEvent{
		WorkspaceID:     workspaceID,
		ClusterID:       clusterID,
		EventID:         eventID,
		Fingerprint:     fingerprint,
		Namespace:       oldObj.GetNamespace(),
		Kind:            kind,
		Name:            oldObj.GetName(),
		Timestamp:       timestamp,
		ChangedPaths:    changedPaths,
		RepeatCount:     1,
		SourceVersion:   sourceVersion,
		RedactionFlags:  redactionFlags,
		Diff:            sanitizedDiff,
		UID:             string(oldObj.GetUID()),
		ResourceVersion: sourceVersion,
	}
}

func sanitizeResourceDiff(diff *ResourceDiff) (*ResourceDiff, []string, []string) {
	if diff == nil {
		return nil, nil, nil
	}

	sanitized := &ResourceDiff{
		HasChanges: diff.HasChanges,
		JSONPatch:  make([]JSONPatchOperation, 0, len(diff.JSONPatch)),
		OldSpec:    diff.OldSpec,
		NewSpec:    diff.NewSpec,
	}

	changedPaths := make([]string, 0, len(diff.JSONPatch))
	redactionFlags := make([]string, 0)
	seenChangedPaths := make(map[string]struct{}, len(diff.JSONPatch))
	seenRedactions := map[string]struct{}{}

	for _, op := range diff.JSONPatch {
		sanitizedOp := op
		if shouldRedactPatchValue(op.Path, diff.NewSpec, diff.OldSpec) {
			sanitizedOp.Value = redactedValue
			appendRedactionFlag(op.Path, &redactionFlags, seenRedactions)
		} else {
			sanitizedOp.Value = redactNestedValue(op.Value, op.Path, diff.NewSpec, diff.OldSpec, &redactionFlags, seenRedactions)
		}

		sanitized.JSONPatch = append(sanitized.JSONPatch, sanitizedOp)
		if _, seen := seenChangedPaths[op.Path]; !seen {
			changedPaths = append(changedPaths, op.Path)
			seenChangedPaths[op.Path] = struct{}{}
		}
	}

	return sanitized, changedPaths, redactionFlags
}

func shouldRedactPatchValue(path string, newSpec, oldSpec map[string]interface{}) bool {
	for _, segment := range splitJSONPointer(path) {
		if isSecretLike(segment) {
			return true
		}
	}

	if strings.HasSuffix(path, "/value") {
		if envName, ok := resolveSiblingName(path, newSpec, oldSpec); ok && isSecretLike(envName) {
			return true
		}
	}

	return false
}

func redactNestedValue(value interface{}, basePath string, newSpec, oldSpec map[string]interface{}, redactionFlags *[]string, seen map[string]struct{}) interface{} {
	switch typed := value.(type) {
	case map[string]interface{}:
		redacted := make(map[string]interface{}, len(typed))
		envName, _ := typed["name"].(string)
		for key, child := range typed {
			childPath := joinJSONPointer(basePath, key)
			if isSecretLike(key) || (key == "value" && isSecretLike(envName)) || shouldRedactPatchValue(childPath, newSpec, oldSpec) {
				redacted[key] = redactedValue
				appendRedactionFlag(childPath, redactionFlags, seen)
				continue
			}
			redacted[key] = redactNestedValue(child, childPath, newSpec, oldSpec, redactionFlags, seen)
		}
		return redacted
	case []interface{}:
		redacted := make([]interface{}, len(typed))
		for index, child := range typed {
			redacted[index] = redactNestedValue(child, joinJSONPointer(basePath, strconv.Itoa(index)), newSpec, oldSpec, redactionFlags, seen)
		}
		return redacted
	default:
		return value
	}
}

func appendRedactionFlag(path string, redactionFlags *[]string, seen map[string]struct{}) {
	if _, ok := seen[path]; ok {
		return
	}
	*redactionFlags = append(*redactionFlags, path)
	seen[path] = struct{}{}
}

func resolveSiblingName(path string, newSpec, oldSpec map[string]interface{}) (string, bool) {
	parentPath := strings.TrimSuffix(strings.TrimPrefix(path, "/spec"), "/value")
	for _, root := range []map[string]interface{}{newSpec, oldSpec} {
		if len(root) == 0 {
			continue
		}
		resolved, ok := resolveJSONPointer(root, parentPath)
		if !ok {
			continue
		}
		resolvedMap, ok := resolved.(map[string]interface{})
		if !ok {
			continue
		}
		name, ok := resolvedMap["name"].(string)
		if ok && name != "" {
			return name, true
		}
	}
	return "", false
}

func resolveJSONPointer(root interface{}, pointer string) (interface{}, bool) {
	if pointer == "" || pointer == "/" {
		return root, true
	}

	current := root
	for _, segment := range splitJSONPointer(pointer) {
		switch typed := current.(type) {
		case map[string]interface{}:
			next, ok := typed[segment]
			if !ok {
				return nil, false
			}
			current = next
		case []interface{}:
			index, err := strconv.Atoi(segment)
			if err != nil || index < 0 || index >= len(typed) {
				return nil, false
			}
			current = typed[index]
		default:
			return nil, false
		}
	}

	return current, true
}

func splitJSONPointer(pointer string) []string {
	if pointer == "" || pointer == "/" {
		return nil
	}

	parts := strings.Split(strings.TrimPrefix(pointer, "/"), "/")
	for index, part := range parts {
		parts[index] = strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
	}
	return parts
}

func joinJSONPointer(base, key string) string {
	if base == "" || base == "/" {
		return "/" + escapeJSONPointerToken(key)
	}
	return base + "/" + escapeJSONPointerToken(key)
}

func escapeJSONPointerToken(token string) string {
	token = strings.ReplaceAll(token, "~", "~0")
	token = strings.ReplaceAll(token, "/", "~1")
	return token
}

func isSecretLike(value string) bool {
	normalized := strings.ToLower(strings.TrimSpace(value))
	if normalized == "" {
		return false
	}
	for _, keyword := range secretLikeKeywords {
		if strings.Contains(normalized, keyword) {
			return true
		}
	}
	return false
}

func resolveWorkspaceID(oldObj, newObj metav1.Object) string {
	for _, obj := range []metav1.Object{newObj, oldObj} {
		if obj == nil {
			continue
		}
		for _, key := range []string{"workspaceId", "workspace-id", "drift-alerting.slantech/workspace-id", "drift-alerting.slantech.io/workspace-id"} {
			if value := obj.GetLabels()[key]; value != "" {
				return value
			}
			if value := obj.GetAnnotations()[key]; value != "" {
				return value
			}
		}
	}
	return ""
}

func buildFingerprint(workspaceID, clusterID, namespace, kind, name string, changedPaths []string) string {
	canonicalPaths := append([]string(nil), changedPaths...)
	sort.Strings(canonicalPaths)
	return hashString(fmt.Sprintf("%s|%s|%s|%s|%s|%s", workspaceID, clusterID, namespace, kind, name, strings.Join(canonicalPaths, ",")))
}

func buildEventID(fingerprint, sourceVersion string, timestamp time.Time) string {
	return hashString(fmt.Sprintf("%s|%s|%s", fingerprint, sourceVersion, timestamp.Format(time.RFC3339Nano)))
}

func hashString(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}
