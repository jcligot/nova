import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@annumica/shared';
import { ImportError } from '../../imports/errors.js';
/**
 * Tests d'integration des routes d'import : contrat HTTP, RBAC et validation
 * des corps de requete. Les services metier sont simules — ils ont leurs
 * propres tests — pour que ce fichier ne verifie qu'une chose : ce qui entre et
 * ce qui sort de l'API.
 */
/** Roles portes par le faux utilisateur authentifie ; modifie par test. */
let currentRoles = [ROLES.IMPORT_DATA];
/** `false` pour simuler une requete sans jeton. */
let authenticated = true;
vi.mock('../../auth/index.js', async () => {
    const { requireRoles } = await vi.importActual('../../auth/rbac.js');
    return {
        requireRoles,
        authMiddleware: (req, res, next) => {
            if (!authenticated) {
                res.status(401).json({ message: 'Not authenticated' });
                return;
            }
            req.user = {
                sub: 'user-1',
                username: 'jdupont',
                email: 'j@x.fr',
                name: 'Jean Dupont',
                roles: currentRoles,
            };
            next();
        },
    };
});
const handleUpload = vi.fn();
const buildPreview = vi.fn();
const startImportJob = vi.fn();
const getJob = vi.fn();
const listJobs = vi.fn();
const requestCancel = vi.fn();
const deleteJobEntries = vi.fn();
const buildReport = vi.fn();
const buildErrorCsv = vi.fn();
vi.mock('../../imports/service.js', () => ({
    handleUpload: (...args) => handleUpload(...args),
    buildPreview: (...args) => buildPreview(...args),
}));
vi.mock('../../imports/executor.js', () => ({
    startImportJob: (...args) => startImportJob(...args),
}));
vi.mock('../../imports/repository.js', () => ({
    getJob: (...args) => getJob(...args),
    listJobs: (...args) => listJobs(...args),
    requestCancel: (...args) => requestCancel(...args),
    deleteJobEntries: (...args) => deleteJobEntries(...args),
}));
vi.mock('../../imports/report.js', () => ({
    buildReport: (...args) => buildReport(...args),
    buildErrorCsv: (...args) => buildErrorCsv(...args),
}));
const importsRouter = (await import('../imports.js')).default;
const app = express();
app.use(express.json());
app.use('/api/imports', importsRouter);
const FILE_ID = '11111111-1111-4111-8111-111111111111';
const job = {
    id: 'job-1',
    categoryId: 1,
    fileId: FILE_ID,
    filename: 'donnees.csv',
    status: 'RUNNING',
    totalRows: 100,
    processedRows: 40,
    importedRows: 38,
    skippedRows: 1,
    errorRows: 1,
    error: null,
    createdBy: 'user-1',
    createdAt: '2026-08-14T00:00:00.000Z',
    startedAt: '2026-08-14T00:00:01.000Z',
    finishedAt: null,
};
beforeEach(() => {
    vi.clearAllMocks();
    currentRoles = [ROLES.IMPORT_DATA];
    authenticated = true;
});
describe('RBAC', () => {
    it('refuse un utilisateur non authentifie', async () => {
        authenticated = false;
        await request(app).get('/api/imports').expect(401);
    });
    it('refuse un utilisateur sans le role IMPORT_DATA', async () => {
        currentRoles = [ROLES.READONLY];
        await request(app).get('/api/imports').expect(403);
    });
    it('accepte un administrateur meme sans le role IMPORT_DATA', async () => {
        currentRoles = [ROLES.ADMIN];
        listJobs.mockResolvedValue([]);
        await request(app).get('/api/imports').expect(200);
    });
    it('reserve la suppression des entrees importees aux administrateurs', async () => {
        currentRoles = [ROLES.IMPORT_DATA];
        await request(app).delete('/api/imports/job-1/entries').expect(403);
        expect(deleteJobEntries).not.toHaveBeenCalled();
    });
});
describe('POST /api/imports/upload', () => {
    it('renvoie 201 avec fileId et colonnes', async () => {
        handleUpload.mockResolvedValue({
            fileId: FILE_ID,
            filename: 'donnees.csv',
            format: 'csv',
            columns: ['Nom', 'Email', 'Telephone'],
            rowCount: 3,
            delimiter: ';',
            sheetName: null,
            expiresAt: '2026-08-14T02:00:00.000Z',
        });
        const response = await request(app)
            .post('/api/imports/upload')
            .attach('file', Buffer.from('Nom;Email;Telephone\nJean;j@x.fr;0102030405'), 'donnees.csv')
            .expect(201);
        expect(response.body.fileId).toBe(FILE_ID);
        expect(response.body.columns).toEqual(['Nom', 'Email', 'Telephone']);
    });
    it('renvoie 400 quand aucun fichier n est joint', async () => {
        const response = await request(app).post('/api/imports/upload').expect(400);
        expect(response.body.code).toBe('NO_FILE');
    });
    it('propage le code HTTP porte par une ImportError', async () => {
        handleUpload.mockRejectedValue(ImportError.unsupportedMedia('LEGACY_XLS', 'Format .xls non supporte.'));
        const response = await request(app)
            .post('/api/imports/upload')
            .attach('file', Buffer.from('peu importe'), 'vieux.xls')
            .expect(415);
        expect(response.body.code).toBe('LEGACY_XLS');
    });
    it('masque le detail d une erreur inattendue', async () => {
        handleUpload.mockRejectedValue(new Error('ECONNREFUSED 10.0.0.1:5432'));
        const response = await request(app)
            .post('/api/imports/upload')
            .attach('file', Buffer.from('a'), 'a.csv')
            .expect(500);
        expect(JSON.stringify(response.body)).not.toContain('ECONNREFUSED');
    });
});
describe('POST /api/imports/preview', () => {
    it('valide le corps de la requete', async () => {
        const response = await request(app)
            .post('/api/imports/preview')
            .send({ fileId: 'pas-un-uuid', categoryId: 1 })
            .expect(400);
        expect(response.body.code).toBe('INVALID_REQUEST');
        expect(buildPreview).not.toHaveBeenCalled();
    });
    it('refuse un identifiant de champ non entier positif', async () => {
        await request(app)
            .post('/api/imports/preview')
            .send({ fileId: FILE_ID, categoryId: 1, mapping: { Nom: -1 } })
            .expect(400);
    });
    it('accepte une requete sans mapping (mapping automatique)', async () => {
        buildPreview.mockResolvedValue({ totalRows: 3, validRows: 3 });
        await request(app)
            .post('/api/imports/preview')
            .send({ fileId: FILE_ID, categoryId: 1 })
            .expect(200);
        expect(buildPreview).toHaveBeenCalledWith({ fileId: FILE_ID, categoryId: 1 });
    });
});
describe('POST /api/imports/execute', () => {
    it('renvoie 202 et le job cree', async () => {
        startImportJob.mockResolvedValue({ ...job, status: 'PENDING' });
        const response = await request(app)
            .post('/api/imports/execute')
            .send({ fileId: FILE_ID, categoryId: 1, mapping: { Nom: 1 } })
            .expect(202);
        expect(response.body.id).toBe('job-1');
        expect(startImportJob).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 1 }), 'user-1');
    });
    it('exige un mapping', async () => {
        await request(app)
            .post('/api/imports/execute')
            .send({ fileId: FILE_ID, categoryId: 1 })
            .expect(400);
    });
    it('borne la taille de lot demandee', async () => {
        await request(app)
            .post('/api/imports/execute')
            .send({ fileId: FILE_ID, categoryId: 1, mapping: { Nom: 1 }, options: { batchSize: 99_999 } })
            .expect(400);
    });
});
describe('GET /api/imports/:id', () => {
    it('calcule le pourcentage de progression', async () => {
        getJob.mockResolvedValue(job);
        const response = await request(app).get('/api/imports/job-1').expect(200);
        expect(response.body.percent).toBe(40);
    });
    it('renvoie 100 % pour un job termine sans ligne', async () => {
        getJob.mockResolvedValue({ ...job, status: 'SUCCESS', totalRows: 0, processedRows: 0 });
        const response = await request(app).get('/api/imports/job-1').expect(200);
        expect(response.body.percent).toBe(100);
    });
    it('renvoie 404 sur un job inconnu', async () => {
        getJob.mockRejectedValue(ImportError.notFound('JOB_NOT_FOUND', 'Import introuvable.'));
        await request(app).get('/api/imports/inconnu').expect(404);
    });
});
describe('Rapport', () => {
    it('renvoie le rapport JSON', async () => {
        buildReport.mockResolvedValue({ job, errors: [], errorsTruncated: false, errorCount: 0 });
        const response = await request(app).get('/api/imports/job-1/report').expect(200);
        expect(response.body.job.id).toBe('job-1');
    });
    it('renvoie le CSV en piece jointe', async () => {
        buildErrorCsv.mockResolvedValue({
            filename: 'erreurs-donnees.csv',
            content: 'Ligne;Champ;Valeur;Erreur\r\n',
        });
        const response = await request(app).get('/api/imports/job-1/report.csv').expect(200);
        expect(response.headers['content-type']).toContain('text/csv');
        expect(response.headers['content-disposition']).toBe('attachment; filename="erreurs-donnees.csv"');
    });
});
describe('DELETE /api/imports/:id', () => {
    it('accepte l annulation d un job en cours', async () => {
        getJob.mockResolvedValue(job);
        await request(app).delete('/api/imports/job-1').expect(202);
        expect(requestCancel).toHaveBeenCalledWith('job-1');
    });
    it('refuse en 409 l annulation d un job deja termine', async () => {
        getJob.mockResolvedValue({ ...job, status: 'SUCCESS' });
        const response = await request(app).delete('/api/imports/job-1').expect(409);
        expect(response.body.code).toBe('JOB_NOT_RUNNING');
        expect(requestCancel).not.toHaveBeenCalled();
    });
});
describe('DELETE /api/imports/:id/entries', () => {
    it('supprime les entrees d un import termine', async () => {
        currentRoles = [ROLES.ADMIN];
        getJob.mockResolvedValue({ ...job, status: 'SUCCESS' });
        deleteJobEntries.mockResolvedValue(38);
        const response = await request(app).delete('/api/imports/job-1/entries').expect(200);
        expect(response.body).toEqual({ deleted: 38 });
    });
    it('refuse tant que l import tourne', async () => {
        currentRoles = [ROLES.ADMIN];
        getJob.mockResolvedValue(job);
        await request(app).delete('/api/imports/job-1/entries').expect(409);
        expect(deleteJobEntries).not.toHaveBeenCalled();
    });
});
//# sourceMappingURL=imports.route.test.js.map