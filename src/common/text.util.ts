export function capitalizeFirstLetter(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function normalizeForMatch(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizeSingularTokens(value: string): string {
  return normalizeForMatch(value)
    .split(' ')
    .map((word) =>
      word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word,
    )
    .join(' ');
}

// Matches a category name ignoring case, accents, and minor plural differences
// (e.g. "Gastos hormigas" -> "Gastos hormiga", "tecnologia" -> "Tecnología").
export function matchCategoryByName<T extends { name: string }>(
  categories: readonly T[],
  candidate: string,
): T | undefined {
  const normalized = normalizeForMatch(candidate);
  if (!normalized) {
    return undefined;
  }

  const exact = categories.find(
    (cat) => normalizeForMatch(cat.name) === normalized,
  );
  if (exact) {
    return exact;
  }

  const singularTarget = normalizeSingularTokens(candidate);
  return categories.find(
    (cat) => normalizeSingularTokens(cat.name) === singularTarget,
  );
}
