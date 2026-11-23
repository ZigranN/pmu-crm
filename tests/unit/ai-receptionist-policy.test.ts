import { describe, it, expect } from "vitest";
import { validateItalianResponse } from "@/features/ai/domain/italian-validator";
import { DEFAULT_ALTY_PMU_KNOWLEDGE } from "@/features/ai/server/knowledge-base";
import { buildReceptionistReplyPrompt } from "@/features/ai/prompts/receptionist-reply.prompt";
import { PROMPT_VERSIONS } from "@/features/ai/prompts/versions";

describe("Phase A: AI Receptionist Policy & Knowledge Base Unit Tests", () => {
  describe("1. Italian Language Validator", () => {
    it("accepts valid natural Italian responses for PMU inquiries", () => {
      const validResponses = [
        "Gentile cliente, grazie per averci contattato! Il trattamento di Powder Brows ha una durata media di 12-24 mesi e la procedura è molto delicata. Per prenotare è richiesto un acconto di 50 euro.",
        "Salve! Per il trattamento Lip Blush consigliamo di idratare bene le labbra nei 3-5 giorni precedenti. In caso di filler recenti, è necessario attendere almeno 4 settimane prima della seduta.",
        "Buongiorno! La seduta di ritocco viene eseguita solitamente tra le 4 e le 8 settimane dopo la prima seduta per stabilizzare il pigmento.",
        "Grazie per il tuo messaggio! Nella fase post-trattamento è fondamentale non bagnare la zona per le prime 24-48 ore e non rimuovere le crosticine.",
      ];

      for (const res of validResponses) {
        const result = validateItalianResponse(res);
        expect(result.isValid).toBe(true);
        expect(result.confidence).toBeGreaterThanOrEqual(0.7);
      }
    });

    it("rejects responses containing Cyrillic characters (Russian/Ukrainian)", () => {
      const cyrillicResponses = [
        "Здравствуйте! Процедура пудровых бровей держится от 12 до 24 месяцев. Запись по предоплате 50 евро.",
        "Добрый день! Спасибо за обращение в студию Alty. Мы с радостью ответим на ваши вопросы.",
        "Salve! Спасибо за вопрос о перманентном макияже бровей.",
      ];

      for (const res of cyrillicResponses) {
        const result = validateItalianResponse(res);
        expect(result.isValid).toBe(false);
        expect(result.reason).toContain("Cyrillic");
      }
    });

    it("rejects purely English responses", () => {
      const englishResponses = [
        "Thank you for contacting Alty studio! The powder brows procedure lasts 12-24 months and costs 350 euro.",
        "Hello! Please let us know if you have any questions regarding your upcoming appointment.",
        "Hi there! We are happy to help you with your lip blush consultation.",
      ];

      for (const res of englishResponses) {
        const result = validateItalianResponse(res);
        expect(result.isValid).toBe(false);
      }
    });

    it("rejects empty or gibberish text", () => {
      expect(validateItalianResponse("").isValid).toBe(false);
      expect(validateItalianResponse("   ").isValid).toBe(false);
      expect(validateItalianResponse("xyz 123 456").isValid).toBe(false);
    });
  });

  describe("2. Default PMU Knowledge Base Coverage", () => {
    it("contains all mandatory PMU categories for 'Alty – The Art of the Skin'", () => {
      const categories = DEFAULT_ALTY_PMU_KNOWLEDGE.map((k) => k.category);
      expect(categories).toContain("brows");
      expect(categories).toContain("lips");
      expect(categories).toContain("eyeliner");
      expect(categories).toContain("touch_up");
      expect(categories).toContain("removal");
      expect(categories).toContain("consultation");
      expect(categories).toContain("aftercare");
      expect(categories).toContain("pricing");
      expect(categories).toContain("policies");
    });

    it("includes multilingual keywords for cross-lingual query matching", () => {
      const brows = DEFAULT_ALTY_PMU_KNOWLEDGE.find((k) => k.category === "brows");
      expect(brows?.keywords).toContain("брови");
      expect(brows?.keywords).toContain("brows");
      expect(brows?.keywords).toContain("sopracciglia");

      const lips = DEFAULT_ALTY_PMU_KNOWLEDGE.find((k) => k.category === "lips");
      expect(lips?.keywords).toContain("губы");
      expect(lips?.keywords).toContain("lips");
      expect(lips?.keywords).toContain("labbra");
      expect(lips?.keywords).toContain("filler");
      expect(lips?.contentIt).toContain("4 settimane"); // Waiting period for fillers
    });

    it("includes strict deposit policy in pricing and policies knowledge", () => {
      const pricing = DEFAULT_ALTY_PMU_KNOWLEDGE.find((k) => k.category === "pricing");
      expect(pricing?.contentIt).toContain("50");
      expect(pricing?.contentIt).toContain("acconto");

      const policies = DEFAULT_ALTY_PMU_KNOWLEDGE.find((k) => k.category === "policies");
      expect(policies?.contentIt).toContain("48 ore");
    });
  });

  describe("3. Receptionist Prompt Builder", () => {
    it("constructs prompt with correct version, studio persona, and Italian constraints", () => {
      const built = buildReceptionistReplyPrompt({
        studioName: "Alty – The Art of the Skin",
        clientName: "Elena",
        channel: "WHATSAPP",
        recentMessages: [
          {
            direction: "INBOUND",
            senderName: "Elena",
            body: "Сколько держатся пудровые брови и больно ли это?",
            sentAt: "2026-11-19T10:00:00Z",
          },
        ],
        knowledgeBaseSnippets: [
          {
            category: "brows",
            title: "Sopracciglia Effetto Polvere",
            contentIt: "Durata 12-24 mesi. Procedura delicata.",
          },
        ],
      });

      expect(built.promptVersion).toBe(PROMPT_VERSIONS.RECEPTIONIST_REPLY);
      expect(built.systemPrompt).toContain("Alty – The Art of the Skin");
      expect(built.systemPrompt).toContain("MANDATORY ITALIAN LANGUAGE");
      expect(built.systemPrompt).toContain("MEDICAL SAFETY & GUARDRAILS");
      expect(built.prompt).toContain("APPROVED_STUDIO_KNOWLEDGE");
      expect(built.prompt).toContain("CONVERSATION_HISTORY");
      expect(built.prompt).toContain("Сколько держатся пудровые брови");
    });
  });
});
