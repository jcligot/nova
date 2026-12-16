import { type ImportExecuteRequest, type ImportJob } from '@annumica/shared';
/**
 * Cree le job apres avoir revalide la demande, et lance son execution.
 *
 * La revalidation n'est pas redondante avec `/preview` : rien n'oblige le
 * client a avoir appele preview, et la categorie a pu changer entre-temps.
 */
export declare function startImportJob(request: ImportExecuteRequest, userId: string): Promise<ImportJob>;
/**
 * Deroule un job jusqu'a son terme. Idempotent au sens ou un job deja termine
 * n'est jamais re-execute (le statut est verifie avant de commencer).
 */
export declare function runImportJob(jobId: string): Promise<void>;
//# sourceMappingURL=executor.d.ts.map