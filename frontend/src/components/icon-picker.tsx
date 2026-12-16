import { useEffect, useMemo, useRef, useState } from 'react';
import {
  // === Curated icon set (Lucide). Add new icons by importing them here AND
  // === adding the same name to ICON_LIBRARY below. Tree-shaking keeps the
  // === bundle to only the icons referenced explicitly.
  Activity, AlertCircle, Anchor, Archive, Award, Backpack, Banknote,
  BarChart3, Beaker, Bell, Bike, Book, BookOpen, Bookmark, Box, Briefcase,
  Building, Building2, Bus, Calculator, Calendar, Camera, Car,
  CheckCircle, ChevronDown, Church, Circle, Clipboard, Clock, Cloud, Code,
  Coffee, Cog, Compass, Contact, CreditCard, Database, DollarSign, Euro,
  Eye, Factory, File, FileText, Flag, Flame, Flower, Folder, FolderOpen,
  Footprints, Gauge, Gem, Gift, Globe, GraduationCap, Hammer, HardDrive,
  HardHat, Headphones, Heart, Home, Hospital, Hotel, Image as ImageIcon,
  Inbox, Info, Key, Landmark, Laptop, Layers, Leaf, Library, LifeBuoy,
  Lightbulb, LineChart, Link as LinkIcon, List, Lock, Mail, Map, MapPin,
  Megaphone, MessageCircle, Mic, Monitor, Moon, Mountain, Music, Newspaper,
  Package, Palette, Paperclip, Pencil, Phone, PieChart, Pill, Pizza,
  Plane, Plus, Printer, Puzzle, Receipt, Rocket, Save, School, Scissors,
  Search, Send, Server, Settings, Share2, Shield, ShoppingBag,
  ShoppingCart, Smartphone, Smile, Sparkles, Star, Store, Sun, Tag,
  Target, Tent, Terminal, ThumbsUp, Ticket, Train, TreeDeciduous, Trophy,
  Truck, Tv, User, Users, Utensils, Wallet, Watch, Wifi, Wind, Wine,
  Wrench, X, Zap,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Curated subset of Lucide icons relevant to a directory app. Each entry
 * is keyed by the PascalCase Lucide component name so the database stores
 * a stable string that can be resolved back at render time.
 *
 * Adding an icon = (1) import it above (2) add the same name here. The
 * keys MUST match the lucide-react export names exactly.
 */
const ICON_LIBRARY: Record<string, LucideIcon> = {
  Activity, AlertCircle, Anchor, Archive, Award, Backpack, Banknote,
  BarChart3, Beaker, Bell, Bike, Book, BookOpen, Bookmark, Box, Briefcase,
  Building, Building2, Bus, Calculator, Calendar, Camera, Car, CheckCircle,
  Church, Circle, Clipboard, Clock, Cloud, Code, Coffee, Cog, Compass,
  Contact, CreditCard, Database, DollarSign, Euro, Eye, Factory, File,
  FileText, Flag, Flame, Flower, Folder, FolderOpen, Footprints, Gauge,
  Gem, Gift, Globe, GraduationCap, Hammer, HardDrive, HardHat, Headphones,
  Heart, Home, Hospital, Hotel, Image: ImageIcon, Inbox, Info, Key,
  Landmark, Laptop, Layers, Leaf, Library, LifeBuoy, Lightbulb, LineChart,
  Link: LinkIcon, List, Lock, Mail, Map, MapPin, Megaphone, MessageCircle,
  Mic, Monitor, Moon, Mountain, Music, Newspaper, Package, Palette,
  Paperclip, Pencil, Phone, PieChart, Pill, Pizza, Plane, Plus, Printer,
  Puzzle, Receipt, Rocket, Save, School, Scissors, Search, Send, Server,
  Settings, Share2, Shield, ShoppingBag, ShoppingCart, Smartphone, Smile,
  Sparkles, Star, Store, Sun, Tag, Target, Tent, Terminal, ThumbsUp,
  Ticket, Train, TreeDeciduous, Trophy, Truck, Tv, User, Users, Utensils,
  Wallet, Watch, Wifi, Wind, Wine, Wrench, Zap,
};

const ICON_NAMES = Object.keys(ICON_LIBRARY).sort();

/**
 * Looks up a Lucide icon component by its PascalCase name. Returns null
 * when the name is not part of the curated library — callers should fall
 * back to a placeholder.
 */
export function getIconByName(name: string | null | undefined): LucideIcon | null {
  if (!name) return null;
  return ICON_LIBRARY[name] ?? null;
}

export interface IconPickerProps {
  /** Current PascalCase icon name (e.g. "Building"). Empty/undefined = none. */
  value?: string;
  /** Called with the new icon name, or '' to clear the selection. */
  onChange: (name: string) => void;
  placeholder?: string;
  /** Optional extra classes on the trigger button. */
  className?: string;
  disabled?: boolean;
}

/**
 * Visual icon picker bound to the curated Lucide set.
 *
 * - Trigger displays the currently-selected icon next to its name.
 * - Click opens a popover with a search field and a grid of preview icons.
 * - Click on an icon commits the value and closes the popover.
 * - Click on the × clears the selection.
 */
export function IconPicker({
  value,
  onChange,
  placeholder = 'Choisir une icône…',
  className,
  disabled,
}: IconPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const Current = getIconByName(value);

  const filteredNames = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ICON_NAMES;
    return ICON_NAMES.filter((name) => name.toLowerCase().includes(q));
  }, [query]);

  // Close on outside click.
  useEffect(() => {
    function handler(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Reset the query when the popover closes so re-opening starts clean.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          'flex h-10 w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm',
          'ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="flex h-5 w-5 items-center justify-center text-muted-foreground">
          {Current ? <Current className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
        </span>
        <span className={cn('flex-1 truncate text-left', !value && 'text-muted-foreground')}>
          {value || placeholder}
        </span>
        {value && (
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            aria-label="Effacer l'icône"
            className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </span>
        )}
        <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-md border bg-popover shadow-md"
          role="dialog"
          aria-label="Sélecteur d'icônes"
        >
          <div className="border-b p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher (ex: building)"
                className="h-9 pl-8"
              />
            </div>
          </div>

          {filteredNames.length === 0 ? (
            <div className="px-3 py-4 text-center text-sm text-muted-foreground">
              Aucune icône ne correspond à « {query} »
            </div>
          ) : (
            <div
              className="grid grid-cols-8 gap-1 overflow-auto p-2"
              style={{ maxHeight: '15rem' }}
            >
              {filteredNames.map((name) => {
                const Icon = ICON_LIBRARY[name];
                const selected = name === value;
                return (
                  <Button
                    key={name}
                    type="button"
                    variant={selected ? 'secondary' : 'ghost'}
                    size="icon"
                    onClick={() => {
                      onChange(name);
                      setOpen(false);
                    }}
                    className={cn('h-8 w-8', selected && 'ring-2 ring-ring')}
                    title={name}
                    aria-label={name}
                  >
                    <Icon className="h-4 w-4" />
                  </Button>
                );
              })}
            </div>
          )}

          <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">
            {filteredNames.length} icône{filteredNames.length > 1 ? 's' : ''} •{' '}
            <a
              href="https://lucide.dev/icons"
              target="_blank"
              rel="noreferrer"
              className="hover:underline"
            >
              Catalogue Lucide
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
