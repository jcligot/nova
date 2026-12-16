import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Loader2, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { getIconByName } from '@/components/icon-picker';
import { Highlight } from '@/components/highlight';
import { useRankedEntries } from '@/hooks/use-entry-fuzzy';
import { categoriesApi, entriesApi } from '@/lib/api';
import { NO_RANGES, type FuzzyRanges } from '@/lib/fuzzy';
import type { Category, EntryWithValues } from '@annumica/shared';
import { cn } from '@/lib/utils';

interface SearchAutocompleteProps {
  /** Initial input value — typically read from the URL search param. */
  defaultValue?: string;
  /** Called when the user explicitly submits (Enter, button, or selection). */
  onSubmit: (value: string) => void;
  /** Optional category filter forwarded to the underlying list call. */
  categoryId?: number;
  placeholder?: string;
  className?: string;
}

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 150;
const SUGGESTION_LIMIT = 8;

/**
 * Quick-jump autocomplete bound to `GET /api/entries?search=…&pageSize=8`.
 *
 * Behaviour:
 *  - Debounced (150 ms) suggestion fetch above MIN_QUERY_LENGTH characters.
 *  - In-flight requests are aborted when the user keeps typing, so the
 *    dropdown never flashes stale results.
 *  - Between two debounced requests the last server page is re-ranked
 *    locally with Fuse, so the list tracks keystrokes instead of lagging one
 *    query behind, and the matched characters are highlighted.
 *  - ↑ / ↓ navigate the list, ↵ jumps to the highlighted entry; ↵ without
 *    a highlighted entry triggers `onSubmit` (full-table filter via URL).
 *  - Esc / outside click close the dropdown.
 *  - Clicking a suggestion navigates directly to the entry detail page.
 */
export function SearchAutocomplete({
  defaultValue = '',
  onSubmit,
  categoryId,
  placeholder = "Rechercher dans l'annuaire...",
  className,
}: SearchAutocompleteProps) {
  const [value, setValue] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<EntryWithValues[]>([]);
  const [loading, setLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [categories, setCategories] = useState<Map<number, Category>>(new Map());

  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const navigate = useNavigate();

  const query = value.trim();

  // Local Fuse pass over the last server page. It cannot know about entries
  // the server has not sent, so an empty result means "the answer for this
  // keystroke has not landed yet", never "no match" — hence the fallback to
  // the untouched server list rather than an empty dropdown.
  const localMatches = useRankedEntries(suggestions, query);
  const visible = useMemo(
    () =>
      localMatches.length > 0
        ? localMatches
        : suggestions.map((entry) => ({ item: entry, ranges: NO_RANGES })),
    [localMatches, suggestions],
  );

  // Resync local state when the URL search param changes externally (back/forward navigation).
  useEffect(() => {
    setValue(defaultValue);
  }, [defaultValue]);

  // Load category metadata once — used to render coloured badges in the dropdown.
  useEffect(() => {
    let cancelled = false;
    categoriesApi
      .list()
      .then((list) => {
        if (!cancelled) setCategories(new Map(list.map((c) => [c.id, c])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced suggestion fetch. Aborts the previous in-flight request to
  // guarantee the latest keystroke always wins.
  useEffect(() => {
    if (query.length < MIN_QUERY_LENGTH) {
      setSuggestions([]);
      setLoading(false);
      abortRef.current?.abort();
      return;
    }

    setLoading(true);
    const timer = window.setTimeout(() => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      void (async () => {
        try {
          const res = await entriesApi.list({
            search: query,
            pageSize: SUGGESTION_LIMIT,
            categoryId,
          });
          if (!ctrl.signal.aborted) {
            setSuggestions(res.data);
            setHighlighted(-1);
            setLoading(false);
          }
        } catch {
          if (!ctrl.signal.aborted) {
            setSuggestions([]);
            setLoading(false);
          }
        }
      })();
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, categoryId]);

  // Close on outside click.
  useEffect(() => {
    function handler(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const showDropdown = isOpen && query.length >= MIN_QUERY_LENGTH;

  const goToEntry = (entry: EntryWithValues) => {
    setIsOpen(false);
    navigate(`/entries/${entry.id}`);
  };

  const commit = (raw: string) => {
    setIsOpen(false);
    inputRef.current?.blur();
    onSubmit(raw.trim());
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsOpen(true);
      setHighlighted((h) => Math.min(h + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlighted((h) => Math.max(h - 1, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = highlighted >= 0 ? visible[highlighted]?.item : undefined;
      if (target) {
        goToEntry(target);
      } else {
        commit(value);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const clear = () => {
    setValue('');
    setSuggestions([]);
    setIsOpen(false);
    inputRef.current?.focus();
    onSubmit('');
  };

  return (
    <div ref={wrapperRef} className={cn('relative flex-1', className)}>
      <Search
        className="absolute left-3 top-3 h-4 w-4 text-muted-foreground pointer-events-none"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="pl-9 pr-16"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={showDropdown}
        aria-autocomplete="list"
      />
      <div className="absolute right-2 top-1.5 flex items-center gap-1">
        {loading && (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
        )}
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={clear}
            aria-label="Effacer la recherche"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {showDropdown && (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-md border bg-popover shadow-md"
          role="listbox"
        >
          {visible.length === 0 ? (
            <div className="px-3 py-2 text-sm text-muted-foreground">
              {loading ? 'Recherche…' : 'Aucun résultat'}
            </div>
          ) : (
            <ul className="max-h-96 overflow-auto py-1">
              {visible.map(({ item, ranges }, index) => (
                <SuggestionItem
                  key={item.id}
                  entry={item}
                  ranges={ranges}
                  category={categories.get(item.categoryId)}
                  active={index === highlighted}
                  onMouseEnter={() => setHighlighted(index)}
                  onSelect={() => goToEntry(item)}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface SuggestionItemProps {
  entry: EntryWithValues;
  /** Fuse match ranges for this entry, empty when the local pass found none. */
  ranges: FuzzyRanges;
  category: Category | undefined;
  active: boolean;
  onMouseEnter: () => void;
  onSelect: () => void;
}

function SuggestionItem({
  entry,
  ranges,
  category,
  active,
  onMouseEnter,
  onSelect,
}: SuggestionItemProps) {
  // Build a concise human-readable preview from the entry's field values:
  // the first 3 non-empty values. Without field metadata for arbitrary
  // categories we cannot identify a "title" field, but the entry's first
  // non-empty value is usually the most identifying.
  //
  // Kept as an array rather than a pre-joined string: each value has to be
  // handed to <Highlight> on its own, since Fuse reports match offsets
  // relative to the individual value, not to the joined preview.
  const preview = useMemo(
    () => Object.values(entry.values).filter((v) => v && v.trim().length > 0).slice(0, 3),
    [entry],
  );

  const Icon = getIconByName(category?.icon);
  const tint = category?.color ?? 'hsl(var(--primary))';

  return (
    <li>
      <button
        type="button"
        onMouseEnter={onMouseEnter}
        onClick={onSelect}
        role="option"
        aria-selected={active}
        className={cn(
          'flex w-full items-start gap-2 px-3 py-2 text-left text-sm transition-colors',
          active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50',
        )}
      >
        {Icon ? (
          <span
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-white"
            style={{ backgroundColor: tint }}
            aria-hidden="true"
          >
            <Icon className="h-3 w-3" />
          </span>
        ) : (
          <span
            className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: tint }}
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {preview.length === 0 ? (
              `Entrée #${entry.id}`
            ) : (
              preview.map((valueText, index) => (
                <Fragment key={index}>
                  {index > 0 && <span className="text-muted-foreground"> · </span>}
                  <Highlight text={valueText} ranges={ranges} />
                </Fragment>
              ))
            )}
          </div>
          {category && (
            <div className="truncate text-xs text-muted-foreground">{category.label}</div>
          )}
        </div>
      </button>
    </li>
  );
}
