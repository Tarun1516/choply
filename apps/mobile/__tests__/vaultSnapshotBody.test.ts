import { describe, it, expect } from 'vitest';
import { snapshotToBody, isVaultEncrypted } from '../lib/vaultRead';

// The shipping vault migration seals the FULL snapshot (recipe row +
// ingredients + steps + versions) under one archive key. A migrated recipe
// therefore decrypts to a snapshot, not to a body — without this mapping every
// migrated recipe rendered as an empty shell (the P0-7-class bug the vault
// read path is supposed to prevent).

describe('snapshotToBody', () => {
  it('maps a Postgres-shaped snapshot into a renderable body', () => {
    const body = snapshotToBody({
      recipe: {
        title: 'Palak Paneer',
        servings: '4',
        cuisine: 'north indian',
        course: 'dinner',
        prep_minutes: 15,
        cook_minutes: 25,
        body: { description: 'A classic', notes: 'Serve hot', tags: ['quick'], dietTags: ['vegetarian'] },
      },
      ingredients: [
        { name: 'Paneer', quantity: '200', unit: 'g', group_header: 'main', line_order: 1 },
        { name: 'Spinach', quantity: '300', unit: 'g', group_header: 'main', line_order: 2 },
      ],
      steps: [
        { step_order: 1, text: 'Blend the spinach', timer_seconds: 120 },
        { step_order: 2, text: 'Add paneer and simmer', timer_seconds: 600 },
      ],
      versions: [{ version: 1 }],
    });

    expect(body).not.toBeNull();
    expect(body!.title).toBe('Palak Paneer');
    expect(body!.servings).toBe(4);
    expect(body!.cuisine).toBe('north indian');
    expect(body!.prepMinutes).toBe(15);
    expect(body!.cookMinutes).toBe(25);
    expect(body!.description).toBe('A classic');
    expect(body!.notes).toBe('Serve hot');
    expect(body!.tags).toEqual(['quick']);
    expect(body!.dietTags).toEqual(['vegetarian']);
    expect(body!.ingredients).toHaveLength(2);
    expect(body!.ingredients![0]).toMatchObject({ name: 'Paneer', quantity: 200, unit: 'g', group: 'main' });
    expect(body!.steps).toHaveLength(2);
    expect(body!.steps![0]).toMatchObject({ position: 1, text: 'Blend the spinach', timerMinutes: 2 });
    expect(body!.steps![1]).toMatchObject({ position: 2, timerMinutes: 10 });
  });

  it('returns null for a shape that is not a snapshot', () => {
    expect(snapshotToBody({ title: 'plain body' })).toBeNull();
    expect(snapshotToBody(null)).toBeNull();
    expect(snapshotToBody('nope')).toBeNull();
  });

  it('preserves the versions array so a re-seal can carry history forward', () => {
    const versions = [{ version: 1, body: { a: 1 } }, { version: 2, body: { a: 2 } }];
    const body = snapshotToBody({ recipe: { title: 'x' }, ingredients: [], steps: [], versions });
    expect(body!.versions).toEqual(versions);
  });

  it('tolerates missing optional collections', () => {
    const body = snapshotToBody({ recipe: { title: 'Only a title' } });
    expect(body).not.toBeNull();
    expect(body!.title).toBe('Only a title');
    expect(body!.ingredients).toBeUndefined();
    expect(body!.steps).toBeUndefined();
  });

  it('parses a JSON-encoded tags column', () => {
    const body = snapshotToBody({ recipe: { title: 'x', body: { tags: '["one","two"]' } } });
    expect(body!.tags).toEqual(['one', 'two']);
  });
});

describe('isVaultEncrypted', () => {
  it('is true when either the flag or the ciphertext is present', () => {
    expect(isVaultEncrypted({ vaultEncrypted: true })).toBe(true);
    expect(isVaultEncrypted({ bodyCiphertextB64: 'abc' })).toBe(true);
    expect(isVaultEncrypted({})).toBe(false);
    expect(isVaultEncrypted({ vaultEncrypted: false, bodyCiphertextB64: null })).toBe(false);
  });
});
