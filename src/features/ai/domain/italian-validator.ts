/**
 * Domain validator ensuring AI-generated customer messages strictly adhere to the Italian language policy.
 */

export interface ItalianValidationResult {
  isValid: boolean;
  confidence: number;
  reason?: string;
  detectedForeignPatterns?: string[];
}

const COMMON_ITALIAN_TOKENS = new Set([
  "il",
  "lo",
  "la",
  "i",
  "gli",
  "le",
  "un",
  "uno",
  "una",
  "un'",
  "di",
  "a",
  "da",
  "in",
  "con",
  "su",
  "per",
  "tra",
  "fra",
  "del",
  "dello",
  "della",
  "dei",
  "degli",
  "delle",
  "al",
  "allo",
  "alla",
  "ai",
  "agli",
  "alle",
  "dal",
  "dallo",
  "dalla",
  "dai",
  "dagli",
  "dalle",
  "nel",
  "nello",
  "nella",
  "nei",
  "negli",
  "nelle",
  "sul",
  "sullo",
  "sulla",
  "sui",
  "sugli",
  "sulle",
  "che",
  "non",
  "si",
  "ci",
  "vi",
  "ti",
  "mi",
  "ed",
  "anche",
  "oppure",
  "ma",
  "perché",
  "quando",
  "come",
  "dove",
  "grazie",
  "gentile",
  "buongiorno",
  "buonasera",
  "salve",
  "cordiali",
  "saluti",
  "trattamento",
  "trattamenti",
  "seduta",
  "sedute",
  "sopracciglia",
  "labbra",
  "occhi",
  "eyeliner",
  "infracigliare",
  "ritocco",
  "durata",
  "pelle",
  "studio",
  "nostro",
  "nostra",
  "nostri",
  "nostre",
  "appuntamento",
  "prenotazione",
  "acconto",
  "consulenza",
  "consigliamo",
  "consigliata",
  "giorni",
  "settimane",
  "mesi",
  "dopo",
  "prima",
  "durante",
  "guarigione",
  "risultato",
  "pigmento",
  "effetto",
  "polvere",
  "acquerello",
  "aquarelle",
  "filler",
  "disposizione",
  "informazioni",
  "domande",
  "chiarimento",
  "desidera",
  "restiamo",
  "siamo",
  "sono",
  "è",
  "ha",
  "hanno",
  "può",
  "possono",
  "eseguire",
  "effettuare",
]);

const FORBIDDEN_CYRILLIC_REGEX = /[\u0400-\u04FF]/;

const COMMON_NON_ITALIAN_PHRASES = [
  // English phrases
  /\bthank you\b/i,
  /\bplease let us know\b/i,
  /\bhow can i help\b/i,
  /\bour studio\b/i,
  /\bhello\b/i,
  /\bhi there\b/i,
  /\bwe are happy to\b/i,
  /\bthe price is\b/i,
  /\bappointment\b/i,
  /\bpermanent makeup\b/i,
  /\bcontact us\b/i,
  // Russian phrases (latinized)
  /\bzdravstvuyte\b/i,
  /\bspasibo\b/i,
  /\bpodzhaluysta\b/i,
];

/**
 * Validates whether the given text is exclusively natural Italian.
 */
export function validateItalianResponse(text: string): ItalianValidationResult {
  if (!text || text.trim().length === 0) {
    return {
      isValid: false,
      confidence: 0,
      reason: "Empty response text",
    };
  }

  const cleanText = text.trim();

  // 1. Strict Cyrillic check
  if (FORBIDDEN_CYRILLIC_REGEX.test(cleanText)) {
    return {
      isValid: false,
      confidence: 0,
      reason: "Detected forbidden Cyrillic characters in response",
      detectedForeignPatterns: ["CYRILLIC_SCRIPT"],
    };
  }

  // 2. Check for explicit foreign phrase patterns
  const detectedPatterns: string[] = [];
  for (const pattern of COMMON_NON_ITALIAN_PHRASES) {
    if (pattern.test(cleanText)) {
      detectedPatterns.push(pattern.source);
    }
  }

  if (detectedPatterns.length > 0) {
    return {
      isValid: false,
      confidence: 0.1,
      reason: `Detected non-Italian phrases: ${detectedPatterns.join(", ")}`,
      detectedForeignPatterns: detectedPatterns,
    };
  }

  // 3. Tokenize words and measure Italian vocabulary density
  const words = cleanText
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()?"'«»0-9]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);

  if (words.length === 0) {
    return {
      isValid: false,
      confidence: 0,
      reason: "No alphanumeric words found in response",
    };
  }

  let italianMatchCount = 0;
  for (const word of words) {
    if (COMMON_ITALIAN_TOKENS.has(word)) {
      italianMatchCount++;
    }
  }

  const density = italianMatchCount / words.length;

  // Short messages (e.g. <= 6 words) need at least 2 Italian words
  // Longer messages need >= 20% token density match with common core Italian markers
  const minMatches = words.length <= 6 ? 2 : Math.max(3, Math.floor(words.length * 0.18));

  if (italianMatchCount < minMatches && density < 0.2) {
    return {
      isValid: false,
      confidence: Math.round(density * 100) / 100,
      reason: `Insufficient Italian vocabulary density (${italianMatchCount}/${words.length} tokens matched)`,
    };
  }

  const confidence = Math.min(1.0, Math.max(0.7, density + 0.3));

  return {
    isValid: true,
    confidence: Math.round(confidence * 100) / 100,
  };
}
