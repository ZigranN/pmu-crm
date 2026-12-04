import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AiProviderError,
  FakeAiProvider,
  ProductionAiAdapter,
  getAiProvider,
  getFakeAiProvider,
  resetAiProvider,
  setAiProvider,
} from "@/features/ai/providers";

describe("AI provider selection", () => {
  beforeEach(() => {
    resetAiProvider();
    vi.stubEnv("OPENAI_API_KEY", undefined);
    vi.stubEnv("AI_API_KEY", undefined);
    vi.stubEnv("VITEST", "false");
  });

  afterEach(() => {
    resetAiProvider();
    vi.unstubAllEnvs();
  });

  it.each(["", "   "])("fails closed in production with an unusable key %j", (key) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OPENAI_API_KEY", key);
    expect(() => getAiProvider()).toThrow(AiProviderError);
    expect(() => getAiProvider()).toThrow(/configured/i);
  });

  it.each(["OPENAI_API_KEY", "AI_API_KEY"])("selects the real provider with %s in production even under Vitest", (key) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITEST", "true");
    vi.stubEnv(key, "valid-key");
    expect(getAiProvider()).toBeInstanceOf(ProductionAiAdapter);
  });

  it("rejects fake overrides in production, including ones installed before production", () => {
    vi.stubEnv("NODE_ENV", "test");
    setAiProvider(getFakeAiProvider());
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OPENAI_API_KEY", "valid-key");
    expect(() => getAiProvider()).toThrow(AiProviderError);
  });

  it("rejects a fake provider even if it uses another name", () => {
    vi.stubEnv("NODE_ENV", "production");
    const fake = new FakeAiProvider();
    setAiProvider({
      name: "custom",
      isConfigured: () => true,
      generateStructured: fake.generateStructured.bind(fake),
      generateText: fake.generateText.bind(fake),
    });
    expect(() => getAiProvider()).toThrow(AiProviderError);
  });

  it("rejects an unconfigured real override in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    setAiProvider(new ProductionAiAdapter());
    expect(() => getAiProvider()).toThrow(AiProviderError);
  });

  it("allows a configured non-fake override in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const provider = new ProductionAiAdapter({ apiKey: "valid-key" });
    setAiProvider(provider);
    expect(getAiProvider()).toBe(provider);
  });

  it("preserves non-production fake fallback, test flags, and overrides", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(getAiProvider()).toBe(getFakeAiProvider());
    vi.stubEnv("OPENAI_API_KEY", "valid-key");
    expect(getAiProvider()).toBeInstanceOf(ProductionAiAdapter);
    vi.stubEnv("VITEST", "true");
    expect(getAiProvider()).toBe(getFakeAiProvider());
    vi.stubEnv("VITEST", "false");
    vi.stubEnv("NODE_ENV", "test");
    expect(getAiProvider()).toBe(getFakeAiProvider());
    const fake = new FakeAiProvider();
    setAiProvider(fake);
    expect(getAiProvider()).toBe(fake);
  });
});