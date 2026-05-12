# Operator Runbook

This document provides operational guidance for maintaining and troubleshooting the DriftAlert platform.

## Observability

### Health & Readiness
- **Health Check:** `GET /health` returns 200 if the service is running.
- **Readiness Check:** `GET /ready` returns 200 if the service can connect to the database.

### Logs
The backend uses structured logging with request IDs.
- Request logs include method, path, status, and duration.
- Slack delivery attempts are logged with the corresponding request ID and event ID.

## Maintenance

### Retention Cleanup
Events older than 30 days are automatically cleaned up. To run the cleanup manually:
```bash
bun run cleanup:events
```

### Database Backups
Standard PostgreSQL backup procedures should be followed. Use `pg_dump` for backups:
```bash
pg_dump $DATABASE_URL > backup.sql
```

## Troubleshooting

### Slack Connection Issues
If alerts are not being delivered:
1. Check the backend logs for `[Slack]` entries.
2. Verify the Webhook URL in the Workspace settings.
3. Use the "Test Slack Connection" button in the dashboard to send a test message.
4. Ensure the Slack App has the necessary permissions and the webhook is not expired.

### Token Rotation
If a cluster token is compromised:
1. Generate a replacement token from the cluster creation flow in the dashboard for the affected workspace.
2. Updating the cluster will revoke any previously active token for that cluster and issue a new one.
3. Update the `drift-agent` installation with the new token:
   ```bash
   helm upgrade drift-agent ./charts/k8s-drift-agent \
     --set api.apiKey=NEW_TOKEN
   ```

## Cluster Uninstall
To remove the agent from a cluster:
```bash
helm uninstall drift-agent
```
This will stop all monitoring and event reporting from that cluster.
