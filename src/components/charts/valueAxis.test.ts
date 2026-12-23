import { describe, expect, it } from 'vitest';
import { PACE_STEPS, valueAxis, valuesOf } from './valueAxis';

describe('κάθετος άξονας', () => {
  it.each([
    [[74.5, 76.3], [74.5, 75, 75.5, 76, 76.5]],
    [[90, 102], [90, 95, 100, 105]],
    [[0, 3], [0, 1, 2, 3]],
    [[7000, 10986, 0], [0, 5000, 10000, 15000]],
    [[81.8, 82.1], [81.5, 82, 82.5]],
    [[42, 187], [0, 50, 100, 150, 200]],
  ])('%j γίνεται %j', (values, ticks) => {
    expect(valueAxis(values).ticks).toEqual(ticks);
  });

  it('κάθε σημείο χωρά, με το πολύ πέντε αριθμούς', () => {
    for (let i = 1; i < 400; i++) {
      const low = (i * 7.3) % 211;
      const high = low + ((i * 13.7) % 97);
      const { ticks, domain } = valueAxis([low, high]);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(domain[0]).toBeLessThanOrEqual(low);
      expect(domain[1]).toBeGreaterThanOrEqual(high);
    }
  });

  it('μία μόνο τιμή κάθεται στη μέση, ποτέ κάτω από το μηδέν', () => {
    expect(valueAxis([80, 80]).ticks).toEqual([79.5, 80, 80.5]);
    expect(valueAxis([0]).ticks).toEqual([0, 0.5]);
  });

  it('ο ρυθμός πάει σε λεπτά', () => {
    expect(valueAxis([289, 334], { steps: PACE_STEPS }).ticks).toEqual([285, 300, 315, 330, 345]);
  });

  it('μετρά μόνο ό,τι υπάρχει', () => {
    expect(valuesOf([{ kg: 1 }, { kg: null }, {}, { kg: 0 }], 'kg')).toEqual([1, 0]);
  });
});
