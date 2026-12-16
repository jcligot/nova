import { Outlet } from 'react-router-dom';
import { Sidebar } from './sidebar';
import { AppFooter } from './footer';
import { ProtectionLevelBanner } from './protection-level-banner';

/**
 * Coquille de l'application : colonne flex en pleine hauteur.
 *
 *   ┌─────────────────────────────────┐
 *   │     niveau de protection        │  shrink-0
 *   ├─────────────────────────────────┤
 *   │ barre latérale │  <main> défile │  flex-1, min-h-0
 *   ├─────────────────────────────────┤
 *   │           pied de page          │  shrink-0
 *   └─────────────────────────────────┘
 *
 * Le bandeau et le pied encadrent la ligne centrale plutôt que de flotter
 * au-dessus d'elle : ils restent visibles en permanence sans recouvrir quoi
 * que ce soit, et sans le `padding` de compensation qu'imposerait un
 * `position: fixed`.
 *
 * `min-h-0` sur la ligne du milieu n'est pas décoratif : un enfant flex a un
 * `min-height: auto` implicite, il refuse donc de descendre sous la hauteur de
 * son contenu. Sans lui, une page longue pousse la ligne au-delà de l'écran,
 * `overflow-y-auto` ne s'active jamais et les deux barres se retrouvent
 * chassées hors du champ de vision — exactement ce qu'on veut éviter.
 */
export function Layout() {
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <ProtectionLevelBanner />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex-1 overflow-y-auto p-6">
          <Outlet />
        </main>
      </div>
      <AppFooter />
    </div>
  );
}
