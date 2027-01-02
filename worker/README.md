# Synthetic Musical Intelligence worker

This separate Docker Compose project exercises a fictional analysis. It has no application connection, inbound port, provider client or route to an external network. It starts paused. Do not supply application credentials or listener records.

## Start locally

From the repository root on a clean commit, generate three distinct secrets once. Keep them for the lifetime of the database volume. The local secret file is excluded from Git and Docker build contexts. For longer use, keep the credentials in the operator's secret manager and rotate them when replacing the disposable stack.

```sh
test ! -e .env.worker && (
  umask 077
  printf 'WORKER_ADMIN_PASSWORD=%s\nWORKER_OPERATOR_PASSWORD=%s\nWORKER_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .env.worker
)
docker compose --env-file .env.worker -f compose.worker.yaml up --build -d --wait
docker compose --env-file .env.worker -f compose.worker.yaml ps
```

Only PostgreSQL receives the bootstrap password. On first start `mi_bootstrap` creates the restricted logins `mi_operator` and `mi_runner`. The one-shot setup container receives only the operator password. This role can create and migrate tables in the fixture schema and grant access to its own tables. It cannot manage databases or roles. The CLI checks its role flags before running any command. The non-root runner receives only its own password and polling interval. Its filesystem is read-only apart from a temporary heartbeat directory. Never put worker credentials in the app's environment. The default hostname and database are fixed. The API neither imports the worker nor waits for it.

If a previous test volume used `mi_operator` as the cluster superuser, stop the stack and retain the volume offline. Do not reuse the old credentials. Start a fresh project with a new name and three new secrets. The initialisation script only runs on an empty volume. The CLI refuses the old privileged login.

The full check runs `npm run test:worker:roles` after the host suite and before either build. Run that command alone on a clean commit with Docker available to test role flags, denials, normal commands and refusal of privilege drift. The test uses its own temporary Compose project and volume.

## Exercise and stop the simulation

```sh
mi_fixture() {
  docker compose --env-file .env.worker -f compose.worker.yaml run --rm --no-deps setup node worker/src/operator.ts "$1"
}
mi_fixture status
mi_fixture resume
mi_fixture demo
# Wait for the next poll before checking the result.
mi_fixture status
mi_fixture pause
```

After the next poll, status reports the current path, number of findings and cumulative dispatch count. The first successful demo uses seven simulated dispatches. The opinion, review and chair adapters are scripted. Each sees only local candidate labels and typed evidence. Confidence is the fraction of deliberate returns among returns and skips for this fixture. It is not a calibrated prediction.

`pause` closes the current processing interval. The runner continues to check database availability. Resuming starts a new interval. Old results stay hidden and previous claims cannot publish. Submit a fresh demo after resuming. The operator replaces the entire input version for a room. A new owner, evidence window or rights decision must use a higher revision. Account exit is terminal. This demonstration has no optional purpose or live account access.

## Limits and recovery

- `WORKER_POLL_MS` defaults to 1,000 ms and accepts 100–5,000. A heartbeat older than 45 seconds fails health. If unhealthy, check the database, worker logs and credentials. Restart with `docker compose --env-file .env.worker -f compose.worker.yaml restart worker`.
- One job runs per process. The default lease is 30 seconds. Three attempts are allowed, with one and two seconds of backoff on explicit retries. A replacement worker can reclaim expired work. Each new claim fences off the previous token.
- Each analysis uses at most three independent opinions, three anonymous reviews and a chair. Each call allows one second and 8,192 combined simulated token units, conservatively measured as UTF-8 bytes. A full reservation costs seven simulated units. Daily limits are 70 per fictional account and 700 globally, reset by UTC day. No money is spent. An invalid or missing reply retains the reservation and uses the fallback. An uncertain dispatch cannot be sent again.
- The per-room input pointer is the durable cursor. Reconciliation checks up to 16 pending scopes per poll. A newer input supersedes earlier work. Validated replies are reusable under the original analysis and version. No raw chat, audio, personal prompt or unvalidated reply is stored.
- To shut down without losing the synthetic evidence, pause and run `docker compose --env-file .env.worker -f compose.worker.yaml down`. Keep the volume and the same secrets for restart. To revert the worker schema on an empty store, pause, stop the worker service and use `mi_fixture rollback` while the database is still available. Rollback refuses to discard recorded data. Retain the volume and restore the previous compatible image if data exists. For a failed first bootstrap, fix the cause and start with a fresh disposable volume. Never delete a populated volume to bypass rollback protection.
