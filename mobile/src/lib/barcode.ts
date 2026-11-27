/**
 * Barcode / DataMatrix / QR parsing.
 *
 * «Честный ЗНАК» marks are GS1 DataMatrix codes like
 *   01 04601234567893 21 <serial> <GS> 91 <key> <GS> 92 <crypto>
 * where AI (01) is followed by a 14-digit GTIN. A GTIN-14 that starts with 0 is
 * the EAN-13 with a leading zero; that EAN-13 is what Open Food Facts indexes.
 *
 * This file has no imports so it can be unit-tested with plain Node.
 */

export type ParsedCode =
  | { kind: 'product'; ean: string; gtin14?: string; source: 'ean' | 'upc' | 'chestny_znak' | 'gs1_link' }
  | { kind: 'url'; url: string }
  | { kind: 'text'; text: string };

const GS = '\u001d';

/** GS1 mod-10 check digit for the digits *without* the check digit. */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

/**
 * GTIN-14 → EAN-13. If the indicator digit is 0 it is simply dropped; otherwise
 * (logistic unit) the item-level EAN-13 is rebuilt from digits 2–13 with a fresh
 * check digit, which is what retailers print on the consumer unit.
 */
export function gtin14ToEan13(gtin14: string): string | null {
  if (!/^\d{14}$/.test(gtin14)) return null;
  if (gtin14[0] === '0') return gtin14.slice(1);
  const body = gtin14.slice(1, 13);
  return body + gs1CheckDigit(body);
}

/** UPC-E (8 digits, number system 0/1) → UPC-A (12 digits). */
export function upcEToUpcA(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0];
  const d = upce.slice(1, 7);
  const check = upce[7];
  let manufacturer: string;
  let product: string;
  const last = d[5];
  if (last === '0' || last === '1' || last === '2') {
    manufacturer = d[0] + d[1] + last + '00';
    product = '00' + d[2] + d[3] + d[4];
  } else if (last === '3') {
    manufacturer = d[0] + d[1] + d[2] + '00';
    product = '000' + d[3] + d[4];
  } else if (last === '4') {
    manufacturer = d[0] + d[1] + d[2] + d[3] + '0';
    product = '0000' + d[4];
  } else {
    manufacturer = d.slice(0, 5);
    product = '0000' + last;
  }
  return ns + manufacturer + product + check;
}

/** Any retail code → EAN-13 (EAN-8 stays as is). Pass the scanner type to expand UPC-E. */
export function normalizeToEan(code: string, type = ''): string | null {
  const digits = code.replace(/\D/g, '');
  if (digits.length === 8) {
    if (type.toLowerCase().includes('upc_e')) {
      const upcA = upcEToUpcA(digits);
      return upcA && isValidGtin(upcA) ? '0' + upcA : null;
    }
    return isValidGtin(digits) ? digits : null;
  }
  if (digits.length === 12) return isValidGtin(digits) ? '0' + digits : null;
  if (digits.length === 13) return isValidGtin(digits) ? digits : null;
  if (digits.length === 14) return isValidGtin(digits) ? gtin14ToEan13(digits) : null;
  return null;
}

/**
 * Extract the GTIN from a GS1 element string (Честный ЗНАК DataMatrix).
 * Accepts raw strings with FNC1/GS separators, a "]d2"/"]C1"/"]Q3" symbology
 * prefix, or the human-readable "(01)…(21)…" form.
 */
export function extractGtinFromGs1(raw: string): string | null {
  let s = raw.trim();
  s = s.replace(/^\][A-Za-z]\d/, ''); // symbology identifier
  s = s.replace(/^[\u001dè~]+/, ''); // leading FNC1 / GS
  const readable = s.match(/\(01\)\s*(\d{14})/);
  if (readable) return readable[1];
  if (s.startsWith('01') && /^\d{14}$/.test(s.slice(2, 16))) return s.slice(2, 16);
  // Some scanners put another AI first; look for 01 after a GS separator.
  const idx = s.indexOf(GS + '01');
  if (idx !== -1 && /^\d{14}$/.test(s.slice(idx + 3, idx + 17))) return s.slice(idx + 3, idx + 17);
  return null;
}

/** Main entry: turn whatever the camera read into something actionable. */
export function parseScannedCode(data: string, type?: string): ParsedCode {
  const raw = (data ?? '').trim();
  const t = (type ?? '').toLowerCase();

  // Plain linear barcodes.
  if (/^\d{8,14}$/.test(raw)) {
    const ean = normalizeToEan(raw, t);
    if (ean) return { kind: 'product', ean, source: raw.length === 12 || t.includes('upc') ? 'upc' : 'ean' };
  }

  // GS1 Digital Link in a QR: https://…/01/04601234567893/21/…
  const link = raw.match(/^https?:\/\/[^\s]*\/01\/(\d{14})/i);
  if (link) {
    const ean = gtin14ToEan13(link[1]);
    if (ean) return { kind: 'product', ean, gtin14: link[1], source: 'gs1_link' };
  }

  // Честный ЗНАК / GS1 DataMatrix.
  const gtin = extractGtinFromGs1(raw);
  if (gtin && isValidGtin(gtin)) {
    const ean = gtin14ToEan13(gtin);
    if (ean) return { kind: 'product', ean, gtin14: gtin, source: 'chestny_znak' };
  }

  if (/^https?:\/\//i.test(raw)) return { kind: 'url', url: raw };
  return { kind: 'text', text: raw };
}
