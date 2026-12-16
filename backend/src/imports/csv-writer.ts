/**
 * Écriture CSV + neutralisation de l'injection de formules.
 *
 * Précision importante sur le modèle de menace : une valeur `=CMD(...)` stockée
 * dans `entry_values` est inoffensive tant qu'elle reste en base ou rendue par
 * React (qui échappe). Le danger n'existe qu'au moment où Annumica RÉÉMET un
 * CSV qu'un utilisateur ouvrira dans Excel / LibreOffice. L'échappement est
 * donc appliqué ici, à la sortie, et non à l'entrée — préfixer les valeurs à
 * l'import corromprait silencieusement des données légitimes (`-12`,
 * `+33 6 12 34 56 78`, `@vincent` …).
 *
 * Toute production de CSV dans le backend doit passer par `buildCsv`.
 */

/** Caractères qui font interpréter une cellule comme une formule. */
const FORMULA_PREFIXES = ['=', '+', '-', '@'];

/** Caractères de contrôle qui permettent de « décaler » l'analyse du tableur. */
const CONTROL_PREFIXES = ['\t', '\r'];

/**
 * `true` si la cellule serait interpretee comme une formule a l ouverture.
 *
 * L'ordre des deux tests n'est pas anodin : la tabulation et le retour
 * chariot appartiennent a `\s`, donc les chercher APRES avoir supprime les
 * espaces de tete ne les trouverait jamais. On teste donc le caractere brut
 * d'abord, puis les prefixes de formule sur la valeur debarrassee de ses seuls
 * espaces — qu'Excel ignore de toute facon avant d'evaluer.
 */
export function isFormulaInjection(value: string): boolean {
  if (value.length === 0) return false;
  if (CONTROL_PREFIXES.includes(value[0]!)) return true;

  const trimmed = value.replace(/^[ \u00a0\u202f]+/, '');
  if (trimmed.length === 0) return false;
  return FORMULA_PREFIXES.includes(trimmed[0]!);
}

/**
 * Neutralise une cellule en la préfixant d'une apostrophe — la convention
 * reconnue par Excel et LibreOffice pour « traiter ce qui suit comme du
 * texte ». La valeur reste lisible, contrairement à une suppression.
 */
export function escapeCsvFormula(value: string): string {
  return isFormulaInjection(value) ? `'${value}` : value;
}

/** Échappement CSV standard (RFC 4180) : guillemets doublés si nécessaire. */
export function quoteCsvCell(value: string, delimiter: string): string {
  const escaped = escapeCsvFormula(value);
  const needsQuotes =
    escaped.includes(delimiter) ||
    escaped.includes('"') ||
    escaped.includes('\n') ||
    escaped.includes('\r');
  return needsQuotes ? `"${escaped.replace(/"/g, '""')}"` : escaped;
}

/**
 * Sérialise un tableau en CSV.
 *
 * Défauts choisis pour l'utilisateur cible (Excel en locale française) :
 *  - séparateur `;` — Excel FR n'ouvre pas correctement un CSV virgule ;
 *  - BOM UTF-8 — sans lui Excel lit le fichier en ANSI et casse les accents ;
 *  - fins de ligne CRLF, conformément à la RFC 4180.
 */
export function buildCsv(
  header: string[],
  rows: string[][],
  options: { delimiter?: string; bom?: boolean } = {}
): string {
  const delimiter = options.delimiter ?? ';';
  const withBom = options.bom ?? true;
  const lines = [header, ...rows].map((cells) =>
    cells.map((cell) => quoteCsvCell(cell, delimiter)).join(delimiter)
  );
  return `${withBom ? '\ufeff' : ''}${lines.join('\r\n')}\r\n`;
}
