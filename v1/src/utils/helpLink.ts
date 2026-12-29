export function getHelpLink(link: unknown): string | undefined {
  if (typeof link !== "string") return undefined;
  const trimmed = link.trim();
  // URL repairs missing or extra slashes and strips embedded tabs/newlines.
  // Require an explicit HTTP(S) authority before allowing normalization.
  if (!/^https?:\/\/[^/?#\\\s]+(?:[/?#]|$)/i.test(trimmed) || /[\\\t\r\n]/.test(trimmed)) {
    return undefined;
  }
  try {
    const url = new URL(trimmed);
    return url.hostname && (url.protocol === "https:" || url.protocol === "http:")
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
