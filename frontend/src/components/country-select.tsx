import { useEffect, useRef, useState } from 'react';
import { ChevronsUpDown, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { countriesApi } from '@/lib/api';
import type { Country } from '@annumica/shared';

interface CountrySelectProps {
  value: string;            // stored as "CODE|NAME" e.g. "FR|France"
  onChange: (value: string) => void;
  placeholder?: string;
  readOnly?: boolean;
}

function parseValue(value: string): { code: string; name: string; flag: string } | null {
  if (!value) return null;
  const [code, name] = value.split('|');
  if (!code || !name) return null;
  const flag = [...code.toUpperCase()]
    .map((c) => String.fromCodePoint(0x1f1e6 - 65 + c.charCodeAt(0)))
    .join('');
  return { code, name, flag };
}

export function CountrySelect({ value, onChange, placeholder, readOnly }: CountrySelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [countries, setCountries] = useState<Country[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = parseValue(value);

  // Load countries on mount and when search changes
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    countriesApi
      .list(search || undefined)
      .then(setCountries)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [open, search]);

  // Close on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  if (readOnly) {
    if (!selected) return <span className="text-muted-foreground">—</span>;
    return (
      <div className="flex items-center gap-2">
        <span className="text-lg">{selected.flag}</span>
        <span>{selected.name}</span>
      </div>
    );
  }

  const handleSelect = (country: Country) => {
    onChange(`${country.code}|${country.name}`);
    setOpen(false);
    setSearch('');
  };

  const handleClear = () => {
    onChange('');
    setSearch('');
  };

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger / Input */}
      <div
        className={cn(
          'flex items-center h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background',
          'focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2',
        )}
      >
        {selected && !open ? (
          <>
            <span className="text-lg mr-2">{selected.flag}</span>
            <span className="flex-1 truncate">{selected.name}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={handleClear}
            >
              <X className="h-3 w-3" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={() => { setOpen(true); setTimeout(() => inputRef.current?.focus(), 50); }}
            >
              <ChevronsUpDown className="h-3 w-3" />
            </Button>
          </>
        ) : (
          <>
            <Input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onFocus={() => setOpen(true)}
              placeholder={placeholder || 'Rechercher un pays...'}
              className="border-0 p-0 h-auto focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </div>

      {/* Dropdown */}
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-lg max-h-[300px] overflow-y-auto">
          {loading ? (
            <div className="px-3 py-6 text-center text-sm text-muted-foreground">Chargement...</div>
          ) : countries.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-muted-foreground">Aucun pays trouvé</div>
          ) : (
            countries.map((country) => {
              const isSelected = selected?.code === country.code;
              return (
                <button
                  key={country.code}
                  type="button"
                  onClick={() => handleSelect(country)}
                  className={cn(
                    'flex items-center gap-3 w-full px-3 py-2 text-sm text-left hover:bg-accent hover:text-accent-foreground transition-colors',
                    isSelected && 'bg-accent/50 font-medium',
                  )}
                >
                  <span className="text-lg">{country.flag}</span>
                  <span className="flex-1">{country.name}</span>
                  {isSelected && (
                    <Badge variant="secondary" className="text-xs">Sélectionné</Badge>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
