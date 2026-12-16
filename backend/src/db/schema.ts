import {
  pgTable,
  serial,
  varchar,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
  index,
  primaryKey,
  customType,
} from 'drizzle-orm/pg-core';
import type {
  ImportMapping,
  ImportContactMapping,
  ImportExecuteOptions,
} from '@annumica/shared';

/**
 * `bytea` n'a pas de constructeur natif dans drizzle-orm 0.30. On le déclare
 * ici plutôt que de stocker du base64 en TEXT (comme `app_settings.logo_data`)
 * : un XLSX de 20 Mio pèserait ~27 Mio encodé, et le fichier est relu
 * intégralement à chaque prévisualisation.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const countries = pgTable('countries', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 5 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  flag: varchar('flag', { length: 10 }).notNull(),
});

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 255 }).notNull().unique(),
  label: varchar('label', { length: 255 }).notNull(),
  description: text('description'),
  icon: varchar('icon', { length: 100 }),
  color: varchar('color', { length: 50 }),
  order: integer('order').notNull().default(0),
  visible: boolean('visible').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fieldDefinitions = pgTable(
  'field_definitions',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    label: varchar('label', { length: 255 }).notNull(),
    type: varchar('type', { length: 50 }).notNull(),
    required: boolean('required').notNull().default(false),
    // `unique` est un mot réservé SQL — la colonne s'appelle `is_unique`.
    // Contrainte purement applicative : toutes les valeurs vivent dans
    // `entry_values.value`, un index UNIQUE SQL y porterait sur la mauvaise
    // granularité (il faudrait (field_id, value) partiel, illisible et
    // impossible à activer/désactiver depuis l'UI d'administration).
    unique: boolean('is_unique').notNull().default(false),
    placeholder: varchar('placeholder', { length: 500 }),
    options: jsonb('options').$type<string[]>(),
    order: integer('order').notNull().default(0),
    visible: boolean('visible').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    categoryIdx: index('idx_field_category').on(table.categoryId),
  })
);

export const entries = pgTable(
  'entries',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    createdBy: varchar('created_by', { length: 255 }).notNull(),
    /**
     * Import qui a cree cette entree, `null` pour une saisie manuelle.
     *
     * Sert a deux choses : tracer l'origine d'une entree, et surtout permettre
     * l'annulation complete d'un import (`DELETE ... WHERE import_job_id = ?`).
     * Sans cette colonne, un rollback dependrait d'une liste d'identifiants
     * gardee en memoire par le processus — perdue au premier redemarrage de pod.
     * `ON DELETE SET NULL` : purger l'historique des jobs ne doit jamais
     * emporter les donnees metier.
     */
    importJobId: varchar('import_job_id', { length: 40 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    entryCategoryIdx: index('idx_entry_category').on(table.categoryId),
    entryImportJobIdx: index('idx_entry_import_job').on(table.importJobId),
  })
);

export const entryValues = pgTable(
  'entry_values',
  {
    id: serial('id').primaryKey(),
    entryId: integer('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    fieldId: integer('field_id')
      .notNull()
      .references(() => fieldDefinitions.id, { onDelete: 'cascade' }),
    value: text('value').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    entryFieldIdx: index('idx_entry_field').on(table.entryId, table.fieldId),
    entryIdx: index('idx_entry_id').on(table.entryId),
    fieldIdx: index('idx_field_id').on(table.fieldId),
  })
);

export const entryContacts = pgTable(
  'entry_contacts',
  {
    id: serial('id').primaryKey(),
    entryId: integer('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 20 }).notNull(), // 'phone' | 'email'
    // 'professionnel' | 'personnel' | 'autre' | 'urgent' | 'pnia'
    label: varchar('label', { length: 50 }).notNull(),
    /**
     * Mot-cle libre saisi par l'utilisateur pour le type `autre`
     * (« Astreinte », « Standard »…). NULL pour tous les autres types, ou le
     * `label` porte deja le sens. Nullable : les lignes anterieures a cette
     * colonne restent valides telles quelles.
     */
    keyword: varchar('keyword', { length: 100 }),
    value: varchar('value', { length: 500 }).notNull(),
    order: integer('order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    contactEntryIdx: index('idx_contact_entry').on(table.entryId),
  })
);

/**
 * Fichier déposé par `POST /api/imports/upload`, en attente de mapping.
 *
 * Le contenu est stocké en base et non sur disque volontairement : sous k3s le
 * backend tourne en plusieurs réplicas derrière un Service, et rien ne garantit
 * que `/preview` et `/execute` atterrissent sur le même pod. Un fichier
 * temporaire local rendrait le flux non déterministe. Le nettoyage se fait par
 * `expiresAt` (voir `purgeExpiredFiles`).
 */
export const importFiles = pgTable(
  'import_files',
  {
    id: varchar('id', { length: 40 }).primaryKey(),
    filename: varchar('filename', { length: 500 }).notNull(),
    format: varchar('format', { length: 10 }).notNull(), // 'csv' | 'xlsx'
    mimeType: varchar('mime_type', { length: 200 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** SHA-256 hexadécimal — journalisé, et utile pour tracer un doublon d'upload. */
    checksum: varchar('checksum', { length: 64 }).notNull(),
    content: bytea('content').notNull(),
    /** En-têtes détectés, mémorisés pour éviter de re-parser à chaque preview. */
    columns: jsonb('columns').$type<string[]>().notNull(),
    rowCount: integer('row_count').notNull(),
    delimiter: varchar('delimiter', { length: 4 }),
    sheetName: varchar('sheet_name', { length: 255 }),
    createdBy: varchar('created_by', { length: 255 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => ({
    expiresIdx: index('idx_import_file_expires').on(table.expiresAt),
  })
);

export const importJobs = pgTable(
  'import_jobs',
  {
    id: varchar('id', { length: 40 }).primaryKey(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    /**
     * Pas de FK vers `import_files` : le fichier temporaire est purgé bien
     * avant le job, qui doit rester consultable comme trace d'audit.
     */
    fileId: varchar('file_id', { length: 40 }).notNull(),
    filename: varchar('filename', { length: 500 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('PENDING'),
    mapping: jsonb('mapping').$type<ImportMapping>().notNull(),
    /**
     * Colonnes visant le panneau Coordonnees (`entry_contacts`) plutot qu'un
     * champ dynamique. Colonne distincte de `mapping` : les deux cibles n'ont
     * ni la meme forme de valeur ni les memes regles (une coordonnee peut etre
     * visee par plusieurs colonnes, un champ non).
     */
    contactMapping: jsonb('contact_mapping').$type<ImportContactMapping>().notNull().default({}),
    options: jsonb('options').$type<ImportExecuteOptions>().notNull(),
    totalRows: integer('total_rows').notNull().default(0),
    processedRows: integer('processed_rows').notNull().default(0),
    importedRows: integer('imported_rows').notNull().default(0),
    skippedRows: integer('skipped_rows').notNull().default(0),
    errorRows: integer('error_rows').notNull().default(0),
    error: text('error'),
    /**
     * Drapeau d'annulation coopératif. L'executor le relit entre deux lots :
     * c'est ce qui permet à un `DELETE /api/imports/:id` servi par un autre
     * réplica d'interrompre le job.
     */
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    createdBy: varchar('created_by', { length: 255 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * Touche a chaque lot. Un job RUNNING dont le heartbeat est fige signifie
     * que le pod qui l'executait a disparu : c'est le seul moyen, sans
     * orchestrateur de taches, de distinguer un import mort d'un import lent
     * tournant sur un autre replica. Voir `reclaimStaleJobs`.
     */
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  },
  (table) => ({
    jobCategoryIdx: index('idx_import_job_category').on(table.categoryId),
    jobStatusIdx: index('idx_import_job_status').on(table.status),
    jobCreatedIdx: index('idx_import_job_created').on(table.createdAt),
  })
);

export const importJobErrors = pgTable(
  'import_job_errors',
  {
    id: serial('id').primaryKey(),
    jobId: varchar('job_id', { length: 40 })
      .notNull()
      .references(() => importJobs.id, { onDelete: 'cascade' }),
    /** Numéro de ligne DU FICHIER, en-tête compris (donc >= 2). */
    line: integer('line').notNull(),
    /** `null` quand l'erreur porte sur la ligne entière et non sur un champ. */
    field: varchar('field', { length: 255 }),
    value: text('value').notNull().default(''),
    error: text('error').notNull(),
  },
  (table) => ({
    errorJobIdx: index('idx_import_error_job').on(table.jobId, table.line),
  })
);

/**
 * Perimetre de categories accorde a un compte porteur du role
 * `annumica-user` (voir `isCategoryScoped` dans le paquet partage).
 *
 * Pas de cle etrangere sur `user_id` : les comptes vivent dans l'IdP, pas
 * dans Postgres. La contrepartie est qu'une suppression d'utilisateur cote
 * Keycloak laisse des lignes orphelines ici — inoffensives (elles ne sont
 * lues que par `sub`, qui ne sera jamais reattribue) et reecrites si le meme
 * identifiant reapparait.
 *
 * `category_id` en revanche cascade : retirer une categorie doit retirer les
 * droits qui la visent, sinon un identifiant reattribue par la sequence
 * `serial` ressusciterait un droit accorde sur une autre categorie.
 */
export const userCategoryPermissions = pgTable(
  'user_category_permissions',
  {
    /** OIDC `sub` du compte. */
    userId: varchar('user_id', { length: 255 }).notNull(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // La cle primaire composite fait office de garde-fou : un meme droit ne
    // peut pas etre accorde deux fois, meme si deux requetes concurrentes
    // ecrivent le meme perimetre.
    pk: primaryKey({ columns: [table.userId, table.categoryId] }),
    userIdx: index('idx_user_category_perm_user').on(table.userId),
  })
);

export const users = pgTable('users', {
  id: varchar('id', { length: 255 }).primaryKey(),
  email: varchar('email', { length: 255 }).notNull(),
  firstName: varchar('first_name', { length: 255 }).notNull().default(''),
  lastName: varchar('last_name', { length: 255 }).notNull().default(''),
  role: varchar('role', { length: 50 }).notNull().default('viewer'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Singleton table holding the Annumica branding settings (display name +
 * logo). We always write/read the row with `id = 1` — the integer column
 * is kept for index/PK efficiency, not as a true identifier.
 *
 * The logo is stored as a base64-encoded string in a TEXT column so the
 * settings stay self-contained and there is no filesystem to manage in
 * dev. A 1 MiB binary logo lands at ~1.33 MiB encoded which Postgres
 * absorbs trivially.
 */
export const appSettings = pgTable('app_settings', {
  id: integer('id').primaryKey().notNull(),
  displayName: varchar('display_name', { length: 255 }).notNull().default('Annumica'),
  /**
   * Niveau de protection affiche en bandeau (`ProtectionLevel` du paquet
   * partage). Stocke en `varchar` et non en enum Postgres : ajouter un niveau
   * ne doit pas demander une migration de type, et la valeur est de toute
   * facon renormalisee a la lecture (`toProtectionLevel`).
   */
  protectionLevel: varchar('protection_level', { length: 40 })
    .notNull()
    .default('NON_PROTEGE'),
  logoData: text('logo_data'),
  logoMimeType: varchar('logo_mime_type', { length: 100 }),
  logoUpdatedAt: timestamp('logo_updated_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
