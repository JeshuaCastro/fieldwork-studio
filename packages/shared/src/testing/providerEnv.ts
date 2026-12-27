// Agent shells carry real provider credentials (CLIProxy sets ANTHROPIC_AUTH_TOKEN and
// ANTHROPIC_BASE_URL) and the agent's own T3 state. Tests that read the ambient environment
// then pass or fail by who runs them. Tests that need one of these variables set it
// themselves. Set FIELDWORK_TEST_KEEP_PROVIDER_ENV=1 to keep them, for example for a live run.
const PROVIDER_ENV_PREFIXES = ["ANTHROPIC_", "CLAUDE_", "CODEX_", "OPENAI_", "FIELDWORK_"];

const KEPT_ENV = new Set([
  // CI sets these so the transfer budget and wire benchmark tests write reports for the job summary.
  "FIELDWORK_TRANSFER_BUDGET_REPORT_PATH",
  "FIELDWORK_TRANSFER_BUDGET_RESULT_PATH",
  "FIELDWORK_TRANSFER_BUDGET_SCENARIOS_PATH",
  "FIELDWORK_WIRE_BENCHMARK_REPORT_PATH",
  "FIELDWORK_WIRE_BENCHMARK_RESULT_PATH",
  "FIELDWORK_CLIENT_WIRE_BENCHMARK_REPORT_PATH",
  "FIELDWORK_CLIENT_WIRE_BENCHMARK_RESULT_PATH",
  // Opt-in: points the HtmlRender tests at a headless browser, which they skip without.
  "FIELDWORK_TEST_HEADLESS_SHELL",
  // Opt-in: runs the studio tests that write real video, which they skip without.
  "FIELDWORK_TEST_FFMPEG",
  "FIELDWORK_TEST_COMMONS",
  ...(process.env.FIELDWORK_TEST_BLENDER === "1"
    ? ["FIELDWORK_TEST_BLENDER", "FIELDWORK_BLENDER"]
    : []),
  ...(process.env.FIELDWORK_TEST_BLOODSHOT === "1"
    ? ["FIELDWORK_TEST_BLOODSHOT", "FIELDWORK_BLOODSHOT_DIR"]
    : []),
]);

if (process.env.FIELDWORK_TEST_KEEP_PROVIDER_ENV !== "1") {
  for (const key of Object.keys(process.env)) {
    if (KEPT_ENV.has(key)) continue;
    if (PROVIDER_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      delete process.env[key];
    }
  }
}
