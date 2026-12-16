import PDFDocument from 'pdfkit';
import {
  PDF_MAX_ROWS,
  exportHeader,
  type CategoryExportData,
} from './category-export.js';

/**
 * Rendu PDF d'une categorie, en tableau pagine.
 *
 * Choix de mise en page, et pourquoi :
 *
 *  - **Paysage.** Une categorie porte souvent 5 a 8 champs visibles ; en
 *    portrait les colonnes tombent sous 60 points et chaque cellule se replie
 *    sur cinq lignes.
 *  - **Hauteur de ligne calculee, pas fixe.** `heightOfString` donne la place
 *    reellement necessaire a chaque cellule ; une hauteur fixe couperait les
 *    valeurs longues, c'est-a-dire perdrait des donnees en silence.
 *  - **En-tete repete a chaque page.** Un tableau de 40 pages dont seule la
 *    premiere porte les noms de colonnes est illisible des la page 2.
 *  - **Largeurs proportionnelles au titre de colonne**, avec un plancher : a
 *    defaut de mesurer tout le contenu (ce qui imposerait une passe complete
 *    avant de dessiner), c'est l'approximation la moins mauvaise.
 */

const PAGE_MARGIN = 30;
const FONT_SIZE = 8;
const HEADER_FONT_SIZE = 8.5;
const CELL_PADDING = 4;
const MIN_COLUMN_WIDTH = 46;

function computeColumnWidths(
  doc: PDFKit.PDFDocument,
  header: string[],
  available: number
): number[] {
  doc.fontSize(HEADER_FONT_SIZE).font('Helvetica-Bold');
  const weights = header.map((label) => Math.max(doc.widthOfString(label), MIN_COLUMN_WIDTH));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const widths = weights.map((w) => (w / total) * available);

  // Remonter les colonnes sous le plancher, puis reprendre la difference sur
  // les plus larges — sinon une colonne « Oui/Non » resterait a 12 points.
  let deficit = 0;
  for (let i = 0; i < widths.length; i += 1) {
    if (widths[i]! < MIN_COLUMN_WIDTH) {
      deficit += MIN_COLUMN_WIDTH - widths[i]!;
      widths[i] = MIN_COLUMN_WIDTH;
    }
  }
  if (deficit > 0) {
    const donors = widths.filter((w) => w > MIN_COLUMN_WIDTH);
    const donorTotal = donors.reduce((sum, w) => sum + w, 0);
    if (donorTotal > deficit) {
      for (let i = 0; i < widths.length; i += 1) {
        if (widths[i]! > MIN_COLUMN_WIDTH) {
          widths[i] = widths[i]! - (widths[i]! / donorTotal) * deficit;
        }
      }
    }
  }
  return widths;
}

function rowHeight(doc: PDFKit.PDFDocument, cells: string[], widths: number[]): number {
  let max = 0;
  for (let i = 0; i < cells.length; i += 1) {
    const h = doc.heightOfString(cells[i] || ' ', { width: widths[i]! - CELL_PADDING * 2 });
    if (h > max) max = h;
  }
  return max + CELL_PADDING * 2;
}

function drawRow(
  doc: PDFKit.PDFDocument,
  cells: string[],
  widths: number[],
  y: number,
  height: number,
  bold: boolean
): void {
  let x = PAGE_MARGIN;
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? HEADER_FONT_SIZE : FONT_SIZE);

  if (bold) {
    const totalWidth = widths.reduce((sum, w) => sum + w, 0);
    doc.rect(PAGE_MARGIN, y, totalWidth, height).fill('#f1f5f9');
    doc.fillColor('#0f172a');
  }

  for (let i = 0; i < cells.length; i += 1) {
    doc.text(cells[i] || '', x + CELL_PADDING, y + CELL_PADDING, {
      width: widths[i]! - CELL_PADDING * 2,
      lineBreak: true,
    });
    x += widths[i]!;
  }

  doc
    .moveTo(PAGE_MARGIN, y + height)
    .lineTo(PAGE_MARGIN + widths.reduce((sum, w) => sum + w, 0), y + height)
    .strokeColor('#e2e8f0')
    .lineWidth(0.5)
    .stroke();
  doc.fillColor('#0f172a');
}

/** Produit le PDF complet en memoire. */
export function buildCategoryPdf(data: CategoryExportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: PAGE_MARGIN,
      info: {
        Title: `Annumica — ${data.category.label}`,
        Author: 'Annumica',
        CreationDate: data.generatedAt,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const header = exportHeader(data);
    const available = doc.page.width - PAGE_MARGIN * 2;
    const widths = computeColumnWidths(doc, header, available);
    const bottom = doc.page.height - PAGE_MARGIN;

    // --- Titre -------------------------------------------------------------
    doc.font('Helvetica-Bold').fontSize(16).text(data.category.label, PAGE_MARGIN, PAGE_MARGIN);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#64748b')
      .text(
        `${data.rows.length} entrée${data.rows.length > 1 ? 's' : ''} · export du ` +
          `${data.generatedAt.toLocaleString('fr-FR')} par ${data.generatedBy}`,
      );

    const truncated = data.rows.length > PDF_MAX_ROWS;
    if (truncated) {
      // Mention en tete et non en pied : personne ne lit le pied d'un document
      // de 40 pages, et ignorer une troncature fausse toute conclusion tiree
      // du document.
      doc
        .fillColor('#b91c1c')
        .font('Helvetica-Bold')
        .text(
          `Document tronqué aux ${PDF_MAX_ROWS} premières entrées sur ${data.rows.length}. ` +
            `Utilisez l'export CSV pour la totalité des données.`,
        );
    }
    doc.fillColor('#0f172a').moveDown(0.6);

    // --- Tableau -----------------------------------------------------------
    let y = doc.y;
    const headerHeight = rowHeight(doc, header, widths);
    drawRow(doc, header, widths, y, headerHeight, true);
    y += headerHeight;

    for (const row of data.rows.slice(0, PDF_MAX_ROWS)) {
      const cells = [...row.values, row.contacts];
      doc.font('Helvetica').fontSize(FONT_SIZE);
      const height = rowHeight(doc, cells, widths);

      if (y + height > bottom) {
        doc.addPage();
        y = PAGE_MARGIN;
        drawRow(doc, header, widths, y, headerHeight, true);
        y += headerHeight;
      }

      drawRow(doc, cells, widths, y, height, false);
      y += height;
    }

    if (data.rows.length === 0) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(10)
        .fillColor('#64748b')
        .text('Aucune entrée dans cette catégorie.', PAGE_MARGIN, y + 12);
    }

    doc.end();
  });
}
