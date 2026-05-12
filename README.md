# K8s Unexpected Kubernetes Change Alerting SaaS

This is the monorepo for the K8s change alerting project, a MicroSaaS that sends alerts for unexpected Kubernetes changes in customer clusters.

## Architecture

*   **`agent/` (Go):** A lightweight, read-only Kubernetes agent deployed via Helm. It watches for unexpected changes in key Kubernetes resources and pushes redacted change events via webhooks.
*   **`backend/` (Hono on Bun):** The SaaS backend that receives webhook events, deduplicates unexpected Kubernetes changes, and fans out alerts to connected channels. Runs natively on Bun for extreme performance.
*   **`frontend/` (React Router v7):** The customer-facing SPA dashboard where users can review the timeline of unexpected Kubernetes changes across their clusters. Uses React Router v7 and Vite.
*   **`packages/`:** Shared code, such as TypeScript types across frontend and backend.
*   **`charts/`:** Helm chart to install the Go agent on customer clusters.

## Development Setup

### 1. Prerequisites

*   [Bun](https://bun.sh/) (v1.0+)
*   [Go](https://go.dev/) (v1.22+)
*   [Docker](https://www.docker.com/) (Optional, for building the agent locally)

### 2. Install Dependencies

From the root directory, install all monorepo dependencies using Bun:

```bash
bun install
```

For the Go agent, navigate to the `agent` directory:

```bash
cd agent
go mod download
```

### 3. Running Locally

*   **Frontend (React Router):**
    ```bash
    bun run dev:frontend
    ```
    Runs on `http://localhost:5173`

*   **Backend (Hono):**
    ```bash
    bun run dev:backend
    ```
    Runs on `http://localhost:3001`

*   **Agent (Go):**
    ```bash
    cd agent
    go run ./cmd
    ```

## Roadmap / Status

1.  **Agent Logic (Done):** Implemented K8s SharedInformers in Go to track unexpected Kubernetes changes, filter out noisy K8s API events, and compute redacted path-level diffs.
2.  **Backend Webhook (Done):** Connected the Go agent to the Hono backend webhook endpoint.
3.  **Database (Done):** Set up PostgreSQL with Drizzle to store clusters, users, and drift events.
4.  **Dashboard UI (Done):** Built the React Router UI to visualize the drift timeline.
5.  **Observability & Operations (Done):** Added health/readiness endpoints, structured logging, request IDs, and retention cleanup.

## Operational Guidance

See [RUNBOOK.md](./RUNBOOK.md) for operational procedures including token rotation, troubleshooting, and maintenance.
