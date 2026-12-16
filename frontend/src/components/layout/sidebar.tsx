import { Link, useLocation } from 'react-router-dom';
import {
  Book, Plus, FolderOpen, Users, Sun, Moon, LogOut, ChevronLeft, ChevronRight,
  Palette, Upload, CopyCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { useAnnumicaUser, type NormalizedUser } from '@/auth';
import { useTheme } from '@/contexts/theme-context';
import { useBranding } from '@/contexts/branding-context';
import { cn } from '@/lib/utils';
import { useState } from 'react';
import { ROLES, ALL_ROLES, type UserRole } from '@annumica/shared';

/**
 * Returns the most user-friendly identifier available, in priority order.
 * Avoids ever surfacing the raw `sub` (UUID) — when no display claim is
 * emitted by the IdP, we prefer falling back to the email address, which
 * is still meaningful to a human reader.
 */
function pickPrimaryLabel(user: NormalizedUser): string {
  if (user.name && user.name !== user.sub) return user.name;
  if (user.username && user.username !== user.sub) return user.username;
  if (user.email) return user.email;
  return user.sub;
}

/**
 * Returns a secondary identifier different from the primary one (used as a
 * subtitle). Returns an empty string when there is nothing useful to add.
 */
function pickSecondaryLabel(user: NormalizedUser, primary: string): string {
  for (const candidate of [user.email, user.username]) {
    if (candidate && candidate !== primary && candidate !== user.sub) return candidate;
  }
  return '';
}

function UserPanel({ user }: { user: NormalizedUser }) {
  const primary = pickPrimaryLabel(user);
  const secondary = pickSecondaryLabel(user, primary);
  return (
    <div className="px-3 py-2 text-xs" title={user.sub}>
      <div className="truncate font-medium text-foreground">{primary}</div>
      {secondary && (
        <div className="truncate text-muted-foreground">{secondary}</div>
      )}
    </div>
  );
}

interface NavItem {
  path: string;
  label: string;
  icon: typeof Book;
  roles: ReadonlyArray<UserRole>;
}

const navItems: ReadonlyArray<NavItem> = [
  { path: '/', label: 'Annuaire', icon: Book, roles: ALL_ROLES },
  { path: '/entries/new', label: 'Nouvelle entrée', icon: Plus, roles: [ROLES.ADMIN, ROLES.EDITOR] },
  { path: '/admin/import', label: 'Import de données', icon: Upload, roles: [ROLES.ADMIN, ROLES.IMPORT_DATA] },
  { path: '/admin/duplicates', label: 'Doublons', icon: CopyCheck, roles: [ROLES.ADMIN, ROLES.EDITOR] },
  { path: '/admin/categories', label: 'Catégories', icon: FolderOpen, roles: [ROLES.ADMIN] },
  { path: '/admin/users', label: 'Utilisateurs', icon: Users, roles: [ROLES.ADMIN] },
  { path: '/admin/branding', label: 'Personnalisation', icon: Palette, roles: [ROLES.ADMIN] },
];

export function Sidebar() {
  const location = useLocation();
  const { user, logout, hasRole } = useAnnumicaUser();
  const { theme, toggleTheme } = useTheme();
  const { displayName, logoUrl } = useBranding();
  const [collapsed, setCollapsed] = useState(false);

  const visibleItems = navItems.filter((item) => item.roles.some((role) => hasRole(role)));

  return (
    <aside
      className={cn(
        'flex flex-col border-r bg-card transition-all duration-200',
        collapsed ? 'w-16' : 'w-64',
      )}
    >
      <div className="flex flex-col">
        <div className="flex items-center justify-end px-2 pt-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'Déplier' : 'Replier'}
          >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
        </div>

        <div
          className={cn(
            'flex flex-col items-center justify-center gap-2 px-3 pb-3',
            collapsed ? 'min-h-0 pb-2' : 'min-h-[7rem]',
          )}
        >
          {logoUrl && (
            <img
              src={logoUrl}
              alt={displayName}
              title={displayName}
              className={cn(
                'object-contain',
                collapsed ? 'max-h-8 max-w-full' : 'max-h-20 max-w-full',
              )}
            />
          )}
          {!collapsed && (
            <h1
              className="w-full truncate text-center text-xl font-bold"
              title={displayName}
            >
              {displayName}
            </h1>
          )}
        </div>
      </div>

      <Separator />

      <nav className="flex-1 space-y-1 p-2">
        {visibleItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link key={item.path} to={item.path}>
              <Button
                variant={isActive ? 'secondary' : 'ghost'}
                className={cn('w-full', collapsed ? 'justify-center px-2' : 'justify-start')}
              >
                <item.icon className="h-4 w-4" />
                {!collapsed && <span className="ml-2">{item.label}</span>}
              </Button>
            </Link>
          );
        })}
      </nav>

      <Separator />

      <div className="p-2 space-y-1">
        <Button
          variant="ghost"
          className={cn('w-full', collapsed ? 'justify-center px-2' : 'justify-start')}
          onClick={toggleTheme}
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          {!collapsed && (
            <span className="ml-2">{theme === 'light' ? 'Mode sombre' : 'Mode clair'}</span>
          )}
        </Button>

        {user && !collapsed && <UserPanel user={user} />}

        <Button
          variant="ghost"
          className={cn('w-full', collapsed ? 'justify-center px-2' : 'justify-start')}
          onClick={() => void logout()}
        >
          <LogOut className="h-4 w-4" />
          {!collapsed && <span className="ml-2">Déconnexion</span>}
        </Button>
      </div>
    </aside>
  );
}
