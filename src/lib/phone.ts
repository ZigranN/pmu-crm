/**
 * Приводит телефон к формату +79991234567 или +393331234567
 */
export function normalizePhone(phone: string): string {
  // Убираем все кроме цифр
  const cleaned = phone.replace(/\D/g, "");
  
  // Если пусто
  if (!cleaned) return "";

  // Если начинается с 00 (международный префикс)
  if (phone.trim().startsWith("00") || (cleaned.startsWith("00") && cleaned.length > 8)) {
    return `+${cleaned.replace(/^00+/, "")}`;
  }

  // Если начинается с 8 и длина 11 (РФ)
  if (cleaned.length === 11 && cleaned.startsWith("8")) {
    return `+7${cleaned.slice(1)}`;
  }

  // Если начинается не с +
  if (!phone.startsWith("+")) {
    return `+${cleaned}`;
  }

  return `+${cleaned}`;
}

/**
 * Красиво форматирует телефон для отображения
 */
export function formatPhone(phone: string): string {
  const normalized = normalizePhone(phone);
  if (!normalized) return "";

  // Пример для РФ: +7 999 123-45-67
  if (normalized.startsWith("+7") && normalized.length === 12) {
    return `${normalized.slice(0, 2)} ${normalized.slice(2, 5)} ${normalized.slice(5, 8)}-${normalized.slice(8, 10)}-${normalized.slice(10, 12)}`;
  }

  // Пример для Италии: +39 333 123 4567
  if (normalized.startsWith("+39")) {
    return `${normalized.slice(0, 3)} ${normalized.slice(3, 6)} ${normalized.slice(6, 9)} ${normalized.slice(9)}`;
  }

  return normalized;
}

// Do not guess a country for local/ambiguous numbers. Syntactic E.164, not proof of ownership.
export function canonicalPhone(value: string | null | undefined): string | null {
  if (!value?.trim() || value.length > 200 || !/^[+0-9\s().-]+$/.test(value.trim())) return null;
  const compact = value.trim().replace(/[\s().-]/g, "").replace(/^00/, "+");
  return /^\+[1-9][0-9]{6,14}$/.test(compact) ? compact : null;
}
