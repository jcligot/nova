import { describe, expect, it } from 'vitest';
import { ImportError } from '../errors.js';
import type { ParsedRow } from '../parser.js';
import { RowValidator, buildRowSchema } from '../validation.js';
import { lookups, makeField } from './fixtures.js';

const nom = makeField({ id: 1, name: 'nom', label: 'Nom', required: true });
const email = makeField({ id: 2, name: 'email', label: 'Email', type: 'email', unique: true });
const age = makeField({ id: 3, name: 'age', label: 'Age', type: 'number' });

const fields = [nom, email, age];
const columns = ['Nom', 'Email', 'Age'];
const mapping = { Nom: 1, Email: 2, Age: 3 };

const row = (line: number, cells: string[]): ParsedRow => ({ line, cells });

function makeValidator(existing?: Map<number, Set<string>>): RowValidator {
  return new RowValidator(fields, mapping, columns, lookups, existing);
}

describe('buildRowSchema', () => {
  it('indexe les valeurs par identifiant de champ', () => {
    const schema = buildRowSchema(fields, lookups);
    const parsed = schema.safeParse({ '1': 'Jean', '2': 'J@X.FR', '3': '42' });
    expect(parsed.success && parsed.data).toEqual({ '1': 'Jean', '2': 'j@x.fr', '3': '42' });
  });

  it('rattache chaque erreur au champ concerne', () => {
    const schema = buildRowSchema(fields, lookups);
    const parsed = schema.safeParse({ '1': '', '2': 'abc@', '3': 'x' });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((issue) => issue.path[0]).sort()).toEqual(['1', '2', '3']);
  });
});

describe('RowValidator', () => {
  it('valide et coerce une ligne correcte', () => {
    const result = makeValidator().validate(row(2, ['Jean', 'Jean@X.FR', '1 234']));
    expect(result.errors).toEqual([]);
    expect(result.values).toEqual({ 1: 'Jean', 2: 'jean@x.fr', 3: '1234' });
  });

  it('exige les champs obligatoires', () => {
    const result = makeValidator().validate(row(3, ['', 'a@b.fr', '1']));
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 3, field: 'nom' });
    expect(result.errors[0]!.error).toMatch(/requis/);
  });

  it('accepte une valeur vide sur un champ facultatif', () => {
    const result = makeValidator().validate(row(4, ['Jean', 'a@b.fr', '']));
    expect(result.errors).toEqual([]);
    expect(result.values[3]).toBe('');
  });

  it('produit le format d erreur du cahier des charges', () => {
    const result = makeValidator().validate(row(12, ['Jean', 'abc@', '']));
    expect(result.errors[0]).toEqual({
      line: 12,
      field: 'email',
      value: 'abc@',
      error: expect.stringContaining('email invalide'),
    });
  });

  it('collecte toutes les erreurs d une ligne, pas seulement la premiere', () => {
    const result = makeValidator().validate(row(5, ['', 'abc@', 'douze']));
    expect(result.errors).toHaveLength(3);
  });

  it('detecte un doublon a l interieur du fichier', () => {
    const validator = makeValidator();
    validator.validate(row(2, ['Jean', 'a@b.fr', '']));
    const result = validator.validate(row(7, ['Marie', 'a@b.fr', '']));
    expect(result.duplicate).toBe(true);
    expect(result.errors[0]!.error).toMatch(/ligne 2/);
  });

  it('detecte un doublon deja present en base', () => {
    const existing = new Map([[2, new Set(['a@b.fr'])]]);
    const result = makeValidator(existing).validate(row(2, ['Jean', 'A@B.FR', '']));
    expect(result.duplicate).toBe(true);
    expect(result.errors[0]!.error).toMatch(/existe deja/);
  });

  it('ne traite pas deux valeurs vides comme un doublon', () => {
    const sansRequis = [makeField({ id: 2, name: 'email', type: 'email', unique: true })];
    const validator = new RowValidator(sansRequis, { Email: 2 }, ['Email'], lookups);
    expect(validator.validate(row(2, [''])).errors).toEqual([]);
    expect(validator.validate(row(3, [''])).errors).toEqual([]);
  });

  it('prend en compte les valeurs marquees comme persistees', () => {
    const validator = makeValidator();
    validator.markPersisted({ 2: 'z@z.fr' });
    const result = validator.validate(row(2, ['Jean', 'z@z.fr', '']));
    expect(result.duplicate).toBe(true);
  });

  it('ignore les colonnes non mappees', () => {
    const validator = new RowValidator(fields, { Nom: 1 }, columns, lookups);
    const result = validator.validate(row(2, ['Jean', 'pas-un-email', 'pas-un-nombre']));
    expect(result.errors).toEqual([]);
    expect(result.values).toEqual({ 1: 'Jean' });
  });

  it('refuse de demarrer sur un select sans options plutot que d echouer 10 000 fois', () => {
    const casse = [makeField({ id: 9, name: 'service', type: 'select', options: [] })];
    expect(() => new RowValidator(casse, { Service: 9 }, ['Service'], lookups)).toThrow(ImportError);
  });
});

describe('RowValidator - mot-cle des coordonnees', () => {
  const colonnes = ['Nom', 'Tel Astreinte'];

  function validatorAvec(target: Record<string, unknown>): RowValidator {
    return new RowValidator([nom], { Nom: 1 }, colonnes, lookups, new Map(), {
      'Tel Astreinte': target,
    } as never);
  }

  it('utilise le mot-cle porte par la cible', () => {
    const result = validatorAvec({
      channel: 'phone',
      label: 'autre',
      keyword: 'Astreinte',
    }).validate(row(2, ['Jean', '06 12 34 56 78']));

    expect(result.errors).toEqual([]);
    expect(result.contacts).toEqual([
      { channel: 'phone', label: 'autre', keyword: 'Astreinte', value: '06 12 34 56 78' },
    ]);
  });

  it('retombe sur l en-tete complet quand la cible n en porte pas', () => {
    // Forme des `contact_mapping` enregistres avant l'ajout du mot-cle : ils
    // doivent produire exactement ce qu'ils produisaient.
    const result = validatorAvec({ channel: 'phone', label: 'autre' }).validate(
      row(2, ['Jean', '06 12 34 56 78'])
    );

    expect(result.contacts[0]!.keyword).toBe('Tel Astreinte');
  });

  it('n attache aucun mot-cle a un type qui porte deja son sens', () => {
    const result = validatorAvec({
      channel: 'phone',
      label: 'professionnel',
      keyword: 'Astreinte',
    }).validate(row(2, ['Jean', '06 12 34 56 78']));

    expect(result.contacts[0]!.keyword).toBeNull();
  });
});
