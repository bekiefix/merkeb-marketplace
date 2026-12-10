// Checks uploaded SVG icons (shown with <img>, but also opened directly from storage).

/** A plain drawing only: no scripts, event handlers, outside links, embedded pages or entities. */
export function isSafeSvg(text: string) {
  const s = text.replace(/^\uFEFF/, "").trim();
  if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) return false;
  return !/<script|<foreignObject|<iframe|<embed|<object|<!ENTITY|<!DOCTYPE|\son[a-z]+\s*=|javascript:|data:text\/html|(?:xlink:)?href\s*=\s*["']\s*(?!#)|<use[^>]+href\s*=\s*["']\s*(?!#)|@import|url\(\s*["']?\s*(?!#)/i.test(s);
}
