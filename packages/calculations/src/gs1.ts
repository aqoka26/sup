/**
 * Модуль GTIN/GS1: контрольные цифры, нормализация штрихкодов и разбор строк
 * GS1 (DataMatrix, GS1-128, коды маркировки «Честный ЗНАК»).
 *
 * ВАЖНО: разбор кода маркировки не является проверкой подлинности.
 * Подлинность подтверждается только официальной интеграцией с ГИС МТ.
 */

export const GS = '\u001d';

/** Контрольная цифра GTIN (алгоритм mod 10, веса 3/1 справа налево). */
export function gtinCheckDigit(bodyWithoutCheckDigit: string): number {
  if (!/^\d+$/.test(bodyWithoutCheckDigit))
    throw new RangeError('GTIN body must contain digits only');
  let sum = 0;
  const len = bodyWithoutCheckDigit.length;
  for (let i = 0; i < len; i++) {
    const digit = bodyWithoutCheckDigit.charCodeAt(len - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export const GTIN_LENGTHS = [8, 12, 13, 14] as const;

/** Проверяет длину (8/12/13/14) и контрольную цифру GTIN. */
export function isValidGtin(code: string): boolean {
  if (!/^\d+$/.test(code)) return false;
  if (!(GTIN_LENGTHS as readonly number[]).includes(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

/**
 * Разворачивает UPC-E (8 цифр: система счисления 0/1, 6 цифр, контрольная) в UPC-A (12).
 * Возвращает null при некорректном коде.
 */
export function expandUpcE(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0]!;
  const d = upce.slice(1, 7);
  const check = upce[7]!;
  const [d1, d2, d3, d4, d5, d6] = d.split('') as [string, string, string, string, string, string];
  let body: string;
  switch (d6) {
    case '0':
    case '1':
    case '2':
      body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
      break;
    case '3':
      body = `${d1}${d2}${d3}00000${d4}${d5}`;
      break;
    case '4':
      body = `${d1}${d2}${d3}${d4}00000${d5}`;
      break;
    default:
      body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  }
  const upca = `${ns}${body}${check}`;
  return isValidGtin(upca) ? upca : null;
}

/**
 * Приводит GTIN-14 к EAN-13 только при ведущем нуле (индикатор упаковки 0).
 * GTIN-14 с индикатором 1–9 обозначает групповую упаковку — его нельзя обрезать.
 */
export function gtin14ToEan13(gtin14: string): string | null {
  if (gtin14.length !== 14 || !isValidGtin(gtin14)) return null;
  if (gtin14[0] !== '0') return null;
  return gtin14.slice(1);
}

export type BarcodeKind = 'ean13' | 'ean8' | 'upca' | 'upce' | 'gtin14';

export interface NormalizedBarcode {
  /** Ключ для поиска в каталоге: EAN-13 / EAN-8 / GTIN-14 без потери значимых цифр. */
  lookupCode: string;
  /** Канонический GTIN-14 (с ведущими нулями) для хранения. */
  gtin14: string;
  kind: BarcodeKind;
}

/**
 * Нормализует линейный штрихкод. `hint` — формат, сообщённый сканером
 * (нужен для различения UPC-E и EAN-8, у которых одинаковая длина).
 */
export function normalizeBarcode(raw: string, hint?: 'upc_e' | 'ean8'): NormalizedBarcode | null {
  const code = raw.trim();
  if (!/^\d+$/.test(code)) return null;
  if (code.length === 8) {
    if (hint === 'upc_e') {
      const upca = expandUpcE(code);
      if (!upca) return null;
      return { lookupCode: `0${upca}`, gtin14: `00${upca}`, kind: 'upce' };
    }
    if (!isValidGtin(code)) return null;
    return { lookupCode: code, gtin14: code.padStart(14, '0'), kind: 'ean8' };
  }
  if (!isValidGtin(code)) return null;
  if (code.length === 12) return { lookupCode: `0${code}`, gtin14: `00${code}`, kind: 'upca' };
  if (code.length === 13) return { lookupCode: code, gtin14: `0${code}`, kind: 'ean13' };
  if (code.length === 14) {
    const ean13 = gtin14ToEan13(code);
    return { lookupCode: ean13 ?? code, gtin14: code, kind: 'gtin14' };
  }
  return null;
}

// ───────────────────────── Разбор GS1 ─────────────────────────

/** Фиксированные длины данных для AI (без учёта самого AI). */
const FIXED_LENGTH_AIS: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '11': 6,
  '12': 6,
  '13': 6,
  '15': 6,
  '16': 6,
  '17': 6,
  '20': 2,
};

/** AI переменной длины (максимальная длина данных). */
const VARIABLE_LENGTH_AIS: Record<string, number> = {
  '10': 20,
  '21': 20,
  '22': 20,
  '240': 30,
  '241': 30,
  '91': 90,
  '92': 90,
  '93': 90,
};

/** Длины AI с 4-значными кодами, начинающимися на 31–36 (вес/размеры): AI(4) + 6 цифр. */
function measureAi(s: string): string | null {
  return /^3[1-6]\d{2}/.test(s) ? s.slice(0, 4) : null;
}

const SYMBOLOGY_PREFIX = /^\](d2|C1|Q3|e0|d1|Q1)/;

export interface Gs1ParseResult {
  /** Значения по Application Identifier, например { '01': '04601234567893', '21': 'abc' }. */
  ais: Record<string, string>;
  gtin: string | null;
  gtinValid: boolean;
  ean13: string | null;
  serial: string | null;
  batch: string | null;
  /** Срок годности YYYY-MM-DD, если присутствует AI 17. */
  expiry: string | null;
  /** Код похож на маркировку «Честный ЗНАК» (01 + 21 + крипто-хвост 91/92 или 93). */
  looksLikeChestnyZnak: boolean;
  /** Разделители GS отсутствовали, длина серийного номера определена эвристически. */
  ambiguous: boolean;
  warnings: string[];
}

export class Gs1ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Gs1ParseError';
  }
}

/** Приводит разные представления FNC1/GS к символу \x1d и убирает префикс символики. */
export function cleanGs1Input(raw: string): string {
  let s = raw.trim();
  s = s.replace(SYMBOLOGY_PREFIX, '');
  // Сканеры и клавиатурные эмуляторы могут передавать GS как <GS>, \x1d, ^] или U+241D.
  s = s.replace(/<GS>|\\x1[dD]|\\u001[dD]|␝|\^\]/g, GS);
  // FNC1 в начале строки не несёт данных.
  while (s.startsWith(GS)) s = s.slice(1);
  return s;
}

/** Срок годности AI 17 (YYMMDD). DD=00 означает последний день месяца. */
export function parseGs1Date(yymmdd: string, referenceYear: number): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  // Правило скользящего окна GS1 General Specifications §7.12.
  const currentYY = referenceYear % 100;
  const century = Math.floor(referenceYear / 100) * 100;
  const diff = yy - currentYY;
  let year = century + yy;
  if (diff >= 51) year -= 100;
  else if (diff <= -50) year += 100;
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) dd = lastDay;
  if (dd > lastDay) return null;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function parseParenthesized(s: string): Record<string, string> {
  const ais: Record<string, string> = {};
  const re = /\((\d{2,4})\)([^(]*)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index !== consumed)
      throw new Gs1ParseError('Unexpected characters in parenthesized GS1 string');
    ais[m[1]!] = m[2]!.replace(new RegExp(GS, 'g'), '');
    consumed = re.lastIndex;
  }
  if (consumed !== s.length || Object.keys(ais).length === 0) {
    throw new Gs1ParseError('Malformed parenthesized GS1 string');
  }
  return ais;
}

/** Типичные хвосты «Честного ЗНАКа» после серийного номера (без разделителей GS). */
const CZ_TAIL_PATTERNS = [/^93.{4}$/, /^91.{4}92.{44}$/, /^91.{4}92.{88}$/, /^91.{4}$/];
const CZ_SERIAL_LENGTHS = [13, 6, 7, 8, 11, 20];

function parseRaw(
  s: string,
  warnings: string[],
): { ais: Record<string, string>; ambiguous: boolean } {
  const ais: Record<string, string> = {};
  let i = 0;
  let ambiguous = false;
  const hasGs = s.includes(GS);
  while (i < s.length) {
    if (s[i] === GS) {
      i += 1;
      continue;
    }
    const rest = s.slice(i);
    const two = rest.slice(0, 2);
    const three = rest.slice(0, 3);
    const measure = measureAi(rest);
    if (two in FIXED_LENGTH_AIS) {
      const len = FIXED_LENGTH_AIS[two]!;
      const value = rest.slice(2, 2 + len);
      if (value.length !== len) throw new Gs1ParseError(`AI ${two}: expected ${len} characters`);
      ais[two] = value;
      i += 2 + len;
      continue;
    }
    if (measure) {
      const value = rest.slice(4, 10);
      if (!/^\d{6}$/.test(value)) throw new Gs1ParseError(`AI ${measure}: expected 6 digits`);
      ais[measure] = value;
      i += 10;
      continue;
    }
    const ai = three in VARIABLE_LENGTH_AIS ? three : two in VARIABLE_LENGTH_AIS ? two : null;
    if (!ai) throw new Gs1ParseError(`Unknown Application Identifier at position ${i}`);
    const max = VARIABLE_LENGTH_AIS[ai]!;
    const dataStart = i + ai.length;
    const gsPos = s.indexOf(GS, dataStart);
    let end = gsPos === -1 ? s.length : gsPos;
    if (!hasGs && ai === '21') {
      // Без разделителей длина серийного номера неизвестна: пробуем форматы «Честного ЗНАКа».
      const tail = s.slice(dataStart);
      const len = CZ_SERIAL_LENGTHS.find((n) =>
        CZ_TAIL_PATTERNS.some((p) => p.test(tail.slice(n))),
      );
      if (len !== undefined) {
        end = dataStart + len;
        ambiguous = true;
        warnings.push('gs_separators_missing_serial_length_inferred');
      } else if (tail.length > max) {
        throw new Gs1ParseError('AI 21 without separators exceeds maximum length');
      }
    }
    const value = s.slice(dataStart, end);
    if (value.length === 0 || value.length > max)
      throw new Gs1ParseError(`AI ${ai}: invalid length`);
    ais[ai] = value;
    i = end;
  }
  return { ais, ambiguous };
}

/**
 * Разбирает строку GS1 в любом поддерживаемом представлении:
 * с префиксом символики (]d2, ]C1, ]Q3), с разделителями FNC1/GS,
 * в «скобочной» записи (01)…(21)…, а также без разделителей (с эвристикой).
 */
export function parseGs1(raw: string, referenceYear = new Date().getUTCFullYear()): Gs1ParseResult {
  const s = cleanGs1Input(raw);
  if (s.length === 0) throw new Gs1ParseError('Empty GS1 string');
  const warnings: string[] = [];
  let ais: Record<string, string>;
  let ambiguous = false;
  if (s.startsWith('(')) {
    ais = parseParenthesized(s);
  } else {
    ({ ais, ambiguous } = parseRaw(s, warnings));
  }
  const gtin = ais['01'] ?? null;
  const gtinValid = gtin != null && /^\d{14}$/.test(gtin) && isValidGtin(gtin);
  if (gtin && !gtinValid) warnings.push('gtin_checksum_invalid');
  const expiryRaw = ais['17'];
  const expiry = expiryRaw ? parseGs1Date(expiryRaw, referenceYear) : null;
  if (expiryRaw && !expiry) warnings.push('expiry_invalid');
  const looksLikeChestnyZnak =
    gtin != null && ais['21'] != null && (ais['91'] != null || ais['93'] != null);
  return {
    ais,
    gtin,
    gtinValid,
    ean13: gtinValid && gtin ? gtin14ToEan13(gtin) : null,
    serial: ais['21'] ?? null,
    batch: ais['10'] ?? null,
    expiry,
    looksLikeChestnyZnak,
    ambiguous,
    warnings,
  };
}

export type ScannedCodeKind = 'product_barcode' | 'gs1' | 'url' | 'text' | 'invalid';

export interface ClassifiedCode {
  kind: ScannedCodeKind;
  barcode?: NormalizedBarcode;
  gs1?: Gs1ParseResult;
  /** Для URL: только хост — приложение никогда не открывает ссылку автоматически. */
  urlHost?: string;
}

/**
 * Классифицирует результат сканирования. QR-коды с URL не открываются автоматически
 * и не исполняются — возвращается только хост для показа пользователю.
 */
export function classifyScannedCode(raw: string, scannerType?: string): ClassifiedCode {
  const value = raw.trim();
  const type = scannerType?.toLowerCase();
  if (/^\d{8,14}$/.test(value)) {
    const barcode = normalizeBarcode(value, type === 'upc_e' ? 'upc_e' : undefined);
    if (barcode) return { kind: 'product_barcode', barcode };
  }
  const cleaned = cleanGs1Input(value);
  if (/^(\(01\)|01\d{14})/.test(cleaned)) {
    try {
      return { kind: 'gs1', gs1: parseGs1(value) };
    } catch {
      return { kind: 'invalid' };
    }
  }
  const url = /^https?:\/\/(?:[^@/?#]*@)?([^/?#:]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (url) return { kind: 'url', urlHost: url[1]!.toLowerCase() };
  return value.length > 0 ? { kind: 'text' } : { kind: 'invalid' };
}
