package models

import (
	"encoding/json"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func TestToDriftEvent_RedactsSecretLikePatchValues(t *testing.T) {
	oldObj := &metav1.ObjectMeta{
		Namespace:       "payments",
		Name:            "api",
		UID:             "deployment-api",
		ResourceVersion: "41",
		Labels: map[string]string{
			"workspace-id": "acme-dev",
		},
	}
	newObj := &metav1.ObjectMeta{
		Namespace:       "payments",
		Name:            "api",
		UID:             "deployment-api",
		ResourceVersion: "42",
		Labels: map[string]string{
			"workspace-id": "acme-dev",
		},
	}

	diff := &ResourceDiff{
		HasChanges: true,
		JSONPatch: []JSONPatchOperation{
			{Op: "replace", Path: "/spec/replicas", Value: 3},
			{Op: "replace", Path: "/spec/template/spec/containers/0/env/0/value", Value: "super-secret-value"},
		},
		NewSpec: map[string]interface{}{
			"template": map[string]interface{}{
				"spec": map[string]interface{}{
					"containers": []interface{}{
						map[string]interface{}{
							"env": []interface{}{
								map[string]interface{}{
									"name":  "DB_PASSWORD",
									"value": "super-secret-value",
								},
							},
						},
					},
				},
			},
		},
	}

	event := ToDriftEvent("kind-local", oldObj, newObj, "Deployment", diff)

	if event.WorkspaceID != "acme-dev" {
		t.Fatalf("expected workspaceId acme-dev, got %q", event.WorkspaceID)
	}
	if event.SourceVersion != "42" {
		t.Fatalf("expected sourceVersion 42, got %q", event.SourceVersion)
	}
	if event.RepeatCount != 1 {
		t.Fatalf("expected repeatCount 1, got %d", event.RepeatCount)
	}
	if len(event.ChangedPaths) != 2 {
		t.Fatalf("expected 2 changed paths, got %d", len(event.ChangedPaths))
	}
	if len(event.RedactionFlags) != 1 || event.RedactionFlags[0] != "/spec/template/spec/containers/0/env/0/value" {
		t.Fatalf("unexpected redaction flags: %#v", event.RedactionFlags)
	}
	if event.Diff == nil || len(event.Diff.JSONPatch) != 2 {
		t.Fatalf("expected sanitized diff with 2 patch ops, got %#v", event.Diff)
	}
	if got := event.Diff.JSONPatch[1].Value; got != redactedValue {
		t.Fatalf("expected redacted value %q, got %#v", redactedValue, got)
	}

	payload, err := json.Marshal(event)
	if err != nil {
		t.Fatalf("marshal event: %v", err)
	}

	var serialized map[string]interface{}
	if err := json.Unmarshal(payload, &serialized); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if _, ok := serialized["uid"]; ok {
		t.Fatal("uid should not be part of the external contract")
	}
	if _, ok := serialized["resourceVersion"]; ok {
		t.Fatal("resourceVersion should not be part of the external contract")
	}

	diffPayload, ok := serialized["diff"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected diff payload, got %#v", serialized["diff"])
	}
	if _, ok := diffPayload["oldSpec"]; ok {
		t.Fatal("oldSpec should not be part of the external contract")
	}
	if _, ok := diffPayload["newSpec"]; ok {
		t.Fatal("newSpec should not be part of the external contract")
	}
	jsonPatch, ok := diffPayload["jsonPatch"].([]interface{})
	if !ok || len(jsonPatch) != 2 {
		t.Fatalf("expected jsonPatch in payload, got %#v", diffPayload["jsonPatch"])
	}
	secretPatch, ok := jsonPatch[1].(map[string]interface{})
	if !ok {
		t.Fatalf("expected patch object, got %#v", jsonPatch[1])
	}
	if secretPatch["value"] != redactedValue {
		t.Fatalf("expected serialized patch value %q, got %#v", redactedValue, secretPatch["value"])
	}
}
