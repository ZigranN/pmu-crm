import { describe, it, expect } from "vitest";
import { sanitizeUrl } from "../../scripts/verify-production-schema.mjs";

describe("verify-production-schema probe utility", () => {
  it("sanitizes database URLs and obscures passwords", () => {
    expect(sanitizeUrl(undefined)).toBe("[UNDEFINED]");
    expect(sanitizeUrl("")).toBe("[UNDEFINED]");
    expect(sanitizeUrl("not-a-valid-url")).toBe("[MALFORMED_URL]");

    const raw = "postgresql://user_admin:SuperSecretPassword123@ep-cool-fog-12345.eu-central-1.aws.neon.tech/neondb?sslmode=require";
    const sanitized = sanitizeUrl(raw);
    expect(sanitized).not.toContain("SuperSecretPassword123");
    expect(sanitized).toContain("user_admin:***@ep-cool-fog-12345.eu-central-1.aws.neon.tech/neondb");
  });
});
