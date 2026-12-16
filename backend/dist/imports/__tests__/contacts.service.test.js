import { describe, expect, it } from 'vitest';
import { coerceContact, describeContactTarget, suggestContactMapping, validateContactMapping, } from '../contacts.service.js';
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
    it.each(['Nom', 'Compagnie', 'IMO', 'Numero', 'Num', 'Pavillon', 'Fonction'])('ne propose rien pour « %s »', (column) => {
        expect(suggestContactMapping([column], {}).contactMapping).toEqual({});
    });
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
        expect(contactSuggestions[0].matched).toBe('channel');
    });
    it('signale quand canal ET libelle ont ete reconnus', () => {
        const { contactSuggestions } = suggestContactMapping(['Mail perso'], {});
        expect(contactSuggestions[0].matched).toBe('channel+label');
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
            'Tel pro': { channel: 'phone', label: 'professionnel' },
        };
        expect(validateContactMapping(input, columns, {})).toEqual(input);
    });
    it('ecarte une colonne absente du fichier', () => {
        const input = { Fantome: { channel: 'phone', label: 'autre' } };
        expect(validateContactMapping(input, columns, {})).toEqual({});
    });
    it('laisse le champ dynamique gagner sur la coordonnee', () => {
        const input = {
            'Tel pro': { channel: 'phone', label: 'professionnel' },
        };
        expect(validateContactMapping(input, columns, { 'Tel pro': 12 })).toEqual({});
    });
    it('ecarte un canal ou un libelle inconnu', () => {
        const input = {
            'Tel pro': { channel: 'fax', label: 'professionnel' },
            'Mail perso': { channel: 'email', label: 'urgent' },
        };
        expect(validateContactMapping(input, columns, {})).toEqual({});
    });
    it('accepte l absence de mapping (jobs anterieurs a la colonne)', () => {
        expect(validateContactMapping(null, columns, {})).toEqual({});
        expect(validateContactMapping(undefined, columns, {})).toEqual({});
    });
});
describe('coerceContact', () => {
    const phonePro = { channel: 'phone', label: 'professionnel' };
    const emailPerso = { channel: 'email', label: 'personnel' };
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
        expect(describeContactTarget({ channel: 'phone', label: 'professionnel' })).toBe('Telephone professionnel');
        expect(describeContactTarget({ channel: 'email', label: 'personnel' })).toBe('Email personnel');
    });
});
//# sourceMappingURL=contacts.service.test.js.map