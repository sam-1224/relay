// k6 load test (spec §11 T5). Public read endpoints only — task creation is
// JWT-gated, so this measures the read path (status pill, health) under load,
// which is what every browser polls. Run:
//   k6 run -e AGENT_URL=http://localhost:8000 infra/k6/load-test.js
//
// Spec target: p95 < 6 s, error rate < 1% under 50 VUs.
import http from "k6/http";
import { check, sleep } from "k6";

const AGENT = __ENV.AGENT_URL || "http://localhost:8000";

export const options = {
  stages: [
    { duration: "30s", target: 50 }, // ramp to 50 VUs
    { duration: "5m", target: 50 }, // hold
    { duration: "30s", target: 0 }, // ramp down
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"], // < 1% errors
    http_req_duration: ["p(95)<6000"], // p95 < 6 s
  },
};

export default function () {
  const status = http.get(`${AGENT}/v1/status`);
  check(status, {
    "status 200": (r) => r.status === 200,
    "reports components": (r) => r.body.includes("components"),
  });

  const health = http.get(`${AGENT}/healthz`);
  check(health, { "healthz alive": (r) => r.status === 200 });

  sleep(1);
}
