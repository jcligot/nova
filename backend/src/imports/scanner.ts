import net from 'node:net';
import { logger } from '../lib/logger.js';
import { ImportError } from './errors.js';

/**
 * Analyse antivirale du fichier depose.
 *
 * Annumica n'embarque pas de moteur : on delegue a un `clamd` joignable en TCP,
 * ce qui est le deploiement standard sous k3s (DaemonSet ou Service dedie). La
 * configuration est optionnelle et le comportement volontairement explicite :
 *
 *   ANTIVIRUS_CLAMD_HOST absent  -> analyse desactivee, un WARN au boot.
 *   ANTIVIRUS_CLAMD_HOST present -> analyse obligatoire ; si clamd est
 *                                   injoignable, l'upload est REFUSE.
 *
 * Ce dernier point est un choix : une fois l'antivirus active, un scanner muet
 * ne doit pas se traduire par un laissez-passer silencieux.
 */

const CLAMD_TIMEOUT_MS = 15_000;

export interface ScanResult {
  scanned: boolean;
  /** Signature retournee par clamd quand le fichier est infecte. */
  signature?: string;
}

function clamdTarget(): { host: string; port: number } | null {
  const host = process.env.ANTIVIRUS_CLAMD_HOST?.trim();
  if (!host) return null;
  const port = Number.parseInt(process.env.ANTIVIRUS_CLAMD_PORT ?? '3310', 10);
  return { host, port: Number.isFinite(port) ? port : 3310 };
}

/** `true` si une analyse antivirale est configuree pour cette instance. */
export function isAntivirusEnabled(): boolean {
  return clamdTarget() !== null;
}

/**
 * Envoie le buffer a clamd via le protocole INSTREAM.
 *
 * Trame : `zINSTREAM\0` puis une suite de chunks `<taille uint32 BE><data>`,
 * terminee par un chunk de taille 0. clamd repond une ligne unique, par
 * exemple `stream: OK` ou `stream: Eicar-Test-Signature FOUND`.
 */
function clamdInstream(buffer: Buffer, host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    let settled = false;

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };

    socket.setTimeout(CLAMD_TIMEOUT_MS, () => fail(new Error('clamd timeout')));
    socket.on('error', fail);
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8').trim());
    });

    socket.on('connect', () => {
      socket.write(Buffer.from('zINSTREAM\0', 'utf8'));
      // 64 KiB : la limite recommandee par clamd (StreamMaxLength cote serveur
      // s'applique au total, pas au chunk).
      const CHUNK = 64 * 1024;
      for (let offset = 0; offset < buffer.length; offset += CHUNK) {
        const slice = buffer.subarray(offset, Math.min(offset + CHUNK, buffer.length));
        const header = Buffer.allocUnsafe(4);
        header.writeUInt32BE(slice.length, 0);
        socket.write(header);
        socket.write(slice);
      }
      const terminator = Buffer.allocUnsafe(4);
      terminator.writeUInt32BE(0, 0);
      socket.write(terminator);
    });
  });
}

/**
 * Analyse le fichier. Leve une `ImportError` 400 si une signature est trouvee,
 * ou 503 si l'antivirus est configure mais injoignable.
 */
export async function scanBuffer(buffer: Buffer, filename: string): Promise<ScanResult> {
  const target = clamdTarget();
  if (!target) return { scanned: false };

  let response: string;
  try {
    response = await clamdInstream(buffer, target.host, target.port);
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err, host: target.host, port: target.port },
      'Antivirus scan unavailable - rejecting upload'
    );
    throw new ImportError(
      503,
      'ANTIVIRUS_UNAVAILABLE',
      "L'analyse antivirale est indisponible, l'import est temporairement refuse."
    );
  }

  if (response.includes('FOUND')) {
    const signature = response.replace(/^stream:\s*/, '').replace(/\s*FOUND$/, '');
    logger.warn({ filename, signature }, 'Antivirus rejected an uploaded file');
    throw ImportError.badRequest(
      'ANTIVIRUS_REJECTED',
      `Fichier rejete par l'antivirus (${signature}).`
    );
  }

  if (!response.includes('OK')) {
    logger.error({ filename, response }, 'Unexpected clamd response');
    throw new ImportError(
      503,
      'ANTIVIRUS_UNAVAILABLE',
      "Reponse inattendue de l'antivirus, l'import est temporairement refuse."
    );
  }

  return { scanned: true };
}
