import { describe, expect, it } from 'vitest';
import { figureNumbers } from '../src/lib/action-plan';

describe('figureNumbers', () => {
  it('reads the same numbers from a figure in either language', () => {
    const pairs: [string, string][] = [
      ['रु. ८ लाख', 'NPR 800,000'],
      ['रु. १० करोड', 'NPR 100 million'],
      ['८० प्रतिशत', '80%'],
      ['३.७५ प्रतिशत', '3.75%'],
      ['एक प्रतिशत विन्दु', '1 percentage point'],
      ['तीस दिनभित्र', 'Within thirty days'],
      ['एक हप्ताभित्र', 'Within one week'],
      ['२०८३ पौष १ गतेदेखि', 'From Poush 1, 2083'],
      ['मंसिर मसान्तभित्र', 'By the end of Mangsir'],
    ];
    for (const [ne, en] of pairs) expect(figureNumbers(ne)).toEqual(figureNumbers(en));
  });

  it('gives each quantity its value', () => {
    expect(figureNumbers('रु. ८ लाख')).toEqual([800_000]);
    expect(figureNumbers('NPR 100 million')).toEqual([100_000_000]);
    expect(figureNumbers('२०८३ पौष १ गतेदेखि')).toEqual([1, 2083]);
    expect(figureNumbers('मंसिर मसान्तभित्र')).toEqual([]);
  });

  it('tells a wrong rendering apart', () => {
    expect(figureNumbers('रु. ८ लाख')).not.toEqual(figureNumbers('NPR 80,000'));
    expect(figureNumbers('४५ दिन')).not.toEqual(figureNumbers('54 days'));
  });
});
