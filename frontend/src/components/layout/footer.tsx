/**
 * Barre de pied de page, toujours visible.
 *
 * Pas de `position: fixed` : la coquille de l'application est déjà une
 * colonne flex en `h-screen`, où seule la zone `<main>` défile
 * (`overflow-y-auto`). Poser le pied comme dernier enfant de cette colonne
 * suffit à le coller au bas de l'écran, et c'est strictement meilleur qu'un
 * élément fixé :
 *
 *  - **aucun chevauchement possible** — un `position: fixed` flotterait
 *    au-dessus du contenu et masquerait les dernières lignes d'un tableau
 *    long, qu'il faudrait compenser par un `padding-bottom` accordé à la main
 *    à la hauteur du pied (et refait à chaque changement de typographie) ;
 *  - la barre de défilement de `<main>` s'arrête au-dessus du pied plutôt que
 *    de passer dessous ;
 *  - `shrink-0` garantit que le pied garde sa hauteur même quand le contenu
 *    cherche à la lui prendre.
 *
 * Il est posé hors de la ligne « barre latérale + contenu », donc il traverse
 * toute la largeur de l'écran, y compris sous la barre latérale.
 */
export function AppFooter() {
  // Calculée au rendu, jamais en dur : au 1er janvier la mention est juste
  // sans qu'il faille livrer une nouvelle version.
  const year = new Date().getFullYear();

  return (
    <footer className="shrink-0 border-t bg-card">
      <p className="px-4 py-2 text-center text-xs text-muted-foreground sm:py-3 sm:text-sm">
        <span aria-hidden="true">© </span>
        <span className="sr-only">Copyright </span>
        {year} JCL DEVELOPP
      </p>
    </footer>
  );
}
