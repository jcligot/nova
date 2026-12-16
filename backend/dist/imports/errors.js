/**
 * Erreur metier du pipeline d'import.
 *
 * Porte son propre code HTTP pour que les routes n'aient pas a re-deduire la
 * semantique d'un `throw` : le handler final mappe `status`/`message` tels
 * quels. Toute autre exception qui remonte est un bug et repart en 500 avec un
 * message generique (le detail part dans les logs, pas au client).
 */
export class ImportError extends Error {
    status;
    code;
    constructor(status, code, message) {
        super(message);
        this.name = 'ImportError';
        this.status = status;
        this.code = code;
    }
    /** 400 — le client a envoye quelque chose d'invalide. */
    static badRequest(code, message) {
        return new ImportError(400, code, message);
    }
    /** 404 — fichier temporaire expire, categorie ou job inconnu. */
    static notFound(code, message) {
        return new ImportError(404, code, message);
    }
    /** 409 — conflit d'etat (annuler un job deja termine, par exemple). */
    static conflict(code, message) {
        return new ImportError(409, code, message);
    }
    /** 413 — fichier au-dela du plafond de taille ou de lignes. */
    static tooLarge(code, message) {
        return new ImportError(413, code, message);
    }
    /** 415 — type de fichier refuse (magic bytes / MIME). */
    static unsupportedMedia(code, message) {
        return new ImportError(415, code, message);
    }
}
//# sourceMappingURL=errors.js.map