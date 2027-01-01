/** Minimal Markdown block parser aligned with the Android MarkdownText
 * support surface: headings, lists, blockquotes, fenced code, tables and
 * paragraphs. HTML is never executed; markup renders as plain text and
 * only https links keep their label (the URL is shown, not auto-opened). */
export interface MarkdownBlock {
  kind: string; // heading | paragraph | bullet | ordered | quote | code | table
  text: string;
  level?: number;
}

export function inlineText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(?<![A-Za-z0-9])__([^_]+)__(?![A-Za-z0-9])/g, '$1')
    .replace(/(?<![A-Za-z0-9*])\*([^\s*][^*]*?[^\s*]|[^\s*])\*(?![A-Za-z0-9*])/g, '$1')
    .replace(/(?<![A-Za-z0-9_])_([^\s_][^_]*?[^\s_]|[^\s_])_(?![A-Za-z0-9_])/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = (source ?? '').split('\n');
  let paragraph: string[] = [];
  let code: string[] | null = null;
  const flush = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', text: inlineText(paragraph.join('\n')) });
      paragraph = [];
    }
  };
  for (const line of lines) {
    if (code !== null) {
      if (/^```/.test(line)) {
        blocks.push({ kind: 'code', text: code.join('\n') });
        code = null;
      } else code.push(line);
      continue;
    }
    if (/^```/.test(line)) { flush(); code = []; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', text: inlineText(heading[2]), level: heading[1].length });
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) { flush(); blocks.push({ kind: 'quote', text: inlineText(quote[1]) }); continue; }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet) { flush(); blocks.push({ kind: 'bullet', text: inlineText(bullet[1]) }); continue; }
    const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (ordered) { flush(); blocks.push({ kind: 'ordered', text: ordered[1] + '. ' + inlineText(ordered[2]) }); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue; // separator row
      flush();
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((cell: string) => inlineText(cell.trim()));
      blocks.push({ kind: 'table', text: cells.join('  ·  ') });
      continue;
    }
    if (line.trim() === '') { flush(); continue; }
    paragraph.push(line);
  }
  if (code !== null) blocks.push({ kind: 'code', text: code.join('\n') });
  flush();
  return blocks;
}
