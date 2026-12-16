import { Phone, Mail, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import type { EntryContact, ContactChannel, ContactLabel } from '@annumica/shared';
import {
  EMAIL_LABELS,
  PHONE_LABELS,
  contactRequiresKeyword,
  contactUsesNationalMask,
  contactUsesPniaMask,
  formatPhoneValue,
  isValidPniaNumber,
} from '@annumica/shared';

const channelLabels: Record<ContactChannel, string> = {
  phone: 'Téléphone',
  email: 'Email',
};

const labelLabels: Record<ContactLabel, string> = {
  personnel: 'Personnel',
  professionnel: 'Professionnel',
  autre: 'Autre',
  urgent: 'Urgent',
  pnia: 'PNIA',
};

/**
 * Classe appliquée au numéro selon son type.
 *
 * `urgent` s'affiche en rouge, à la saisie comme en consultation : c'est le
 * seul type dont l'intérêt est d'être repéré d'un coup d'œil dans une liste.
 * On réutilise le jeton `destructive` du thème plutôt qu'un rouge écrit en
 * dur — il est déjà défini pour les deux thèmes, et c'est le rouge de
 * l'application.
 *
 * La couleur ne porte jamais l'information seule : le type reste lisible dans
 * le menu déroulant à la saisie, et dans le badge en consultation.
 */
function phoneValueClass(label: ContactLabel): string | undefined {
  return label === 'urgent' ? 'text-destructive font-medium' : undefined;
}

interface ContactEditorProps {
  contacts: EntryContact[];
  onChange: (contacts: EntryContact[]) => void;
  readOnly?: boolean;
}

export function ContactEditor({ contacts, onChange, readOnly }: ContactEditorProps) {
  const phones = contacts.filter((c) => c.channel === 'phone');
  const emails = contacts.filter((c) => c.channel === 'email');

  if (readOnly) {
    return <ContactReadOnly phones={phones} emails={emails} />;
  }

  const addContact = (channel: ContactChannel) => {
    onChange([
      ...contacts,
      { channel, label: 'professionnel', value: '', keyword: null, order: contacts.length },
    ]);
  };

  const updateContact = (index: number, updates: Partial<EntryContact>) => {
    const next = contacts.map((c, i) => (i === index ? { ...c, ...updates } : c));
    onChange(next);
  };

  const removeContact = (index: number) => {
    onChange(contacts.filter((_, i) => i !== index));
  };

  /**
   * Changement de type d'un numéro.
   *
   * Trois effets, tous immédiats et sans rechargement :
   *  - vers PNIA : la valeur déjà saisie est reformatée au masque, sinon
   *    passer de `0612345678` à PNIA laisserait un numéro non conforme que
   *    seule une nouvelle frappe corrigerait ;
   *  - hors PNIA : la valeur est laissée telle quelle. Elle reste un numéro
   *    valide pour les autres types, et la « dé-formater » détruirait une
   *    saisie que l'utilisateur n'a pas demandé de modifier ;
   *  - hors « Autre » : le mot-clé est effacé. Le conserver ferait ressortir
   *    un libellé orphelin si l'utilisateur revenait sur « Autre » plus tard.
   */
  const changePhoneLabel = (index: number, label: ContactLabel) => {
    const current = contacts[index]!;
    updateContact(index, {
      label,
      // Le numéro déjà saisi est remis au masque du nouveau type, sinon
      // passer de `0612345678` à PNIA laisserait un numéro non conforme que
      // seule une nouvelle frappe corrigerait. `autre` et `urgent` le
      // rendent tel quel : leur saisie est libre.
      value: formatPhoneValue(label, current.value),
      keyword: contactRequiresKeyword(label) ? (current.keyword ?? '') : null,
    });
  };

  /** Saisie du numéro : le masque dépend du type, et de lui seul. */
  const changePhoneValue = (index: number, raw: string) => {
    const current = contacts[index]!;
    updateContact(index, { value: formatPhoneValue(current.label, raw) });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Coordonnées</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Phones */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-2">
              <Phone className="h-4 w-4" /> Téléphones
            </Label>
            <Button type="button" variant="outline" size="sm" onClick={() => addContact('phone')}>
              <Plus className="mr-1 h-3 w-3" /> Ajouter
            </Button>
          </div>
          {phones.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucun numéro de téléphone</p>
          )}
          {contacts.map((contact, idx) => {
            if (contact.channel !== 'phone') return null;
            const isPnia = contactUsesPniaMask(contact.label);
            const isNational = contactUsesNationalMask(contact.label);
            const needsKeyword = contactRequiresKeyword(contact.label);
            const pniaIncomplete =
              isPnia && contact.value.trim() !== '' && !isValidPniaNumber(contact.value);
            const keywordMissing =
              needsKeyword && contact.value.trim() !== '' && !contact.keyword?.trim();

            return (
              <div key={idx} className="space-y-2">
                <div className="flex items-center gap-2">
                  <Select
                    value={contact.label}
                    onValueChange={(v) => changePhoneLabel(idx, v as ContactLabel)}
                  >
                    <SelectTrigger className="w-[150px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PHONE_LABELS.map((l) => (
                        <SelectItem key={l} value={l}>{labelLabels[l]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="tel"
                    // `maxLength` = chiffres + espaces du masque : 16 pour
                    // PNIA (12 + 4), 14 pour le national (10 + 4). Laissé
                    // libre pour `autre` et `urgent`.
                    placeholder={
                      isPnia ? '123 45 67 89 012' : isNational ? '01 23 45 67 89' : '06 12 34 56 78'
                    }
                    inputMode={isPnia || isNational ? 'tel' : undefined}
                    maxLength={isPnia ? 16 : isNational ? 14 : undefined}
                    value={contact.value}
                    onChange={(e) => changePhoneValue(idx, e.target.value)}
                    className={cn('flex-1', phoneValueClass(contact.label))}
                    aria-invalid={pniaIncomplete}
                  />
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeContact(idx)}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>

                {/* Mot-clé : affiché uniquement pour « Autre ». */}
                {needsKeyword && (
                  <div className="flex items-center gap-2 pl-[158px]">
                    <Input
                      placeholder="Mot-clé (ex : Astreinte)"
                      value={contact.keyword ?? ''}
                      onChange={(e) => updateContact(idx, { keyword: e.target.value })}
                      className="flex-1"
                      aria-label="Mot-clé du numéro"
                      aria-invalid={keywordMissing}
                    />
                    <span className="w-10 shrink-0" aria-hidden="true" />
                  </div>
                )}

                {(pniaIncomplete || keywordMissing) && (
                  <p className="pl-[158px] text-xs text-destructive">
                    {pniaIncomplete
                      ? 'Format PNIA attendu : xxx xx xx xx xxx (12 chiffres).'
                      : 'Le mot-clé est obligatoire pour le type « Autre ».'}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <Separator />

        {/* Emails */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-2">
              <Mail className="h-4 w-4" /> Adresses email
            </Label>
            <Button type="button" variant="outline" size="sm" onClick={() => addContact('email')}>
              <Plus className="mr-1 h-3 w-3" /> Ajouter
            </Button>
          </div>
          {emails.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucune adresse email</p>
          )}
          {contacts.map((contact, idx) => {
            if (contact.channel !== 'email') return null;
            return (
              <div key={idx} className="flex items-center gap-2">
                <Select
                  value={contact.label}
                  onValueChange={(v) => updateContact(idx, { label: v as ContactLabel })}
                >
                  <SelectTrigger className="w-[150px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EMAIL_LABELS.map((l) => (
                      <SelectItem key={l} value={l}>{labelLabels[l]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="email"
                  placeholder="exemple@domaine.fr"
                  value={contact.value}
                  onChange={(e) => updateContact(idx, { value: e.target.value })}
                  className="flex-1"
                />
                <Button type="button" variant="ghost" size="icon" onClick={() => removeContact(idx)}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function ContactReadOnly({ phones, emails }: { phones: EntryContact[]; emails: EntryContact[] }) {
  if (phones.length === 0 && emails.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune coordonnée</p>;
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Coordonnées</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {phones.length > 0 && (
          <div className="space-y-2">
            <Label className="flex items-center gap-2 text-muted-foreground">
              <Phone className="h-4 w-4" /> Téléphones
            </Label>
            {phones.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                {/* Pour « Autre », c'est le mot-clé que l'utilisateur a saisi
                    qui décrit le numéro : afficher « Autre » à la place
                    perdrait la seule information utile de la ligne. */}
                <Badge variant="outline">
                  {c.keyword?.trim() || labelLabels[c.label as ContactLabel]}
                </Badge>
                <a
                  href={`tel:${c.value}`}
                  className={cn('hover:underline', phoneValueClass(c.label) ?? 'text-primary')}
                >
                  {c.value}
                </a>
              </div>
            ))}
          </div>
        )}
        {phones.length > 0 && emails.length > 0 && <Separator />}
        {emails.length > 0 && (
          <div className="space-y-2">
            <Label className="flex items-center gap-2 text-muted-foreground">
              <Mail className="h-4 w-4" /> Emails
            </Label>
            {emails.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <Badge variant="outline">{labelLabels[c.label as ContactLabel]}</Badge>
                <a href={`mailto:${c.value}`} className="text-primary hover:underline">{c.value}</a>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
