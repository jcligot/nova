import { describe, expect, it } from 'vitest';
import {
  coerceContact,
  describeContactTarget,
  parsePhoneColumnHeader,
  suggestContactMapping,
  validateContactMapping,
} from '../contacts.service.js';
import { lookups } from './fixtures.js';

describe('suggestContactMapping - detection du canal', () => {
  it.each([
    ['Telephone', 'phone'],
    ['Tel', 'phone'],
    ['Tel.', 'phone'],
    ['Portable', 'phone'],
    ['Mobile', 'phone'],
    ['GSM', 'phone'],
    ['Ligne fixe', 'phone'],
    ['Email', 'email'],
    ['E-mail', 'email'],
    ['Mail', 'email'],
    ['Courriel', 'email'],
    ['Adresse mail', 'email'],
  ])('reconnait « %s » comme %s', (column, channel) => {
    const { contactMapping } = suggestContactMapping([column], {});
    expect(contactMapping[column]?.channel).toBe(channel);
  });

  it.each(['Nom', 'Compagnie', 'IMO', 'Numero', 'Num', 'Pavillon', 'Fonction'])(
    'ne propose rien pour « %s »',
    (column) => {
      expect(suggestContactMapping([column], {}).contactMapping).toEqual({});
    }
  );

  it('ne devine pas un telephone derriere « Numero »', () => {
    // Trop ambigu dans un annuaire maritime : un numero IMO n'est pas un
    // telephone, et un mauvais rattachement passe inapercu.
    expect(suggestContactMapping(['Numero IMO'], {}).contactMapping).toEqual({});
  });
});

describe('suggestContactMapping - detection du libelle', () => {
  it.each([
    ['Tel pro', 'professionnel'],
    ['Telephone professionnel', 'professionnel'],
    ['Tel bureau', 'professionnel'],
    ['Email perso', 'personnel'],
    ['Mail personnel', 'personnel'],
    ['Tel domicile', 'personnel'],
    ['Tel autre', 'autre'],
  ])('reconnait « %s » comme %s', (column, label) => {
    expect(suggestContactMapping([column], {}).contactMapping[column]?.label).toBe(label);
  });

  it('retombe sur professionnel quand seul le canal est reconnu', () => {
    const { contactMapping, contactSuggestions } = suggestContactMapping(['Telephone'], {});
    expect(contactMapping.Telephone).toEqual({ channel: 'phone', label: 'professionnel' });
    expect(contactSuggestions[0]!.matched).toBe('channel');
  });

  it('signale quand canal ET libelle ont ete reconnus', () => {
    const { contactSuggestions } = suggestContactMapping(['Mail perso'], {});
    expect(contactSuggestions[0]!.matched).toBe('channel+label');
  });
});

describe('suggestContactMapping - priorite au mapping des champs', () => {
  it('ignore une colonne deja rattachee a un champ dynamique', () => {
    // Garantit que l'ajout des coordonnees ne change aucun import qui
    // fonctionnait deja avec un champ de type email.
    const { contactMapping } = suggestContactMapping(['Email', 'Tel pro'], { Email: 7 });
    expect(contactMapping.Email).toBeUndefined();
    expect(contactMapping['Tel pro']).toBeDefined();
  });

  it('propose plusieurs colonnes vers la meme cible', () => {
    const { contactMapping } = suggestContactMapping(['Tel pro 1', 'Tel pro 2'], {});
    expect(contactMapping['Tel pro 1']).toEqual({ channel: 'phone', label: 'professionnel' });
    expect(contactMapping['Tel pro 2']).toEqual({ channel: 'phone', label: 'professionnel' });
  });
});

describe('validateContactMapping', () => {
  const columns = ['Tel pro', 'Mail perso'];

  it('conserve un mapping coherent', () => {
    const input = {
      'Tel pro': { channel: 'phone' as const, label: 'professionnel' as const },
    };
    expect(validateContactMapping(input, columns, {})).toEqual(input);
  });

  it('ecarte une colonne absente du fichier', () => {
    const input = { Fantome: { channel: 'phone' as const, label: 'autre' as const } };
    expect(validateContactMapping(input, columns, {})).toEqual({});
  });

  it('laisse le champ dynamique gagner sur la coordonnee', () => {
    const input = {
      'Tel pro': { channel: 'phone' as const, label: 'professionnel' as const },
    };
    expect(validateContactMapping(input, columns, { 'Tel pro': 12 })).toEqual({});
  });

  it('ecarte un canal ou un libelle inconnu', () => {
    const input = {
      'Tel pro': { channel: 'fax', label: 'professionnel' },
      'Mail perso': { channel: 'email', label: 'urgent' },
    } as never;
    expect(validateContactMapping(input, columns, {})).toEqual({});
  });

  it('accepte l absence de mapping (jobs anterieurs a la colonne)', () => {
    expect(validateContactMapping(null, columns, {})).toEqual({});
    expect(validateContactMapping(undefined, columns, {})).toEqual({});
  });
});

describe('parsePhoneColumnHeader', () => {
  it('ignore un en-tete qui ne designe pas un telephone', () => {
    expect(parsePhoneColumnHeader('Mail perso')).toBeNull();
    expect(parsePhoneColumnHeader('Nom')).toBeNull();
    expect(parsePhoneColumnHeader('')).toBeNull();
  });

  it.each([
    ['Tel pro', 'professionnel'],
    ['TELEPHONE PROFESSIONNEL', 'professionnel'],
    ['Tél. bureau', 'professionnel'],
    ['Tel perso', 'personnel'],
    ['Téléphone personnel', 'personnel'],
    ['Tel domicile', 'personnel'],
    ['Tel urgent', 'urgent'],
    ['Téléphone urgence', 'urgent'],
    ['Tel PNIA', 'pnia'],
    ['telephone pnia', 'pnia'],
    ['Tel autre', 'autre'],
    ['Tel secondaire', 'autre'],
  ])('classe « %s » en %s', (header, label) => {
    expect(parsePhoneColumnHeader(header)?.label).toBe(label);
  });

  it('est insensible a la casse et aux accents', () => {
    expect(parsePhoneColumnHeader('TÉLÉPHONE PRO')).toEqual(
      parsePhoneColumnHeader('telephone pro')
    );
  });

  it('retombe sur professionnel quand le canal est seul', () => {
    expect(parsePhoneColumnHeader('Telephone')).toEqual({
      label: 'professionnel',
      keyword: null,
      qualified: false,
    });
  });

  it('fait d un mot inconnu un mot-cle libre, dans sa forme d origine', () => {
    expect(parsePhoneColumnHeader('Tel Astreinte')).toEqual({
      label: 'autre',
      keyword: 'Astreinte',
      qualified: true,
    });
  });

  it('garde une expression de plusieurs mots telle quelle', () => {
    expect(parsePhoneColumnHeader('Téléphone Standard préfecture')?.keyword).toBe(
      'Standard préfecture'
    );
  });

  it('ne coupe pas les articles a l interieur d une expression', () => {
    expect(parsePhoneColumnHeader('Tel Standard de la préfecture')?.keyword).toBe(
      'Standard de la préfecture'
    );
  });

  it('retire les articles de tete, qui ne sont pas le mot-cle', () => {
    expect(parsePhoneColumnHeader('Téléphone de la préfecture')?.keyword).toBe('préfecture');
  });

  it('laisse le qualifiant explicite l emporter sur le mot-cle', () => {
    // « pro » est reconnu : le numero est professionnel, et un professionnel
    // ne porte pas de mot-cle.
    expect(parsePhoneColumnHeader('Tel pro astreinte')).toEqual({
      label: 'professionnel',
      keyword: null,
      qualified: true,
    });
  });

  it('ne fait pas un mot-cle d un simple numero d ordre', () => {
    // Cas documente : « Tel 1 » et « Tel 2 » sont deux numeros professionnels.
    expect(parsePhoneColumnHeader('Tel 1')?.label).toBe('professionnel');
    expect(parsePhoneColumnHeader('Tel 2')?.keyword).toBeNull();
    // Suffixe pose par `normalizeHeaders` sur un en-tete duplique.
    expect(parsePhoneColumnHeader('Telephone (2)')?.label).toBe('professionnel');
  });

  it('ne fait pas un mot-cle des mots qui structurent l en-tete', () => {
    expect(parsePhoneColumnHeader('Ligne fixe')?.label).toBe('professionnel');
    expect(parsePhoneColumnHeader('Numero de telephone')?.label).toBe('professionnel');
  });

  it('consomme tous les jetons de canal', () => {
    expect(parsePhoneColumnHeader('Telephone portable')?.label).toBe('professionnel');
  });

  it('borne le mot-cle a la taille de la colonne en base', () => {
    const keyword = parsePhoneColumnHeader('Tel ' + 'a'.repeat(200))?.keyword;
    expect(keyword).toHaveLength(100);
  });
});

describe('suggestContactMapping - mot-cle du numero', () => {
  it('porte le mot-cle sur la cible proposee', () => {
    const { contactMapping, contactSuggestions } = suggestContactMapping(['Tel Astreinte'], {});
    expect(contactMapping['Tel Astreinte']).toEqual({
      channel: 'phone',
      label: 'autre',
      keyword: 'Astreinte',
    });
    expect(contactSuggestions[0]!.matched).toBe('channel+label');
  });

  it('n ajoute aucune propriete quand il n y a pas de mot-cle', () => {
    // Garde-fou de non-regression : un `keyword: null` systematique alourdirait
    // le `contact_mapping` stocke et changerait la forme deja en base.
    expect(suggestContactMapping(['Tel pro'], {}).contactMapping['Tel pro']).toEqual({
      channel: 'phone',
      label: 'professionnel',
    });
  });

  it('reconnait desormais urgent et PNIA, que la detection ratait', () => {
    const { contactMapping } = suggestContactMapping(['Tel urgent', 'Tel PNIA'], {});
    expect(contactMapping['Tel urgent']?.label).toBe('urgent');
    expect(contactMapping['Tel PNIA']?.label).toBe('pnia');
  });
});

describe('validateContactMapping - mot-cle', () => {
  it('conserve le mot-cle sur un telephone autre', () => {
    const input = {
      'Tel pro': { channel: 'phone' as const, label: 'autre' as const, keyword: 'Astreinte' },
    };
    expect(validateContactMapping(input, ['Tel pro'], {})).toEqual(input);
  });

  it('efface un mot-cle qui a survecu a un changement de cible', () => {
    const input = {
      'Tel pro': {
        channel: 'phone' as const,
        label: 'professionnel' as const,
        keyword: 'Astreinte',
      },
    };
    expect(validateContactMapping(input, ['Tel pro'], {})).toEqual({
      'Tel pro': { channel: 'phone', label: 'professionnel' },
    });
  });

  it('n accepte pas de mot-cle sur un email', () => {
    const input = {
      'Mail perso': { channel: 'email' as const, label: 'autre' as const, keyword: 'Astreinte' },
    };
    expect(validateContactMapping(input, ['Mail perso'], {})).toEqual({
      'Mail perso': { channel: 'email', label: 'autre' },
    });
  });

  it('normalise les espaces et borne la longueur', () => {
    const input = {
      'Tel pro': {
        channel: 'phone' as const,
        label: 'autre' as const,
        keyword: '  Astreinte   nuit ',
      },
    };
    expect(validateContactMapping(input, ['Tel pro'], {})['Tel pro']?.keyword).toBe(
      'Astreinte nuit'
    );
  });
});

describe('coerceContact', () => {
  const phonePro = { channel: 'phone' as const, label: 'professionnel' as const };
  const emailPerso = { channel: 'email' as const, label: 'personnel' as const };

  it('applique aux coordonnees les memes regles qu aux champs typees', () => {
    expect(coerceContact('+33 6 12 34 56 78', phonePro, lookups)).toEqual({
      ok: true,
      value: '+33 6 12 34 56 78',
    });
    expect(coerceContact('Jean.DUPONT@Exemple.FR', emailPerso, lookups)).toEqual({
      ok: true,
      value: 'jean.dupont@exemple.fr',
    });
  });

  it('rejette une valeur invalide', () => {
    expect(coerceContact('appelez-moi', phonePro, lookups).ok).toBe(false);
    expect(coerceContact('abc@', emailPerso, lookups).ok).toBe(false);
  });
});

describe('describeContactTarget', () => {
  it('produit un libelle lisible pour les messages d erreur', () => {
    expect(describeContactTarget({ channel: 'phone', label: 'professionnel' })).toBe(
      'Telephone professionnel'
    );
    expect(describeContactTarget({ channel: 'email', label: 'personnel' })).toBe(
      'Email personnel'
    );
  });

  it('mentionne le mot-cle, seul moyen de distinguer deux colonnes autre', () => {
    expect(
      describeContactTarget({ channel: 'phone', label: 'autre', keyword: 'Astreinte' })
    ).toBe('Telephone autre « Astreinte »');
  });
});
