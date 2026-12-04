#!/usr/bin/env bash
set -euo pipefail

docker exec -i capsule-web-1 node - <<'NODE'
(async () => {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) throw new Error("Missing CRON_SECRET");

  const response = await fetch("http://127.0.0.1:3000/api/internal/metrika-offline/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}` },
    redirect: "error",
    signal: AbortSignal.timeout(90_000)
  });
  const result = await response.json();
  console.log(JSON.stringify({ at: new Date().toISOString(), status: response.status,
    enabled: result.enabled, results: result.results }));
  if (!response.ok || !result.ok) process.exitCode = 1;
})().catch((error) => {
  console.error(`${new Date().toISOString()} Metrika sender failed: ${error.name}`);
  process.exitCode = 1;
});
NODE
