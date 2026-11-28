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
