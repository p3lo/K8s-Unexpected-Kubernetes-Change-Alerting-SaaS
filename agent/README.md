# K8s Drift Agent

Go agent that runs inside a Kubernetes cluster and detects configuration drift in real-time. The MVP default scope watches Deployments, StatefulSets, ConfigMaps, and Ingresses via `SharedInformerFactory`, filters noise (status, managedFields, resourceVersion), computes JSON diffs, and delivers them securely to the SaaS backend via webhooks.

## Architecture

```
┌─────────────────┐
│  K8s Cluster    │
│  ┌───────────┐  │
│  │  Agent    │  │  <-- SharedInformers (Deployments, StatefulSets, ConfigMaps, Ingresses)
│  │  ┌─────┐  │  │
│  │  │Diff │  │  │  <-- Smart filtering + JSON Patch generation
│  │  └─────┘  │  │
│  │  ┌─────┐  │  │
│  │  │Webhook│ │  │  <-- HTTPS + Bearer token + retry + backoff
│  │  └─────┘  │  │
│  └───────────┘  │
└────────┬────────┘
         │ POST /api/webhooks/drift
         ▼
┌─────────────────┐
│  SaaS Backend   │
└─────────────────┘
```

## Configuration

All configuration is provided via environment variables:

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DRIFT_CLUSTER_ID` | yes | — | Unique cluster identifier |
| `DRIFT_WEBHOOK_URL` | yes | — | Backend webhook endpoint |
| `DRIFT_WEBHOOK_API_KEY` | yes | — | API key for Bearer auth |
| `DRIFT_IN_CLUSTER` | no | `true` | Use in-cluster kubeconfig |
| `KUBECONFIG` | no | — | Path to kubeconfig (for local dev) |
| `DRIFT_WATCH_RESOURCES` | no | `deployments,statefulsets,configmaps,ingresses` | Comma-separated list of resources to watch |
| `DRIFT_NAMESPACE_DENYLIST` | no | `kube-system,kube-public,kube-node-lease,cert-manager,external-dns,ingress-nginx` | Comma-separated namespaces to ignore before diffing |
| `DRIFT_DEBOUNCE_WINDOW` | no | `5s` | Aggregate rapid updates within this window |
| `DRIFT_WORKER_POOL_SIZE` | no | `4` | Concurrent webhook workers |
| `DRIFT_WEBHOOK_TIMEOUT` | no | `30s` | HTTP request timeout |
| `DRIFT_WEBHOOK_RETRY_MAX` | no | `5` | Max retry attempts |
| `DRIFT_WEBHOOK_RETRY_BASE` | no | `1s` | Base duration for exponential backoff |
| `DRIFT_WEBHOOK_INSECURE` | no | `false` | Skip TLS verification (dev only!) |
| `DRIFT_LOG_LEVEL` | no | `info` | `debug` / `info` / `warn` / `error` |
| `DRIFT_LOG_FORMAT` | no | `json` | `json` or `text` |

## Local Development

```bash
# 1. Ensure you have a local cluster (kind, minikube, Docker Desktop)
# 2. Set required env vars
export DRIFT_CLUSTER_ID=local-dev
export DRIFT_WEBHOOK_URL=https://httpbin.org/post
export DRIFT_WEBHOOK_API_KEY=dummy-key
export DRIFT_IN_CLUSTER=false
export DRIFT_WEBHOOK_INSECURE=false

# 3. Run

cd agent
go run ./cmd
```

## Build Docker Image

```bash
cd agent
docker build -t k8s-drift-alert/agent:1.0.0 .
```

## Deploy with Helm

```bash
helm install drift-agent ./charts/k8s-drift-agent \
  --set clusterId=my-cluster \
  --set api.webhookUrl=https://api.example.com/webhooks/drift \
  --set api.apiKey=super-secret-key
```

## Security Hardening

- **Non-root container**: Runs as user `65532:65532` (distroless nonroot)
- **Read-only root filesystem**: Container cannot mutate its own filesystem
- **Dropped capabilities**: All Linux capabilities are dropped
- **No privilege escalation**: `allowPrivilegeEscalation: false`
- **TLS**: Webhook delivery uses HTTPS with certificate verification (can be disabled only via `DRIFT_WEBHOOK_INSECURE`)
- **API key in Secret**: Helm chart stores the API key in a Kubernetes `Secret`, never in plain env vars
- **Retry with jitter**: Exponential backoff with full jitter prevents thundering herd
- **No retry on 4xx**: Client errors (except 429) are not retried to avoid amplification

## Testing

```bash
cd agent
go test ./...
```

## Memory Footprint

Target: < 100 MiB in production. The agent uses `SharedInformerFactory` which keeps an in-memory cache of watched resources. For very large clusters you may need to increase the memory limit or reduce the number of watched resources.

By default, the Helm chart and env defaults stay within the MVP commercial scope and do not watch Secrets, Services, DaemonSets, or RBAC resources unless you opt in explicitly.
