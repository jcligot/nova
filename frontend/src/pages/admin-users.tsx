import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  RotateCw,
  Search,
  Loader2,
  ShieldCheck,
  Shield,
  Eye,
  User as UserIcon,
  PowerOff,
  Power,
  ChevronLeft,
  ChevronRight,
  Upload,
} from 'lucide-react';
import { ROLES, type AdminUserSummary, type UserRole } from '@annumica/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { UserFormDialog } from '@/components/user-form-dialog';
import { useToast } from '@/hooks/use-toast';
import { usersApi } from '@/lib/api';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 250;

type ActiveFilter = 'all' | 'enabled' | 'disabled';

interface RolePresentation {
  label: string;
  variant: 'default' | 'secondary' | 'outline';
  icon: typeof Shield;
}

const ROLE_PRESENTATION: Record<UserRole, RolePresentation> = {
  [ROLES.ADMIN]: { label: 'Admin', variant: 'default', icon: ShieldCheck },
  [ROLES.EDITOR]: { label: 'Éditeur', variant: 'secondary', icon: Shield },
  [ROLES.USER]: { label: 'Utilisateur', variant: 'outline', icon: UserIcon },
  [ROLES.READONLY]: { label: 'Lecteur', variant: 'outline', icon: Eye },
  [ROLES.IMPORT_DATA]: { label: 'Import', variant: 'secondary', icon: Upload },
};

const FALLBACK_PRESENTATION: RolePresentation = {
  label: 'Inconnu',
  variant: 'outline',
  icon: UserIcon,
};

function isKnownRole(role: string): role is UserRole {
  return (Object.values(ROLES) as string[]).includes(role);
}

function formatDate(epochMs: number | undefined): string {
  if (!epochMs) return '—';
  try {
    return new Date(epochMs).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

export function AdminUsersPage() {
  const { toast } = useToast();

  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('all');
  const [page, setPage] = useState(0);

  const [availableGroups, setAvailableGroups] = useState<string[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Debounce the search input → searchQuery, reset to page 0.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load available groups once. If this fails the dialog still works
  // (it'll just show an empty list); we surface the error softly. The
  // `groupsFetchedRef` guard avoids the duplicate toast that React's
  // StrictMode would trigger by firing this effect twice in dev.
  const groupsFetchedRef = useRef(false);
  useEffect(() => {
    if (groupsFetchedRef.current) return;
    groupsFetchedRef.current = true;
    usersApi
      .listGroups()
      .then(setAvailableGroups)
      .catch((err: Error) =>
        toast({
          title: 'Impossible de charger les groupes',
          description: err.message,
          variant: 'destructive',
        }),
      );
  }, [toast]);

  /**
   * Charge la page courante.
   *
   * Le filtre actif/désactivé est envoyé AU SERVEUR et non appliqué sur les
   * lignes reçues : sinon `total` (et donc la pagination) compterait des
   * comptes que le tableau n'affiche pas, et une page entière pouvait
   * apparaître vide alors que le pied annonçait des dizaines de résultats.
   */
  const fetchUsers = useMemo(
    () => async (silent = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const { users: rows, total: count } = await usersApi.list({
          search: searchQuery || undefined,
          first: page * PAGE_SIZE,
          max: PAGE_SIZE,
          enabled: activeFilter === 'all' ? undefined : activeFilter === 'enabled',
        });
        if (ctrl.signal.aborted) return;
        setUsers(rows);
        setTotal(count);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
      } finally {
        if (!ctrl.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [page, searchQuery, activeFilter],
  );

  useEffect(() => {
    void fetchUsers(false);
  }, [fetchUsers]);

  const handleCreate = () => {
    setEditingUser(null);
    setDialogOpen(true);
  };

  const handleEdit = (user: AdminUserSummary) => {
    setEditingUser(user);
    setDialogOpen(true);
  };

  const handleSaved = (saved: AdminUserSummary) => {
    const isNew = !users.some((u) => u.id === saved.id);
    if (isNew) {
      // Rechargement plutôt qu'insertion locale : ajouter une 21e ligne à une
      // page de 20 faisait diverger le tableau, le compteur et la pagination,
      // et le même compte pouvait réapparaître en page suivante.
      if (page !== 0) setPage(0); // le changement de page déclenche le rechargement
      else void fetchUsers(true);
      return;
    }
    // Édition : le nombre de comptes ne bouge pas, un remplacement local
    // suffit et évite de faire sauter le tableau.
    setUsers((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
  };

  const handleToggleEnabled = async (user: AdminUserSummary) => {
    setBusyId(user.id);
    try {
      const updated = await usersApi.update(user.id, { enabled: !user.enabled });
      toast({
        title: updated.enabled ? 'Compte activé' : 'Compte désactivé',
      });
      if (activeFilter === 'all') {
        setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      } else {
        // Sous filtre, la ligne vient de sortir du périmètre affiché : la
        // laisser en place contredirait le compteur.
        await fetchUsers(true);
      }
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (user: AdminUserSummary) => {
    if (!confirm(`Supprimer définitivement « ${user.username} » de Keycloak ?`)) return;
    setBusyId(user.id);
    try {
      await usersApi.delete(user.id);
      toast({ title: 'Utilisateur supprimé' });
      // Rechargement : décrémenter localement laissait un trou dans la page
      // (19 lignes sur 20) et le compte qui aurait dû remonter de la page
      // suivante n'apparaissait jamais.
      if (users.length === 1 && page > 0) {
        setPage((p) => p - 1); // page vidée : reculer, l'effet recharge
      } else {
        await fetchUsers(true);
      }
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  };

  const totalPages = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);

  // Le compteur décrit ce que le tableau pagine réellement, filtre compris.
  const plural = total > 1 ? 's' : '';
  const countLabel =
    activeFilter === 'enabled'
      ? `${total} compte${plural} actif${plural}`
      : activeFilter === 'disabled'
        ? `${total} compte${plural} désactivé${plural}`
        : `${total} compte${plural}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Utilisateurs</h1>
          <p className="text-muted-foreground">
            Liste synchronisée avec Keycloak via l'Admin API. Toute action ici est immédiatement
            propagée à l'IdP.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => fetchUsers(true)}
            disabled={refreshing || loading}
            aria-label="Rafraîchir"
            title="Rafraîchir"
          >
            <RotateCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          </Button>
          <Button onClick={handleCreate}>
            <Plus className="mr-2 h-4 w-4" /> Nouvel utilisateur
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[14rem]">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Rechercher par nom, email, identifiant…"
            className="pl-9"
          />
        </div>
        <div className="flex gap-1 rounded-md border bg-background p-1">
          {(['all', 'enabled', 'disabled'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                // Sans ce retour en page 1, on pouvait rester sur la page 3
                // d'un ensemble filtré qui n'en compte plus qu'une.
                setActiveFilter(value);
                setPage(0);
              }}
              className={cn(
                'rounded px-3 py-1 text-sm font-medium transition-colors',
                activeFilter === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent',
              )}
            >
              {value === 'all' ? 'Tous' : value === 'enabled' ? 'Actifs' : 'Désactivés'}
            </button>
          ))}
        </div>
      </div>

      {/* Error state */}
      {error && (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive">Erreur de chargement</CardTitle>
            <CardDescription className="text-destructive/80">{error}</CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <div className="px-4 py-12 text-center text-muted-foreground">
              {searchQuery || activeFilter !== 'all'
                ? 'Aucun utilisateur ne correspond aux filtres.'
                : 'Aucun utilisateur dans le realm.'}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nom</TableHead>
                  <TableHead>Identifiant</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Rôles</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead>Créé le</TableHead>
                  <TableHead className="w-[120px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => {
                  const isBusy = busyId === user.id;
                  const fullName = `${user.firstName} ${user.lastName}`.trim() || '—';
                  return (
                    <TableRow key={user.id} className={cn(!user.enabled && 'opacity-60')}>
                      <TableCell className="font-medium">{fullName}</TableCell>
                      <TableCell className="font-mono text-xs">{user.username}</TableCell>
                      <TableCell>
                        <span className="text-sm">{user.email || '—'}</span>
                        {user.email && !user.emailVerified && (
                          <Badge variant="outline" className="ml-2 text-[10px]">
                            non vérifié
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {user.groups.length === 0 ? (
                            <Badge variant="outline">aucun</Badge>
                          ) : (
                            user.groups.map((g) => {
                              const rp = isKnownRole(g)
                                ? ROLE_PRESENTATION[g]
                                : FALLBACK_PRESENTATION;
                              const Icon = rp.icon;
                              return (
                                <Badge key={g} variant={rp.variant}>
                                  <Icon className="mr-1 h-3 w-3" />
                                  {rp.label}
                                </Badge>
                              );
                            })
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={user.enabled ? 'secondary' : 'outline'}
                          className={cn(
                            user.enabled && 'bg-emerald-100 text-emerald-900 hover:bg-emerald-100',
                          )}
                        >
                          {user.enabled ? 'Actif' : 'Désactivé'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(user.createdTimestamp)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleToggleEnabled(user)}
                            disabled={isBusy}
                            title={user.enabled ? 'Désactiver' : 'Activer'}
                          >
                            {isBusy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : user.enabled ? (
                              <PowerOff className="h-4 w-4 text-amber-600" />
                            ) : (
                              <Power className="h-4 w-4 text-emerald-600" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleEdit(user)}
                            disabled={isBusy}
                            title="Modifier"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDelete(user)}
                            disabled={isBusy}
                            title="Supprimer"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Compteur + pagination.
          Le compteur n'est plus conditionné à `totalPages > 1` : il était
          masqué en dessous de 21 comptes, c'est-à-dire dans le cas le plus
          courant, et n'apparaissait que là où il était faux. */}
      {!loading && !error && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {countLabel}
            {totalPages > 1 && ` — page ${page + 1} / ${totalPages}`}
          </span>
          {totalPages > 1 && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 0 || loading}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                aria-label="Page précédente"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages - 1 || loading}
                onClick={() => setPage((p) => p + 1)}
                aria-label="Page suivante"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      )}

      <UserFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        user={editingUser}
        availableGroups={availableGroups}
        onSaved={handleSaved}
      />
    </div>
  );
}
