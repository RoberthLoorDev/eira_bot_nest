import { capitalizeFirstLetter, matchCategoryByName } from './text.util';

describe('text.util', () => {
  it('should capitalize the first letter while preserving the rest', () => {
    expect(capitalizeFirstLetter('gastos hormiga')).toBe('Gastos hormiga');
    expect(capitalizeFirstLetter('  bebida Powerade azul  ')).toBe(
      'Bebida Powerade azul',
    );
    expect(capitalizeFirstLetter('')).toBe('');
  });

  it('should match categories ignoring case, accents, and trailing plurals', () => {
    const categories = [
      { id: '1', name: 'Gastos hormiga' },
      { id: '2', name: 'Tecnología' },
      { id: '3', name: 'Videojuegos' },
    ];

    expect(matchCategoryByName(categories, 'Gastos hormigas')?.id).toBe('1');
    expect(matchCategoryByName(categories, 'gasto hormiga')?.id).toBe('1');
    expect(matchCategoryByName(categories, 'tecnologia')?.id).toBe('2');
    expect(matchCategoryByName(categories, 'videojuego')?.id).toBe('3');
    expect(matchCategoryByName(categories, 'Ropa Navidad')).toBeUndefined();
  });
});
