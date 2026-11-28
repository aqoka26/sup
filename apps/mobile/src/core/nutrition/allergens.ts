import type { AllergenCode } from '@volt/types';

/** Ключевые слова свободного текста аллергий из анкеты → коды аллергенов каталога. */
const KEYWORDS: readonly [RegExp, AllergenCode][] = [
  [/глютен|пшениц|клейковин|gluten|wheat/i, 'gluten'],
  [/молок|молоч|лактоз|казеин|milk|lactose|dairy/i, 'milk'],
  [/яйц|яичн|egg/i, 'eggs'],
  [/рыб|fish/i, 'fish'],
  [/кревет|краб|ракообраз|лобстер|shrimp|crustacean/i, 'crustaceans'],
  [/моллюск|кальмар|мидии|устриц|squid|mollus/i, 'molluscs'],
  [/арахис|peanut/i, 'peanuts'],
  [/(?<!ар)орех|миндал|кешью|фундук|фисташ|nut(?!meg)/i, 'nuts'],
  [/\bсо[яиюе]\b|соев|\bsoy/i, 'soy'],
  [/кунжут|sesame/i, 'sesame'],
  [/сельдер|celery/i, 'celery'],
  [/горчиц|mustard/i, 'mustard'],
];

export function allergenCodesFromText(items: readonly string[]): AllergenCode[] {
  const out = new Set<AllergenCode>();
  for (const item of items) for (const [re, code] of KEYWORDS) if (re.test(item)) out.add(code);
  return [...out];
}

/** Аллергены продукта или блюда, совпавшие с аллергиями пользователя. */
export function matchingAllergens(
  foodAllergens: readonly AllergenCode[],
  userAllergies: readonly string[],
): AllergenCode[] {
  const mine = new Set(allergenCodesFromText(userAllergies));
  return foodAllergens.filter((a) => mine.has(a));
}
