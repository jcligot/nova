/**
 * Déclenche l'enregistrement d'un blob sous un nom donné.
 *
 * Pourquoi passer par un blob plutôt qu'un simple `<a href="/api/…">` : le
 * téléchargement doit porter le jeton OIDC. Une navigation directe du
 * navigateur n'envoie pas l'en-tête `Authorization`, la requête arriverait
 * anonyme et se ferait refuser en 401. Le fichier est donc récupéré par
 * `fetch` authentifié (`apiFetchBlob`), puis remis à l'utilisateur ici.
 *
 * L'URL objet est révoquée après un tour de boucle d'événements : la révoquer
 * immédiatement après `click()` fait échouer le téléchargement sur Safari, qui
 * n'a pas encore lu le blob à cet instant.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
