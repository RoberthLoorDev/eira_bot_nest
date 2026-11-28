const NUMBER_BADGES: readonly string[] = [
  '1️⃣',
  '2️⃣',
  '3️⃣',
  '4️⃣',
  '5️⃣',
  '6️⃣',
  '7️⃣',
  '8️⃣',
  '9️⃣',
  '🔟',
];

const NAME_INTRO_PATTERNS: readonly RegExp[] = [
  /^(?:hola|buenas|hey|hi|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches)[,!\s]+/i,
  /^(?:quiero\s+que\s+me\s+llames|me\s+gustar[ií]a\s+que\s+me\s+llames|puedes\s+llamarme|ll[aá]mame|dime|d[ií]game|ponme|me\s+llamo|mi\s+nombre\s+es|yo\s+soy|soy)\s+/i,
];

const COMMAND_SENTENCE_PATTERN =
  /\b(edita|editar|cambia|cambiar|cambies|renombra|renombrar|elimina|eliminar|borra|borrar|mu[eé]strame|mostrar|cu[aá]nto|gast[eé]|ingres[eé]|ahorr[eé]|registra|registrar|compara|comparar|movimientos?)\b/i;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatNumberBadge(position: number): string {
  if (position >= 1 && position <= NUMBER_BADGES.length) {
    return NUMBER_BADGES[position - 1];
  }
  return `<code>#${position}</code>`;
}

// Strips greetings and self-introduction phrases (e.g. "Quiero que me llames RoberthDev" -> "RoberthDev").
export function extractUserName(rawText: string): string {
  let cleaned = rawText
    .trim()
    .replace(/^["'«»]+|["'«»]+$/g, '')
    .trim();

  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of NAME_INTRO_PATTERNS) {
      const next = cleaned.replace(pattern, '').trim();
      if (next !== cleaned) {
        cleaned = next;
        changed = true;
      }
    }
  }

  return cleaned
    .replace(/[.!?,;]+$/g, '')
    .replace(/^["'«»]+|["'«»]+$/g, '')
    .trim();
}

// Detects when a user sends a full command sentence instead of a short category name.
export function looksLikeCommandSentence(rawText: string): boolean {
  const trimmed = rawText.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (trimmed.length > 60 || words.length > 6) {
    return true;
  }
  return COMMAND_SENTENCE_PATTERN.test(trimmed);
}
