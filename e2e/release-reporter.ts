import type { Reporter, Suite } from "@playwright/test/reporter";

// A zero-exit run with a missing test, test.skip or expected failure is not a
// successful release gate. Only count actual passes from the Chromium project.
export default class ReleaseReporter implements Reporter {
  private suite?: Suite;

  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
  }

  async onEnd() {
    const required = new Set(["signup", "publish", "upload", "audience", "report", "block", "reconnect", "recovery"]);
    let incomplete = false;
    for (const test of this.suite?.allTests() ?? []) {
      if (test.parent.project()?.name !== "chromium" || test.results.length !== 1 ||
          test.expectedStatus !== "passed" || test.results[0]?.status !== "passed") {
        incomplete = true;
        continue;
      }
      for (const tag of test.tags) {
        if (tag.startsWith("@p0-")) required.delete(tag.slice(4));
      }
    }
    if (incomplete || required.size) {
      console.error("P0 release smoke incomplete. Missing passed journeys:", [...required].join(", ") || "unexpected result");
      return { status: "failed" as const };
    }
  }
}
