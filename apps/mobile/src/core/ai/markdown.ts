/**
 * Минимальный разбор Markdown ответов тренера: заголовки, абзацы, списки, разделитель,
 * жирный, курсив и `код`. HTML и ссылки не интерпретируются — показываются как текст.
 */
export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; spans: Span[] }
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'bullet'; marker: string; depth: number; spans: Span[] }
  | { kind: 'rule' };

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'paragraph', spans: parseInline(para.join(' ')) });
    para = [];
  };
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (heading) {
      flush();
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, spans: parseInline(heading[2]!) });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ kind: 'rule' });
      continue;
    }
    const bullet = /^(\s*)([-*•+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const indent = bullet[1]!.replace(/\t/g, '  ').length;
      const marker = /\d/.test(bullet[2]!) ? bullet[2]!.replace(')', '.') : '•';
      blocks.push({
        kind: 'bullet',
        marker,
        depth: Math.min(3, Math.floor(indent / 2)),
        spans: parseInline(bullet[3]!),
      });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** Разбор выделений. Незакрытый маркер остаётся текстом (важно при потоковой печати). */
export function parseInline(src: string): Span[] {
  const out: Span[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\*(?!\s)(.+?)\*|_(?!\s)(.+?)_(?![\p{L}\d])/gu;
  let last = 0;
  for (const m of src.matchAll(re)) {
    if (m.index > last) out.push({ text: src.slice(last, m.index) });
    if (m[1] !== undefined || m[2] !== undefined) {
      for (const inner of parseInline((m[1] ?? m[2])!)) out.push({ ...inner, bold: true });
    } else if (m[3] !== undefined) out.push({ text: m[3], code: true });
    else out.push({ text: (m[4] ?? m[5])!, italic: true });
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  return out.filter((s) => s.text.length > 0);
}

/** Текст без разметки — для копирования и озвучивания. */
export function plainText(src: string): string {
  return parseMarkdown(src)
    .map((b) =>
      b.kind === 'rule'
        ? ''
        : (b.kind === 'bullet' ? `${b.marker === '•' ? '–' : b.marker} ` : '') +
          b.spans.map((s) => s.text).join(''),
    )
    .filter(Boolean)
    .join('\n');
}
