/**
 * Routes d'import CSV / Excel.
 *
 * Toutes exigent le role IMPORT_DATA (ou ADMIN). Le controle est pose route
 * par route et non sur le routeur entier : c'est la convention deja suivie par
 * `routes/entries.ts`, et elle garde visible, a la lecture d'une ligne, qui
 * peut l'appeler.
 */
declare const router: import("express-serve-static-core").Router;
export default router;
//# sourceMappingURL=imports.d.ts.map