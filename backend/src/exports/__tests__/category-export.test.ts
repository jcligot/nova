import { describe, expect, it } from 'vitest';
import {
  PDF_MAX_ROWS,
  buildCategoryCsv,
  exportFilename,
  exportHeader,
  formatFieldValue,
  type CategoryExportData,
} from '../category-export.js';

function makeField(id: number, label: string, type: string) {
  return {
    id,
    categoryId: 1,
    name: label.toLowerCase(),
    label,
    type,
    required: false,
    unique: false,
    placeholder: null,
    options: null,
    order: id,
    visible: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };
}

function makeData(rows: CategoryExportData['rows']): CategoryExportData {
  return {
    category: {
      id: 1,
      name: 'armateurs',
      label: 'Armateurs & Cie',
      description: null,
      icon: null,
      color: null,
      order: 0,
      visible: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
    fields: [makeField(1, 'Nom', 'text'), makeField(2, 'Actif', 'boolean')],
    rows,
    generatedAt: new Date('2026-09-08T10:00:00Z'),
    generatedBy: 'admin',
  };
}

describe('formatFieldValue', () => {
  it('renders booleans the way the UI does', () => {
    // L'export ne doit pas exposer les conventions de stockage : `true` est un
    // détail interne, il n'a rien à faire dans un fichier remis à un tiers.
    expect(formatFieldValue({ type: 'boolean' }, 'true')).toBe('Oui');
    expect(formatFieldValue({ type: 'boolean' }, 'false')).toBe('Non');
  });

  it('unpacks the pavillon code/label pair', () => {
    expect(formatFieldValue({ type: 'pavillon' }, 'fr|France')).toBe('France (FR)');
  });

  it('leaves a malformed pavillon untouched rather than losing it', () => {
    expect(formatFieldValue({ type: 'pavillon' }, 'France')).toBe('France');
  });

  it('returns an empty string for a missing value', () => {
    expect(formatFieldValue({ type: 'text' }, undefined)).toBe('');
    expect(formatFieldValue({ type: 'text' }, '')).toBe('');
  });
});

describe('exportHeader', () => {
  it('appends the contacts column after the visible fields', () => {
    expect(exportHeader(makeData([]))).toEqual(['Nom', 'Actif', 'Coordonnées']);
  });
});

describe('buildCategoryCsv', () => {
  it('emits a BOM and CRLF line endings for Excel FR', () => {
    const csv = buildCategoryCsv(makeData([{ values: ['Dupont', 'Oui'], contacts: '' }]));
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('Nom;Actif;Coordonnées\r\n');
    expect(csv).toContain('Dupont;Oui;\r\n');
  });

  it('neutralises formula injection on the way out', () => {
    // Le danger n'existe qu'à la RÉÉMISSION : une cellule `=CMD(...)` est
    // inoffensive en base, elle devient une formule à l'ouverture dans Excel.
    const csv = buildCategoryCsv(makeData([{ values: ['=cmd|calc', 'Non'], contacts: '' }]));
    expect(csv).toContain("'=cmd|calc");
  });

  it('quotes a cell containing the delimiter or a newline', () => {
    const csv = buildCategoryCsv(
      makeData([{ values: ['Martin; Jean', 'Oui'], contacts: 'pro : a@b.c\nperso : d@e.f' }]),
    );
    expect(csv).toContain('"Martin; Jean"');
    expect(csv).toContain('"pro : a@b.c\nperso : d@e.f"');
  });

  it('exports every row — the CSV is never truncated', () => {
    const rows = Array.from({ length: PDF_MAX_ROWS + 50 }, (_, i) => ({
      values: [`entrée ${i}`, 'Oui'],
      contacts: '',
    }));
    const csv = buildCategoryCsv(makeData(rows));
    // en-tête + toutes les lignes
    expect(csv.trimEnd().split('\r\n')).toHaveLength(rows.length + 1);
  });
});

describe('exportFilename', () => {
  it('produces an ASCII-safe, dated name', () => {
    expect(exportFilename(makeData([]), 'csv')).toBe('annumica-armateurs-cie-2026-09-08.csv');
    expect(exportFilename(makeData([]), 'pdf')).toBe('annumica-armateurs-cie-2026-09-08.pdf');
  });

  it('strips accents and punctuation that would break Content-Disposition', () => {
    const data = makeData([]);
    data.category.label = 'Équipages « spéciaux » / 2026';
    expect(exportFilename(data, 'csv')).toBe('annumica-equipages-speciaux-2026-2026-09-08.csv');
  });

  it('falls back to a default slug when the label yields nothing', () => {
    const data = makeData([]);
    data.category.label = '«»';
    expect(exportFilename(data, 'csv')).toBe('annumica-categorie-2026-09-08.csv');
  });
});
