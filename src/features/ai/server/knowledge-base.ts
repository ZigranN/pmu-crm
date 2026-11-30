import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  studioKnowledgeBase,
  studioAiSettings,
  type PmuKnowledgeCategory,
  type AutoReplyMode,
} from "@/db/schema";

export {
  type PmuKnowledgeCategory,
  type AutoReplyMode,
};

export interface KnowledgeBaseEntry {
  id: string;
  studioId: string;
  category: PmuKnowledgeCategory;
  title: string;
  contentIt: string;
  keywords: string[];
  isApproved: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StudioAiSettingsRecord {
  id: string;
  studioId: string;
  autoReplyEnabled: boolean;
  emergencyKillSwitch: boolean;
  defaultMode: AutoReplyMode;
  italianStrictValidation: boolean;
  allowedQuoteServices: string[];
  createdAt: Date;
  updatedAt: Date;
}

export const DEFAULT_ALTY_PMU_KNOWLEDGE: Array<{
  category: PmuKnowledgeCategory;
  title: string;
  keywords: string[];
  contentIt: string;
}> = [
  {
    category: "brows",
    title: "Sopracciglia Effetto Polvere (Powder Brows)",
    keywords: [
      "sopracciglia",
      "powder brows",
      "pixel",
      "durata",
      "dolore",
      "guarigione",
      "sfumatura",
      "брови",
      "пудровые",
      "больно",
      "стойкость",
      "brows",
      "powder",
    ],
    contentIt:
      "Il trattamento di Powder Brows (sopracciglia effetto polvere/pixel) dona un effetto sfumato naturale e definito, adatto a ogni tipo di pelle. La durata media è di 12-24 mesi. La tecnica è delicata e poco invasiva; si percepisce solo un leggero fastidio superficiale. Dopo 4-8 settimane si esegue una seduta di ritocco per fissare il colore e perfezionare forma e intensità.",
  },
  {
    category: "lips",
    title: "Labbra Effetto Acquerello (Lip Blush)",
    keywords: [
      "labbra",
      "lip blush",
      "acquerello",
      "aquarelle",
      "filler",
      "herpes",
      "colore",
      "idratazione",
      "губы",
      "акварельные",
      "филлер",
      "герпес",
      "lips",
    ],
    contentIt:
      "Il Lip Blush dona alle labbra luminosità, definizione naturale e una leggera correzione asimmetrica senza contorni marcati. Nei primi 3-5 giorni il colore è più brillante (30-50% più intenso) e schiarisce progressivamente lasciando un velo vellutato. Se sono stati effettuati filler labbra, è obbligatorio attendere almeno 4 settimane prima del PMU. In caso di predisposizione a herpes labiale, è raccomandata una consulenza medica per profilassi antivirale prima del trattamento.",
  },
  {
    category: "eyeliner",
    title: "Infracigliare ed Eyeliner Sfumato",
    keywords: [
      "eyeliner",
      "infracigliare",
      "occhi",
      "lenti a contatto",
      "extension",
      "ciglia",
      "веки",
      "межресничка",
      "линзы",
      "ресницы",
      "eyes",
    ],
    contentIt:
      "L'infracigliare intensifica la base delle ciglia donando profondità e definizione elegante allo sguardo, con durata di 2-3 anni. Prima della seduta: rimuovere extension ciglia almeno 3 giorni prima e non indossare lenti a contatto durante la procedura.",
  },
  {
    category: "touch_up",
    title: "Seduta di Ritocco (Touch-up)",
    keywords: [
      "ritocco",
      "touch-up",
      "seconda seduta",
      "tempo",
      "intervallo",
      "correzione",
      "коррекция",
      "вторая процедура",
      "сроки",
      "touchup",
    ],
    contentIt:
      "La seduta di ritocco è parte integrante del percorso di trucco permanente e va eseguita a distanza di 4-8 settimane (30-60 giorni) dalla prima seduta. Serve a stabilizzare il pigmento, uniformare eventuali sfumature e garantire la longevità del risultato.",
  },
  {
    category: "removal",
    title: "Rimozione PMU (Laser o Remover)",
    keywords: [
      "rimozione",
      "laser",
      "remover",
      "vecchio trucco",
      "correzione",
      "copertura",
      "удаление",
      "лазер",
      "перекрытие",
      "старый татуаж",
      "removal",
    ],
    contentIt:
      "Per trattare vecchi lavori con viraggi di colore o forme asimmetriche, offriamo protocolli di rimozione sicuri tramite laser o metodo chimico remover. È sempre richiesta una valutazione preliminare in consulenza. Tra una seduta di rimozione e la successiva si attendono 6-8 settimane.",
  },
  {
    category: "consultation",
    title: "Consulenza e Studio Morfologico",
    keywords: [
      "consulenza",
      "progetto",
      "forma",
      "colore",
      "pelle",
      "disegno",
      "consultation",
      "консультация",
      "эскиз",
      "подбор",
      "analisi",
    ],
    contentIt:
      "Ogni nostro trattamento prevede uno studio morfologico e la progettazione del disegno preparatorio, concordato e approvato con la cliente prima dell'esecuzione. I pigmenti utilizzati sono biocompatibili, certificati Reach e anallergici di altissima qualità.",
  },
  {
    category: "aftercare",
    title: "Protocollo di Cura Post-Trattamento (Aftercare)",
    keywords: [
      "aftercare",
      "cura",
      "post",
      "crosticine",
      "acqua",
      "sole",
      "sauna",
      "crema",
      "уход",
      "корочки",
      "заживление",
      "бальзам",
      "sole",
    ],
    contentIt:
      "Indicazioni fondamentali di aftercare: 1) Non bagnare la zona nelle prime 24-48 ore. 2) Non grattare né rimuovere pellicine o crosticine (cadono spontaneamente in 5-7 giorni). 3) Applicare esclusivamente la crema lenitiva consigliata dallo studio in strato sottilissimo. 4) Evitare sole, lampade UV, sauna, piscina e trucco sulla zona per almeno 14 giorni.",
  },
  {
    category: "pricing",
    title: "Listino Trattamenti e Acconto di Prenotazione",
    keywords: [
      "prezzo",
      "costo",
      "listino",
      "acconto",
      "tariffe",
      "quanto costa",
      "prenotazione",
      "цена",
      "стоимость",
      "прайс",
      "предоплата",
      "price",
      "pricing",
    ],
    contentIt:
      "Tariffe indicative approvate: Sopracciglia Effetto Polvere €350-€450, Labbra Aquarelle €350-€450, Infracigliare Occhi €250-€350. Ritocco entro 60 giorni: €100-€150. Rimozione seduta singola: €80-€120. Per confermare l'appuntamento è richiesto un acconto di €50, che viene detratto dal totale il giorno della seduta.",
  },
  {
    category: "policies",
    title: "Politiche dello Studio e Disdette",
    keywords: [
      "politiche",
      "regole",
      "disdetta",
      "cancellazione",
      "ritardo",
      "accompagnatori",
      "orari",
      "правила",
      "отмена",
      "перенос",
      "опоздание",
      "policy",
      "rules",
    ],
    contentIt:
      "Per disdire o spostare un appuntamento è richiesto un preavviso minimo di 48 ore per conservare l'acconto versato. Ritardi superiori a 15 minuti possono comportare la riprogrammazione della seduta per garantire la massima qualità del lavoro. Per motivi igienico-sanitari non è consentita la presenza di accompagnatori all'interno della cabina trattamenti.",
  },
];

/**
 * Ensures standard PMU knowledge entries exist for the given studio.
 */
export async function seedDefaultStudioKnowledge(
  studioId: string,
  database: typeof db = db
): Promise<number> {
  const existing = await database
    .select({ id: studioKnowledgeBase.id })
    .from(studioKnowledgeBase)
    .where(eq(studioKnowledgeBase.studioId, studioId))
    .limit(1);

  if (existing.length > 0) {
    return 0;
  }

  const values = DEFAULT_ALTY_PMU_KNOWLEDGE.map((item) => ({
    studioId,
    category: item.category,
    title: item.title,
    contentIt: item.contentIt,
    keywords: item.keywords,
    isApproved: true,
    version: 1,
  }));

  await database.insert(studioKnowledgeBase).values(values);
  return values.length;
}

/**
 * Retrieves studio AI settings or returns default safe fallback values.
 */
export async function getStudioAiSettings(
  studioId: string,
  database: typeof db = db
): Promise<StudioAiSettingsRecord> {
  const [settings] = await database
    .select()
    .from(studioAiSettings)
    .where(eq(studioAiSettings.studioId, studioId))
    .limit(1);

  if (settings) {
    return settings as StudioAiSettingsRecord;
  }

  // Create default safe settings if missing
  const [created] = await database
    .insert(studioAiSettings)
    .values({
      studioId,
      autoReplyEnabled: false,
      emergencyKillSwitch: false,
      defaultMode: "HUMAN",
      italianStrictValidation: true,
      allowedQuoteServices: ["brows", "lips", "eyeliner", "touch_up", "removal"],
    })
    .onConflictDoNothing()
    .returning();

  if (created) {
    return created as StudioAiSettingsRecord;
  }

  // Fallback in case of race condition conflict
  const [refetched] = await database
    .select()
    .from(studioAiSettings)
    .where(eq(studioAiSettings.studioId, studioId))
    .limit(1);

  return (
    refetched ?? {
      id: "default",
      studioId,
      autoReplyEnabled: false,
      emergencyKillSwitch: false,
      defaultMode: "HUMAN",
      italianStrictValidation: true,
      allowedQuoteServices: ["brows", "lips", "eyeliner", "touch_up", "removal"],
      createdAt: new Date(),
      updatedAt: new Date(),
    }
  );
}

/**
 * Updates studio AI settings.
 */
export async function updateStudioAiSettings(
  studioId: string,
  params: Partial<Omit<StudioAiSettingsRecord, "id" | "studioId" | "createdAt" | "updatedAt">>,
  database: typeof db = db
): Promise<StudioAiSettingsRecord> {
  const [updated] = await database
    .insert(studioAiSettings)
    .values({
      studioId,
      autoReplyEnabled: params.autoReplyEnabled ?? false,
      emergencyKillSwitch: params.emergencyKillSwitch ?? false,
      defaultMode: params.defaultMode ?? "HUMAN",
      italianStrictValidation: params.italianStrictValidation ?? true,
      allowedQuoteServices: params.allowedQuoteServices ?? [],
    })
    .onConflictDoUpdate({
      target: [studioAiSettings.studioId],
      set: {
        ...params,
        updatedAt: new Date(),
      },
    })
    .returning();

  return updated as StudioAiSettingsRecord;
}

/**
 * Retrieves all knowledge base entries for a studio.
 */
export async function getKnowledgeBaseEntries(
  studioId: string,
  options?: { category?: PmuKnowledgeCategory; approvedOnly?: boolean },
  database: typeof db = db
): Promise<KnowledgeBaseEntry[]> {
  const conditions = [eq(studioKnowledgeBase.studioId, studioId)];

  if (options?.category) {
    conditions.push(eq(studioKnowledgeBase.category, options.category));
  }
  if (options?.approvedOnly !== false) {
    conditions.push(eq(studioKnowledgeBase.isApproved, true));
  }

  const rows = await database
    .select()
    .from(studioKnowledgeBase)
    .where(and(...conditions))
    .orderBy(desc(studioKnowledgeBase.updatedAt));

  return rows as KnowledgeBaseEntry[];
}

/**
 * Matches relevant knowledge base entries based on search keywords and terms.
 */
export async function findRelevantKnowledge(
  studioId: string,
  query: string,
  limit: number = 4,
  database: typeof db = db
): Promise<KnowledgeBaseEntry[]> {
  let entries = await getKnowledgeBaseEntries(studioId, { approvedOnly: true }, database);

  if (entries.length === 0) {
    // If studio knowledge is empty, seed defaults and re-fetch
    await seedDefaultStudioKnowledge(studioId, database);
    entries = await getKnowledgeBaseEntries(studioId, { approvedOnly: true }, database);
  }

  const queryTokens = query
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()?"'«»]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2);

  if (queryTokens.length === 0) {
    return entries.slice(0, limit);
  }

  const scoredEntries = entries.map((entry) => {
    let score = 0;
    const titleLower = entry.title.toLowerCase();
    const contentLower = entry.contentIt.toLowerCase();
    const keywordsLower = (entry.keywords || []).map((k) => k.toLowerCase());

    for (const token of queryTokens) {
      if (titleLower.includes(token)) score += 5;
      if (keywordsLower.some((kw) => kw.includes(token) || token.includes(kw))) score += 4;
      if (contentLower.includes(token)) score += 1;
    }

    return { entry, score };
  });

  return scoredEntries
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.entry);
}

/**
 * Upserts a knowledge base entry with automatic version incrementing on content update.
 */
export async function upsertKnowledgeEntry(
  studioId: string,
  data: {
    id?: string;
    category: PmuKnowledgeCategory;
    title: string;
    contentIt: string;
    keywords?: string[];
    isApproved?: boolean;
  },
  database: typeof db = db
): Promise<KnowledgeBaseEntry> {
  if (data.id) {
    const [existing] = await database
      .select()
      .from(studioKnowledgeBase)
      .where(and(eq(studioKnowledgeBase.id, data.id), eq(studioKnowledgeBase.studioId, studioId)))
      .limit(1);

    if (existing) {
      const isContentChanged =
        existing.contentIt !== data.contentIt || existing.title !== data.title;
      const newVersion = isContentChanged ? existing.version + 1 : existing.version;

      const [updated] = await database
        .update(studioKnowledgeBase)
        .set({
          category: data.category,
          title: data.title,
          contentIt: data.contentIt,
          keywords: data.keywords ?? existing.keywords,
          isApproved: data.isApproved ?? existing.isApproved,
          version: newVersion,
          updatedAt: new Date(),
        })
        .where(
          and(eq(studioKnowledgeBase.id, data.id), eq(studioKnowledgeBase.studioId, studioId))
        )
        .returning();

      return updated as KnowledgeBaseEntry;
    }
  }

  const [created] = await database
    .insert(studioKnowledgeBase)
    .values({
      studioId,
      category: data.category,
      title: data.title,
      contentIt: data.contentIt,
      keywords: data.keywords ?? [],
      isApproved: data.isApproved ?? true,
      version: 1,
    })
    .returning();

  return created as KnowledgeBaseEntry;
}

/**
 * Deletes a knowledge base entry.
 */
export async function deleteKnowledgeEntry(
  studioId: string,
  id: string,
  database: typeof db = db
): Promise<boolean> {
  const result = await database
    .delete(studioKnowledgeBase)
    .where(and(eq(studioKnowledgeBase.id, id), eq(studioKnowledgeBase.studioId, studioId)))
    .returning({ id: studioKnowledgeBase.id });

  return result.length > 0;
}
