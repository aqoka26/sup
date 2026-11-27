import { describe, expect, it } from 'vitest';
import {
  GS,
  Gs1ParseError,
  classifyScannedCode,
  expandUpcE,
  gtin14ToEan13,
  gtinCheckDigit,
  isValidGtin,
  normalizeBarcode,
  parseGs1,
  parseGs1Date,
} from '../src';

// Реальные валидные коды из открытых примеров спецификаций.
const EAN13 = '4006381333931';
const EAN8 = '96385074';
const UPCA = '036000291452';

describe('GTIN checksum', () => {
  it('computes check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1);
    expect(gtinCheckDigit('9638507')).toBe(4);
    expect(gtinCheckDigit('03600029145')).toBe(2);
  });
  it('validates length and checksum', () => {
    expect(isValidGtin(EAN13)).toBe(true);
    expect(isValidGtin(EAN8)).toBe(true);
    expect(isValidGtin(UPCA)).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('40063813339a1')).toBe(false);
  });
});

describe('barcode normalization', () => {
  it('UPC-A → EAN-13 lookup with leading zero', () => {
    expect(normalizeBarcode(UPCA)).toEqual({
      lookupCode: `0${UPCA}`,
      gtin14: `00${UPCA}`,
      kind: 'upca',
    });
  });
  it('UPC-E expands to UPC-A', () => {
    expect(expandUpcE('04252614')).toBe('042100005264');
    expect(normalizeBarcode('04252614', 'upc_e')?.kind).toBe('upce');
  });
  it('EAN-8 stays EAN-8 (no significant digits lost)', () => {
    expect(normalizeBarcode(EAN8)?.lookupCode).toBe(EAN8);
  });
  it('GTIN-14 → EAN-13 only with leading zero', () => {
    expect(gtin14ToEan13(`0${EAN13}`)).toBe(EAN13);
    const withIndicator = `1${EAN13.slice(0, 12)}`;
    const valid = withIndicator + gtinCheckDigit(withIndicator);
    expect(gtin14ToEan13(valid)).toBeNull();
    expect(normalizeBarcode(valid)?.lookupCode).toBe(valid);
  });
  it('rejects invalid checksum', () => {
    expect(normalizeBarcode('4006381333932')).toBeNull();
  });
});

describe('GS1 date', () => {
  it('parses YYMMDD with DD=00 as end of month', () => {
    expect(parseGs1Date('270215', 2026)).toBe('2027-02-15');
    expect(parseGs1Date('280200', 2026)).toBe('2028-02-29');
    expect(parseGs1Date('271301', 2026)).toBeNull();
  });
  it('applies the sliding century window', () => {
    expect(parseGs1Date('990101', 2026)).toBe('1999-01-01');
  });
});

describe('GS1 parsing', () => {
  const gtin = `0${EAN13}`;
  it('parses GS-separated DataMatrix with symbology prefix', () => {
    const r = parseGs1(`]d201${gtin}21ABC123${GS}17270630${'10'}LOT42`, 2026);
    expect(r.gtin).toBe(gtin);
    expect(r.gtinValid).toBe(true);
    expect(r.ean13).toBe(EAN13);
    expect(r.serial).toBe('ABC123');
    expect(r.expiry).toBe('2027-06-30');
    expect(r.batch).toBe('LOT42');
    expect(r.ambiguous).toBe(false);
  });
  it('parses parenthesized representation', () => {
    const r = parseGs1(`(01)${gtin}(21)XYZ(10)B1`);
    expect(r.ais).toEqual({ '01': gtin, '21': 'XYZ', '10': 'B1' });
  });
  it('accepts textual <GS> separators from keyboard-wedge scanners', () => {
    expect(parseGs1(`01${gtin}21SER<GS>10L1`).serial).toBe('SER');
  });
  it('parses a Chestny ZNAK food code (01 + 21 + GS + 93)', () => {
    const r = parseGs1(`01${gtin}215'aB7cD${GS}93dGVz`);
    expect(r.serial).toBe("5'aB7cD");
    expect(r.ais['93']).toBe('dGVz');
    expect(r.looksLikeChestnyZnak).toBe(true);
  });
  it('infers serial length for Chestny ZNAK codes without separators', () => {
    const serial = 'abcdefghijklm'; // 13 символов
    const r = parseGs1(`01${gtin}21${serial}93AbCd`);
    expect(r.serial).toBe(serial);
    expect(r.ambiguous).toBe(true);
    expect(r.warnings).toContain('gs_separators_missing_serial_length_inferred');
  });
  it('flags invalid GTIN checksum instead of trusting it', () => {
    const r = parseGs1(`01${gtin.slice(0, 13)}0`);
    expect(r.gtinValid).toBe(false);
    expect(r.warnings).toContain('gtin_checksum_invalid');
  });
  it('throws on truncated data', () => {
    expect(() => parseGs1('0104006381')).toThrow(Gs1ParseError);
    expect(() => parseGs1('')).toThrow(Gs1ParseError);
  });
});

describe('scanned code classification', () => {
  it('never opens URLs, only reports host', () => {
    expect(classifyScannedCode('https://example.com/promo?x=1')).toEqual({
      kind: 'url',
      urlHost: 'example.com',
    });
  });
  it('detects product barcodes and GS1', () => {
    expect(classifyScannedCode(EAN13).kind).toBe('product_barcode');
    expect(classifyScannedCode(`]d201${'0' + EAN13}21X`).kind).toBe('gs1');
    expect(classifyScannedCode('hello').kind).toBe('text');
  });
});
