import { describe, expect, it } from "vitest";
import { buildReceptionistReplyPrompt } from "@/features/ai/prompts/receptionist-reply.prompt";

describe("receptionist prompt safety", () => {
  it("does not invent default studio policies or demand a deposit", () => {
    const result = buildReceptionistReplyPrompt({ recentMessages: [], knowledgeBaseSnippets: [] });
    expect(result.systemPrompt).not.toContain("Always mention that the €50");
    expect(result.prompt).not.toContain("Booking requires €50");
    expect(result.systemPrompt).not.toContain("at least 4 weeks");
    expect(result.systemPrompt).toContain("do not quote exact prices");
  });
});