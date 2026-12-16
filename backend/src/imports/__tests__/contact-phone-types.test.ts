import { describe, expect, it } from 'vitest';
import {
  CONTACT_LABELS,
  EMAIL_LABELS,
  PHONE_LABELS,
  contactRequiresKeyword,
  contactUsesNationalMask,
  contactUsesPniaMask,
  formatNationalPhone,
  formatPhoneValue,
  formatPniaNumber,
  isValidPniaNumber,
  validateContacts,
  type EntryContact,
} from '@annumica/shared';

function phone(label: EntryContact['label'], value: string, keyword?: string | null): EntryContact {
  return { channel: 'phone', label, value, keyword: keyword ?? null, order: 0 };
}

describe('menu des types de numéro', () => {
  it('propose exactement les cinq valeurs, dans l’ordre attendu', () => {
    expect(PHONE_LABELS).toEqual(['professionnel', 'personnel', 'autre', 'urgent', 'pnia']);
  });

  it('laisse le menu des emails inchangé', () => {
    // `urgent` et `pnia` qualifient un numéro, pas une adresse.
    expect(EMAIL_LABELS).toEqual(['personnel', 'professionnel', 'autre']);
  });

  it('conserve les trois valeurs historiques comme libellés stockables', () => {
    for (const legacy of ['professionnel', 'personnel', 'autre']) {
      expect(CONTACT_LABELS as readonly string[]).toContain(legacy);
    }
  });
});

describe('formatPniaNumber', () => {
  it('applique le masque xxx xx xx xx xxx', () => {
    expect(formatPniaNumber('123456789012')).toBe('123 45 67 89 012');
  });

  it('espace la saisie au fur et à mesure de la frappe', () => {
    // Les espaces ne doivent pas apparaître par à-coups.
    expect(formatPniaNumber('1')).toBe('1');
    expect(formatPniaNumber('123')).toBe('123');
    expect(formatPniaNumber('1234')).toBe('123 4');
    expect(formatPniaNumber('12345')).toBe('123 45');
    expect(formatPniaNumber('1234567')).toBe('123 45 67');
    expect(formatPniaNumber('123456789')).toBe('123 45 67 89');
    expect(formatPniaNumber('12345678901')).toBe('123 45 67 89 01');
  });

  it('nettoie tout caractère non numérique', () => {
    expect(formatPniaNumber('12a3-45 67.89/012')).toBe('123 45 67 89 012');
    expect(formatPniaNumber('abc')).toBe('');
  });

  it('tronque au-delà de douze chiffres', () => {
    expect(formatPniaNumber('123456789012345')).toBe('123 45 67 89 012');
  });

  it('est idempotent sur une valeur déjà formatée', () => {
    // Important à l'édition d'une donnée existante : la relecture ne doit pas
    // décaler le masque.
    expect(formatPniaNumber('123 45 67 89 012')).toBe('123 45 67 89 012');
  });
});

describe('formatNationalPhone', () => {
  it('applique le masque xx xx xx xx xx', () => {
    expect(formatNationalPhone('0123456789')).toBe('01 23 45 67 89');
  });

  it('espace la saisie au fur et à mesure de la frappe', () => {
    expect(formatNationalPhone('0')).toBe('0');
    expect(formatNationalPhone('012')).toBe('01 2');
    expect(formatNationalPhone('01234')).toBe('01 23 4');
  });

  it('regroupe sans se plaindre un numéro plus court que dix chiffres', () => {
    // La base contient des numéros à 8 et 9 chiffres : ils doivent rester
    // saisissables et lisibles, pas être rejetés.
    expect(formatNationalPhone('026987552')).toBe('02 69 87 55 2');
    expect(formatNationalPhone('06852356')).toBe('06 85 23 56');
  });

  it('normalise un numéro déjà espacé autrement', () => {
    expect(formatNationalPhone('02 9845 36 98')).toBe('02 98 45 36 98');
  });

  it('tronque au-delà de dix chiffres', () => {
    expect(formatNationalPhone('01234567890123')).toBe('01 23 45 67 89');
  });
});

describe('formatPhoneValue', () => {
  it('n’applique un masque qu’aux types qui en ont un', () => {
    expect(formatPhoneValue('pnia', '123456789012')).toBe('123 45 67 89 012');
    expect(formatPhoneValue('professionnel', '0123456789')).toBe('01 23 45 67 89');
    expect(formatPhoneValue('personnel', '0123456789')).toBe('01 23 45 67 89');
  });

  it('laisse « autre » et « urgent » entièrement libres', () => {
    for (const label of ['autre', 'urgent'] as const) {
      expect(formatPhoneValue(label, '0123456789')).toBe('0123456789');
      expect(formatPhoneValue(label, '01 23 45 67 89')).toBe('01 23 45 67 89');
      expect(formatPhoneValue(label, 'poste 4412')).toBe('poste 4412');
    }
  });

  it('laisse intact un numéro international, quel que soit le type', () => {
    // Un masque qui retire le « + » rendrait ces numéros impossibles à
    // saisir : il doit mettre en forme, jamais empêcher.
    for (const label of ['professionnel', 'personnel', 'pnia', 'autre', 'urgent'] as const) {
      expect(formatPhoneValue(label, '+33 6 12 34 56 78')).toBe('+33 6 12 34 56 78');
    }
  });
});

describe('isValidPniaNumber', () => {
  it('accepte un numéro complet et correctement espacé', () => {
    expect(isValidPniaNumber('123 45 67 89 012')).toBe(true);
  });

  it('refuse un numéro incomplet, non espacé ou trop long', () => {
    expect(isValidPniaNumber('123 45 67 890')).toBe(false); // l'ancien format 10 chiffres
    expect(isValidPniaNumber('123 45 67 89 01')).toBe(false);
    expect(isValidPniaNumber('123456789012')).toBe(false);
    expect(isValidPniaNumber('123 45 67 89 0123')).toBe(false);
    expect(isValidPniaNumber('')).toBe(false);
  });
});

describe('le masque et le mot-clé sont strictement liés à leur type', () => {
  it('n’applique le masque PNIA qu’au type pnia', () => {
    for (const label of PHONE_LABELS) {
      expect(contactUsesPniaMask(label)).toBe(label === 'pnia');
    }
  });

  it('n’applique le masque national qu’aux types professionnel et personnel', () => {
    for (const label of PHONE_LABELS) {
      expect(contactUsesNationalMask(label)).toBe(
        label === 'professionnel' || label === 'personnel',
      );
    }
  });

  it('n’exige un mot-clé que pour le type autre', () => {
    for (const label of PHONE_LABELS) {
      expect(contactRequiresKeyword(label)).toBe(label === 'autre');
    }
  });

  it('couvre toutes les transitions demandées', () => {
    // Chaque transition se résume à ces deux prédicats : après un passage
    // vers `autre`, aucun masque PNIA ne peut rester actif.
    const transitions: [EntryContact['label'], EntryContact['label']][] = [
      ['pnia', 'autre'], ['pnia', 'professionnel'], ['pnia', 'personnel'], ['pnia', 'urgent'],
      ['autre', 'pnia'], ['autre', 'professionnel'], ['autre', 'personnel'], ['autre', 'urgent'],
      ['professionnel', 'pnia'], ['personnel', 'pnia'], ['urgent', 'pnia'],
    ];
    for (const [, to] of transitions) {
      expect(contactUsesPniaMask(to)).toBe(to === 'pnia');
      expect(contactRequiresKeyword(to)).toBe(to === 'autre');
      // Après un passage vers « Autre », plus aucun masque n'est actif.
      if (to === 'autre') {
        expect(formatPhoneValue(to, '123456789012')).toBe('123456789012');
      }
    }
  });
});

describe('validateContacts', () => {
  it('accepte un numéro PNIA correctement formaté', () => {
    expect(validateContacts([phone('pnia', '123 45 67 89 012')])).toEqual([]);
  });

  it('refuse un numéro PNIA incomplet', () => {
    const issues = validateContacts([phone('pnia', '123 45')]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toMatch(/PNIA/);
  });

  it('exige le mot-clé pour autre', () => {
    expect(validateContacts([phone('autre', '06 12 34 56 78')])).toHaveLength(1);
    expect(validateContacts([phone('autre', '06 12 34 56 78', '   ')])).toHaveLength(1);
    expect(validateContacts([phone('autre', '06 12 34 56 78', 'Astreinte')])).toEqual([]);
  });

  it('accepte n’importe quel format de numéro pour autre', () => {
    // Aucun masque ne doit s'appliquer à ce type.
    for (const value of ['0123456789', '01 23 45 67 89', '+33 6 12 34 56 78', 'poste 4412']) {
      expect(validateContacts([phone('autre', value, 'Standard')])).toEqual([]);
    }
  });

  it('n’impose aucune règle de LONGUEUR aux types historiques ni à urgent', () => {
    // `professionnel` et `personnel` reçoivent un masque d'affichage, mais
    // aucune contrainte bloquante : la base contient déjà des numéros à 8 et
    // 9 chiffres, les rejeter les rendrait non modifiables.
    for (const label of ['professionnel', 'personnel', 'urgent'] as const) {
      for (const value of ['0123456789', '01 23 45 67 89', '+33 6 12 34 56 78', '02 69 87 55 2']) {
        expect(validateContacts([phone(label, value)])).toEqual([]);
      }
    }
  });

  it('n’applique ses règles qu’aux numéros, jamais aux emails', () => {
    // La ligne email n'a pas de champ Mot-clé : exiger l'un rendrait une
    // adresse de type « Autre » impossible à enregistrer.
    const emailAutre = {
      channel: 'email' as const, label: 'autre' as const,
      value: 'contact@exemple.fr', keyword: null, order: 0,
    };
    expect(validateContacts([emailAutre])).toEqual([]);
  });

  it('ignore les lignes vides', () => {
    // Elles sont filtrées avant l'envoi ; les signaler produirait une erreur
    // sur une ligne que l'utilisateur vient juste d'ajouter.
    expect(validateContacts([phone('autre', ''), phone('pnia', '  ')])).toEqual([]);
  });

  it('pointe la ligne fautive par son index', () => {
    const issues = validateContacts([
      phone('professionnel', '0102030405'),
      phone('pnia', '12'),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.index).toBe(1);
  });
});
