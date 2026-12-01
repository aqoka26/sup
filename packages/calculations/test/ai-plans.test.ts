import { describe, expect, it } from 'vitest';
import { availableEquipment, deviation, exerciseFits, shoppingList, sumMacros } from '../src';

describe('AI plan checks', () => {
  it('maps questionnaire equipment to catalog ids; gym means everything', () => {
    expect(availableEquipment('gym', ['Гантели'])).toBeNull();
    expect(availableEquipment('home', [])).toBeNull();
    const home = availableEquipment('home', ['Гантели', 'Турник']);
    expect([...home!].sort()).toEqual(['dumbbell', 'none', 'pull_up_bar']);
    expect(exerciseFits(['dumbbell', 'bench'], home)).toBe(false);
    expect(exerciseFits(['dumbbell'], home)).toBe(true);
    expect(exerciseFits([], home)).toBe(true);
  });

  it('sums macros, measures deviation and merges the shopping list', () => {
    expect(
      sumMacros([
        { calories: 300.4, proteinG: 20.04, fatG: 10, carbsG: 30 },
        { calories: 200.4, proteinG: 10.02, fatG: 5.55, carbsG: 0 },
      ]),
    ).toEqual({ calories: 501, proteinG: 30.1, fatG: 15.6, carbsG: 30 });
    expect(deviation(2200, 2000)).toBeCloseTo(0.1);
    expect(
      shoppingList([
        { name: 'Гречка', grams: 80 },
        { name: ' гречка ', grams: 70.4 },
        { name: 'Яйца', grams: 110 },
        { name: 'Соль', grams: 0 },
      ]),
    ).toEqual([
      { name: 'Гречка', grams: 150 },
      { name: 'Яйца', grams: 110 },
    ]);
  });
});
