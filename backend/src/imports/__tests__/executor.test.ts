import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FieldDefinition,
  ImportContactMapping,
  ImportContactValue,
  ImportJob,
  ImportRowError,
} from '@annumica/shared';
import { IMPORT_MAX_STORED_ERRORS } from '@annumica/shared';
import { makeField } from './fixtures.js';

/**
 * Tests d'integration de l'executor : tout le pipeline reel (parseur, mapping,
 * schema Zod, decoupage en lots) tourne, seul l'acces base est simule.
 *
 * C'est le niveau ou se verifient les comportements qu'aucun test unitaire ne
 * couvre : la taille effective des lots, la politique sur les doublons, le
 * rollback, l'annulation cooperative et le plafonnement des erreurs stockees.
 */

interface FakeState {
  fileContent: Buffer;
  fields: FieldDefinition[];
  job: ImportJob;
  mapping: Record<string, number>;
  contactMapping: ImportContactMapping;
  options: Record<string, unknown>;
  insertedContacts: ImportContactValue[][];
  cancelAfterCalls: number;
  cancelCalls: number;
  insertedBatches: number[];
  storedErrors: ImportRowError[];
  finished: { status: string; progress: Record<string, number>; error: string | null } | null;
  rolledBack: number;
}

const state: FakeState = {} as FakeState;

function resetState(overrides: Partial<FakeState> = {}): void {
  Object.assign(state, {
    fileContent: Buffer.from(''),
    fields: [],
    job: {
      id: 'job-1',
      categoryId: 1,
      fileId: 'file-1',
      filename: 'donnees.csv',
      status: 'PENDING',
      totalRows: 0,
      processedRows: 0,
      importedRows: 0,
      skippedRows: 0,
      errorRows: 0,
      error: null,
      createdBy: 'user-1',
      createdAt: '2026-08-14T00:00:00.000Z',
      startedAt: null,
      finishedAt: null,
    } satisfies ImportJob,
    mapping: {},
    contactMapping: {},
    options: {},
    cancelAfterCalls: Number.POSITIVE_INFINITY,
    cancelCalls: 0,
    insertedBatches: [],
    insertedContacts: [],
    storedErrors: [],
    finished: null,
    rolledBack: 0,
    ...overrides,
  });
}

vi.mock('../repository.js', () => ({
  getImportFile: vi.fn(async () => ({
    id: 'file-1',
    filename: 'donnees.csv',
    format: 'csv' as const,
    content: state.fileContent,
    columns: [],
    rowCount: 0,
    delimiter: ';',
    sheetName: null,
    createdBy: 'user-1',
    expiresAt: new Date(Date.now() + 3_600_000),
  })),
  loadCategoryFields: vi.fn(async () => ({
    categoryId: 1,
    categoryLabel: 'Personnel',
    fields: state.fields,
  })),
  loadCountries: vi.fn(async () => []),
  loadExistingUniqueValues: vi.fn(async () => new Map<number, Set<string>>()),
  getJobExecution: vi.fn(async () => ({
    job: state.job,
    mapping: state.mapping,
    contactMapping: state.contactMapping,
    options: state.options,
  })),
  createJob: vi.fn(async () => state.job),
  markJobRunning: vi.fn(async () => undefined),
  updateJobProgress: vi.fn(async () => undefined),
  finishJob: vi.fn(async (_jobId: string, status: string, progress: Record<string, number>, error: string | null) => {
    state.finished = { status, progress: { ...progress }, error };
  }),
  isCancelRequested: vi.fn(async () => {
    state.cancelCalls += 1;
    return state.cancelCalls >= state.cancelAfterCalls;
  }),
  insertJobErrors: vi.fn(async (_jobId: string, errors: ImportRowError[]) => {
    state.storedErrors.push(...errors);
  }),
  insertEntriesBatch: vi.fn(
    async (
      _categoryId: number,
      _jobId: string,
      _createdBy: string,
      drafts: { values: Record<number, string>; contacts: ImportContactValue[] }[]
    ) => {
      state.insertedBatches.push(drafts.length);
      for (const draft of drafts) state.insertedContacts.push(draft.contacts);
      return drafts.length;
    }
  ),
  deleteJobEntries: vi.fn(async () => {
    state.rolledBack += 1;
    return state.insertedBatches.reduce((sum, size) => sum + size, 0);
  }),
}));

const { runImportJob } = await import('../executor.js');

const nom = makeField({ id: 1, name: 'nom', label: 'Nom', required: true });
const email = makeField({ id: 2, name: 'email', label: 'Email', type: 'email', unique: true });

function csv(lines: string[]): Buffer {
  return Buffer.from(['Nom;Email', ...lines].join('\n'), 'utf8');
}

beforeEach(() => {
  resetState();
  vi.clearAllMocks();
});

describe('runImportJob - cas nominal', () => {
  it('importe toutes les lignes valides et conclut en SUCCESS', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr', 'Marie;marie@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });

    await runImportJob('job-1');

    expect(state.finished).toMatchObject({
      status: 'SUCCESS',
      progress: { processedRows: 2, importedRows: 2, skippedRows: 0, errorRows: 0 },
      error: null,
    });
    expect(state.insertedBatches).toEqual([2]);
  });

  it('respecte la taille de lot configuree', async () => {
    const lignes = Array.from({ length: 25 }, (_, i) => `Nom ${i};user${i}@x.fr`);
    resetState({
      fileContent: csv(lignes),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { batchSize: 50 }, // sous IMPORT_MIN_BATCH_SIZE : ramene a 50
    });

    await runImportJob('job-1');

    // 25 lignes < taille de lot : un seul commit final.
    expect(state.insertedBatches).toEqual([25]);
    expect(state.finished?.progress.importedRows).toBe(25);
  });

  it('decoupe reellement en plusieurs lots', async () => {
    const lignes = Array.from({ length: 120 }, (_, i) => `Nom ${i};user${i}@x.fr`);
    resetState({
      fileContent: csv(lignes),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { batchSize: 50 },
    });

    await runImportJob('job-1');

    expect(state.insertedBatches).toEqual([50, 50, 20]);
    expect(state.finished?.progress.importedRows).toBe(120);
  });
});

describe('runImportJob - coordonnees', () => {
  function csvWithContacts(lines: string[]): Buffer {
    return Buffer.from(['Nom;Email;Tel pro;Mail perso', ...lines].join('\n'), 'utf8');
  }

  const contactMapping: ImportContactMapping = {
    'Tel pro': { channel: 'phone', label: 'professionnel' },
    'Mail perso': { channel: 'email', label: 'personnel' },
  };

  it('ecrit les coordonnees dans entry_contacts', async () => {
    resetState({
      fileContent: csvWithContacts(['Jean;jean@x.fr;+33 6 12 34 56 78;jean@perso.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping,
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('SUCCESS');
    expect(state.insertedContacts[0]).toEqual([
      // `keyword` reste null hors du type `autre` : c'est le libelle qui
      // porte le sens pour les autres types.
      { channel: 'phone', label: 'professionnel', value: '+33 6 12 34 56 78', keyword: null },
      { channel: 'email', label: 'personnel', value: 'jean@perso.fr', keyword: null },
    ]);
  });

  it('accepte une cellule de coordonnee vide sans rejeter la ligne', async () => {
    resetState({
      fileContent: csvWithContacts(['Jean;jean@x.fr;;']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping,
    });

    await runImportJob('job-1');

    expect(state.finished?.progress.importedRows).toBe(1);
    expect(state.insertedContacts[0]).toEqual([]);
  });

  it('rejette la ligne quand une coordonnee est invalide', async () => {
    resetState({
      fileContent: csvWithContacts(['Jean;jean@x.fr;+33 6 12 34 56 78;pas-un-email']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping,
    });

    await runImportJob('job-1');

    expect(state.finished?.progress).toMatchObject({ importedRows: 0, errorRows: 1 });
    expect(state.storedErrors[0]!.error).toMatch(/Mail perso/);
  });

  it('conserve l ordre des colonnes du fichier', async () => {
    // « Mail perso » est la 4e colonne, « Tel pro » la 3e : l'ordre des
    // contacts doit suivre le fichier, pas l'ordre des cles de l'objet.
    resetState({
      fileContent: csvWithContacts(['Jean;jean@x.fr;0102030405;j@perso.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping: {
        'Mail perso': { channel: 'email', label: 'personnel' },
        'Tel pro': { channel: 'phone', label: 'professionnel' },
      },
    });

    await runImportJob('job-1');

    expect(state.insertedContacts[0]!.map((c) => c.channel)).toEqual(['phone', 'email']);
  });

  it('importe des coordonnees meme sans aucun champ dynamique mappe au-dela du requis', async () => {
    resetState({
      fileContent: csvWithContacts(['Jean;;0102030405;']),
      fields: [nom, email],
      mapping: { Nom: 1 },
      contactMapping,
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('SUCCESS');
    expect(state.insertedContacts[0]).toEqual([
      { channel: 'phone', label: 'professionnel', value: '0102030405', keyword: null },
    ]);
  });

  it('utilise l en-tete de colonne comme mot-cle pour un numero « autre »', async () => {
    // Sans cela l'import serait le seul chemin capable d'ecrire un `autre`
    // sans mot-cle — donc une entree que le formulaire refuserait ensuite
    // d'enregistrer.
    resetState({
      fileContent: Buffer.from(
        ['Nom;Email;Astreinte', 'Jean;jean@x.fr;0612345678'].join('\n'),
        'utf8',
      ),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping: { Astreinte: { channel: 'phone', label: 'autre' } },
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('SUCCESS');
    expect(state.insertedContacts[0]).toEqual([
      { channel: 'phone', label: 'autre', value: '0612345678', keyword: 'Astreinte' },
    ]);
  });

  it('n attribue pas de mot-cle a une adresse email de type « autre »', async () => {
    // La notion n'a de sens que pour un numero : la ligne email du formulaire
    // n'offre aucun champ Mot-cle.
    resetState({
      fileContent: Buffer.from(
        ['Nom;Email;Contact divers', 'Jean;jean@x.fr;autre@x.fr'].join('\n'),
        'utf8',
      ),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      contactMapping: { 'Contact divers': { channel: 'email', label: 'autre' } },
    });

    await runImportJob('job-1');

    expect(state.insertedContacts[0]).toEqual([
      { channel: 'email', label: 'autre', value: 'autre@x.fr', keyword: null },
    ]);
  });
});

describe('runImportJob - lignes invalides', () => {
  it('journalise et ignore les lignes invalides sans interrompre le traitement', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr', ';orphelin@x.fr', 'Paul;pas-un-email', 'Marie;marie@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });

    await runImportJob('job-1');

    expect(state.finished).toMatchObject({
      status: 'SUCCESS',
      progress: { processedRows: 4, importedRows: 2, errorRows: 2, skippedRows: 0 },
    });
    expect(state.storedErrors).toHaveLength(2);
    expect(state.storedErrors.map((error) => error.line)).toEqual([3, 4]);
  });

  it('interrompt et annule tout quand skipInvalidRows vaut false', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr', 'Paul;pas-un-email', 'Marie;marie@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { batchSize: 50, skipInvalidRows: false },
    });

    await runImportJob('job-1');

    expect(state.rolledBack).toBe(1);
    expect(state.finished?.status).toBe('FAILED');
    expect(state.finished?.progress.importedRows).toBe(0);
    expect(state.finished?.error).toMatch(/ligne 3/);
  });
});

describe('runImportJob - doublons', () => {
  it('ignore les doublons et les compte separement des erreurs', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr', 'Autre Jean;jean@x.fr', 'Marie;marie@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });

    await runImportJob('job-1');

    expect(state.finished?.progress).toMatchObject({
      processedRows: 3,
      importedRows: 2,
      skippedRows: 1,
      errorRows: 0,
    });
    expect(state.storedErrors[0]!.error).toMatch(/ligne 2/);
  });

  it('echoue et annule tout quand onDuplicate vaut fail', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr', 'Autre Jean;jean@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { onDuplicate: 'fail' },
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('FAILED');
    expect(state.rolledBack).toBe(1);
  });
});

describe('runImportJob - annulation', () => {
  it('s arrete au point de controle et conserve les lignes deja ecrites', async () => {
    const lignes = Array.from({ length: 300 }, (_, i) => `Nom ${i};user${i}@x.fr`);
    resetState({
      fileContent: csv(lignes),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { batchSize: 50 },
      cancelAfterCalls: 2, // annulation demandee au 2e point de controle
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('CANCELLED');
    expect(state.finished?.progress.importedRows).toBe(100);
    expect(state.finished?.error).toMatch(/conservees/);
    expect(state.rolledBack).toBe(0);
  });

  it('reste annulable meme si aucune ligne n est valide', async () => {
    // Sans point de controle sur les lignes traitees (et non ecrites), un
    // fichier integralement invalide ignorerait la demande d'annulation.
    const lignes = Array.from({ length: 300 }, (_, i) => `;user${i}@x.fr`);
    resetState({
      fileContent: csv(lignes),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
      options: { batchSize: 50 },
      cancelAfterCalls: 1,
    });

    await runImportJob('job-1');

    expect(state.finished?.status).toBe('CANCELLED');
    expect(state.finished?.progress.processedRows).toBe(50);
  });
});

describe('runImportJob - garde-fous', () => {
  it('plafonne le nombre d erreurs persistees', async () => {
    const total = IMPORT_MAX_STORED_ERRORS + 500;
    const lignes = Array.from({ length: total }, (_, i) => `;user${i}@x.fr`);
    resetState({
      fileContent: csv(lignes),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });

    await runImportJob('job-1');

    expect(state.finished?.progress.errorRows).toBe(total);
    expect(state.storedErrors).toHaveLength(IMPORT_MAX_STORED_ERRORS);
  });

  it('refuse de rejouer un job qui n est plus PENDING', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });
    state.job = { ...state.job, status: 'SUCCESS' };

    await runImportJob('job-1');

    expect(state.finished).toBeNull();
    expect(state.insertedBatches).toEqual([]);
  });

  it('transcrit une panne base en job FAILED plutot que de laisser fuir l exception', async () => {
    resetState({
      fileContent: csv(['Jean;jean@x.fr']),
      fields: [nom, email],
      mapping: { Nom: 1, Email: 2 },
    });
    const repository = await import('../repository.js');
    vi.mocked(repository.insertEntriesBatch).mockRejectedValueOnce(
      new Error('connection terminated unexpectedly')
    );

    // La promesse doit se resoudre : l'appelant (`startImportJob`) la detache,
    // un rejet non gere ferait tomber le process sous Node 20.
    await expect(runImportJob('job-1')).resolves.toBeUndefined();
    expect(state.finished?.status).toBe('FAILED');
    expect(state.finished?.error).toMatch(/connection terminated/);
  });
});
