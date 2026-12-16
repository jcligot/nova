import { Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAnnumicaUser } from '@/auth';
import { AppFooter } from '@/components/layout/footer';
import { ProtectionLevelBanner } from '@/components/layout/protection-level-banner';

export function ForbiddenPage() {
  const { user, logout } = useAnnumicaUser();

  // Cette page est hors de `Layout` (pas de barre latérale) : elle porte donc
  // sa propre colonne flex, avec le même pied de page.
  return (
    <div className="flex h-screen flex-col">
      <ProtectionLevelBanner />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 text-center">
      <ShieldAlert className="h-12 w-12 text-destructive" aria-hidden="true" />
      <div>
        <h1 className="text-3xl font-bold">Accès refusé</h1>
        <p className="text-muted-foreground mt-2 max-w-md">
          Votre compte ne dispose pas des autorisations nécessaires pour accéder à cette page.
          {user && (
            <>
              {' '}Connecté en tant que <span className="font-medium">{user.username}</span>.
            </>
          )}
        </p>
      </div>
      <div className="flex gap-2">
        <Link to="/">
          <Button variant="outline">
            <ArrowLeft className="mr-2 h-4 w-4" /> Retour à l'annuaire
          </Button>
        </Link>
        <Button variant="ghost" onClick={() => void logout()}>
          Se déconnecter
        </Button>
      </div>
      </div>
      <AppFooter />
    </div>
  );
}
