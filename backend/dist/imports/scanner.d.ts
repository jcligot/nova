export interface ScanResult {
    scanned: boolean;
    /** Signature retournee par clamd quand le fichier est infecte. */
    signature?: string;
}
/** `true` si une analyse antivirale est configuree pour cette instance. */
export declare function isAntivirusEnabled(): boolean;
/**
 * Analyse le fichier. Leve une `ImportError` 400 si une signature est trouvee,
 * ou 503 si l'antivirus est configure mais injoignable.
 */
export declare function scanBuffer(buffer: Buffer, filename: string): Promise<ScanResult>;
//# sourceMappingURL=scanner.d.ts.map