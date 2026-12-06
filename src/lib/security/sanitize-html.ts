const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character] ?? character);
}
