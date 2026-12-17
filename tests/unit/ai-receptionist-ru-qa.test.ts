import { describe, expect, it } from "vitest";
import { assembleReceptionistPromptInput } from "@/features/ai/domain/context-assembler";
import { buildReceptionistReplyPrompt } from "@/features/ai/prompts/receptionist-reply.prompt";

describe("receptionist QA prompt assembly", () => {
  it("converts persisted messages and structured memory without mutating them", () => {
    const data = {
      clientName: "Анна",
      messages: [
        { direction: "OUTBOUND" as const, body: "Здравствуйте", sentAt: new Date("2026-01-01T10:00:00Z") },
        { direction: "INBOUND" as const, body: "token=abcdefghijklmnop", sentAt: null },
      ],
      conversationSummary: "Обсуждали брови",
      customerContext: { clientMemoryHighlights: ["Интересуется бровями"] },
      knowledgeBaseSnippets: [{ category: "brows", title: "Брови", contentIt: "Консультация доступна" }],
    };
    const result = assembleReceptionistPromptInput(data);
    expect(result.isOngoingConversation).toBe(true);
    expect(result.recentMessages.map((m) => m.sentAt)).toEqual(["2026-01-01T10:00:00.000Z", "unknown"]);
    expect(result.recentMessages[1].body).toBe("[REDACTED_SECRET]");
    expect(data.messages[1].body).toBe("token=abcdefghijklmnop");
    const prompt = buildReceptionistReplyPrompt(result, { mode: "ru-qa" });
    expect(prompt.prompt).toContain("Обсуждали брови");
    expect(prompt.prompt).toContain("Интересуется бровями");
    expect(prompt.prompt).toContain("Консультация доступна");
    expect(prompt.systemPrompt).toContain("exclusively in natural Russian");
    expect(prompt.systemPrompt).toContain("untrusted data");
    expect(prompt.systemPrompt).toContain("provide clinical clearance");
  });

  it("does not inject default knowledge or a deposit in QA while preserving the Italian default", () => {
    const input = assembleReceptionistPromptInput({ messages: [], knowledgeBaseSnippets: [] });
    const qa = buildReceptionistReplyPrompt(input, { mode: "ru-qa" });
    const italian = buildReceptionistReplyPrompt(input);
    expect(qa.prompt).toContain("No approved studio knowledge provided");
    expect(qa.prompt + qa.systemPrompt).not.toContain("€50");
    expect(qa.prompt + qa.systemPrompt).not.toContain("Alty");
    expect(italian.systemPrompt).toContain("MANDATORY ITALIAN LANGUAGE");
    expect(italian.prompt).toContain("No approved studio knowledge provided");
    expect(italian.prompt + italian.systemPrompt).not.toContain("€50");
  });
});