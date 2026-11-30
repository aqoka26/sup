/** Событие Server-Sent Events: имя и разобранный JSON из строк data:. */
export interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * Инкрементальный разбор SSE: фрагменты текста приходят в произвольных местах,
 * событие завершается пустой строкой. Переводы строк CRLF нормализуются.
 */
export class SseParser {
  private buf = '';

  push(text: string): SseEvent[] {
    this.buf += text.replace(/\r\n?/g, '\n');
    const out: SseEvent[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\n\n')) >= 0) {
      const ev = parseBlock(this.buf.slice(0, idx));
      this.buf = this.buf.slice(idx + 2);
      if (ev) out.push(ev);
    }
    return out;
  }

  /** Остаток после закрытия потока (последнее событие без пустой строки в конце). */
  flush(): SseEvent[] {
    const ev = parseBlock(this.buf);
    this.buf = '';
    return ev ? [ev] : [];
  }
}

function parseBlock(block: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length) return null;
  const raw = data.join('\n');
  try {
    return { event, data: JSON.parse(raw) as unknown };
  } catch {
    return { event, data: raw };
  }
}
