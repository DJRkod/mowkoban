// Placeholder handler. The real API (services/api, U10+) and pipeline jobs
// (services/pipeline, U5/U16) replace this asset in later units; U6 only wires
// the routes, schedules, and permissions around it.
export const handler = async () => ({
  statusCode: 501,
  headers: {
    "content-type": "application/json",
    "cache-control": "no-store",
  },
  body: JSON.stringify({
    code: "NOT_IMPLEMENTED",
    message: "Service not deployed yet",
    retryable: false,
  }),
});
