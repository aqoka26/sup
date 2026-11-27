import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  gs1CheckDigit,
  gtin14ToEan13,
  isValidGtin,
  parseScannedCode,
  upcEToUpcA,
  extractGtinFromGs1,
} from '../src/lib/barcode.ts';
import { bmr, tdee, targetMacros, bmi, scaleMacros, estimateOneRm, tonnage } from '../src/lib/nutrition.ts';

test('GS1 check digit', () => {
  assert.equal(gs1CheckDigit('460123456789'), 3);
  assert.ok(isValidGtin('4601234567893'));
  assert.ok(!isValidGtin('4601234567890'));
});

test('GTIN-14 → EAN-13', () => {
  assert.equal(gtin14ToEan13('04601234567893'), '4601234567893');
  // logistic indicator digit: rebuild check digit for consumer unit
  assert.equal(gtin14ToEan13('14601234567890'), '4601234567893');
});

test('Честный ЗНАК DataMatrix with GS separators', () => {
  const raw = '0104601234567893215Ab!cDe\u001d91EE06\u001d92dGVzdHRlc3R0ZXN0dGVzdA==';
  const r = parseScannedCode(raw, 'datamatrix');
  assert.deepEqual(r, { kind: 'product', ean: '4601234567893', gtin14: '04601234567893', source: 'chestny_znak' });
});

test('Честный ЗНАК with symbology prefix and leading FNC1', () => {
  assert.equal(extractGtinFromGs1(']d2\u001d010460123456789321abc'), '04601234567893');
  assert.equal(extractGtinFromGs1('(01)04601234567893(21)abc'), '04601234567893');
});

test('plain EAN-13 / UPC-A / UPC-E', () => {
  assert.deepEqual(parseScannedCode('4601234567893', 'ean13'), { kind: 'product', ean: '4601234567893', source: 'ean' });
  assert.deepEqual(parseScannedCode('036000291452', 'upc_a'), { kind: 'product', ean: '0036000291452', source: 'upc' });
  assert.equal(upcEToUpcA('04252614'), '042100005264');
  const e = parseScannedCode('04252614', 'upc_e');
  assert.equal(e.kind === 'product' && e.ean, '0042100005264');
});

test('GS1 Digital Link QR and plain URLs', () => {
  const r = parseScannedCode('https://id.gs1.org/01/04601234567893/21/xyz', 'qr');
  assert.equal(r.kind === 'product' && r.ean, '4601234567893');
  assert.equal(parseScannedCode('https://example.com/menu', 'qr').kind, 'url');
  assert.equal(parseScannedCode('hello', 'qr').kind, 'text');
});

test('Mifflin–St Jeor and targets', () => {
  const b = bmr('male', 80, 180, 30);
  assert.equal(b, 1780);
  const t = tdee(b, 'moderate');
  assert.equal(t, 2759);
  const cut = targetMacros(t, 80, 'cut');
  assert.equal(cut.calories, 2276);
  assert.equal(cut.protein, 160);
  const bulk = targetMacros(t, 80, 'bulk');
  assert.equal(bulk.calories, 3059);
  const kcal = bulk.protein * 4 + bulk.fats * 9 + bulk.carbs * 4;
  assert.ok(Math.abs(kcal - bulk.calories) < 6);
  assert.equal(bmr('female', 60, 165, 25), 1345);
});

test('BMI, scaling, 1RM, tonnage', () => {
  assert.equal(bmi(80, 180), 24.7);
  assert.deepEqual(scaleMacros({ calories: 350, protein: 12.6, fats: 3.3, carbs: 68 }, 150), {
    calories: 525, protein: 18.9, fats: 5, carbs: 102,
  });
  assert.equal(estimateOneRm(100, 5), 116.7);
  assert.equal(tonnage([{ weight: 60, reps: 10, done: true }, { weight: 60, reps: 8, done: false }]), 600);
});
