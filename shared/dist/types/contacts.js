export const CONTACT_CHANNELS = ['phone', 'email'];
/**
 * Types proposés pour un numéro de téléphone, **dans l'ordre d'affichage du
 * menu**. `urgent` et `pnia` s'ajoutent aux trois valeurs historiques, qui
 * gardent exactement leur sémantique.
 */
export const PHONE_LABELS = ['professionnel', 'personnel', 'autre', 'urgent', 'pnia'];
/**
 * Types proposés pour une adresse email — inchangés. `urgent` et `pnia`
 * qualifient un numéro, pas une adresse : les proposer ici n'aurait pas de
 * sens et ferait apparaître un masque téléphonique sur un champ email.
 */
export const EMAIL_LABELS = ['personnel', 'professionnel', 'autre'];
/**
 * Ensemble des libellés stockables, tous canaux confondus. Sert aux contrôles
 * d'appartenance (import, validation) ; l'ordre n'y a pas de sens.
 */
export const CONTACT_LABELS = PHONE_LABELS;
// ---------------------------------------------------------------------------
// Masques de saisie
// ---------------------------------------------------------------------------
/** Découpage du numéro PNIA : 3 + 2 + 2 + 2 + 3 = 12 chiffres. */
export const PNIA_GROUPS = [3, 2, 2, 2, 3];
export const PNIA_DIGIT_COUNT = 12;
/** Découpage d'un numéro national : 2 + 2 + 2 + 2 + 2 = 10 chiffres. */
export const NATIONAL_GROUPS = [2, 2, 2, 2, 2];
export const NATIONAL_DIGIT_COUNT = 10;
/**
 * Regroupe les chiffres d'une saisie selon un découpage donné.
 *
 * Tolérant en entrée, strict en sortie : tout ce qui n'est pas un chiffre est
 * retiré, le surplus est tronqué, les espaces sont replacés aux bons endroits.
 * Une saisie partielle produit un résultat partiel mais déjà correctement
 * espacé (`12345` -> `123 45` en PNIA), sans quoi les espaces apparaîtraient
 * par à-coups pendant la frappe.
 */
function groupDigits(raw, groups, max) {
    const digits = raw.replace(/\D/g, '').slice(0, max);
    const parts = [];
    let cursor = 0;
    for (const size of groups) {
        if (cursor >= digits.length)
            break;
        parts.push(digits.slice(cursor, cursor + size));
        cursor += size;
    }
    return parts.join(' ');
}
/** Masque PNIA — `xxx xx xx xx xxx`. */
export function formatPniaNumber(raw) {
    return groupDigits(raw, PNIA_GROUPS, PNIA_DIGIT_COUNT);
}
/** Masque national — `xx xx xx xx xx`. */
export function formatNationalPhone(raw) {
    return groupDigits(raw, NATIONAL_GROUPS, NATIONAL_DIGIT_COUNT);
}
/** `true` si la valeur est un numéro PNIA complet et correctement formaté. */
export function isValidPniaNumber(value) {
    return /^\d{3} \d{2} \d{2} \d{2} \d{3}$/.test(value.trim());
}
/**
 * Types valides pour un canal donné.
 *
 * `urgent` et `pnia` qualifient un numéro : les accepter sur une adresse
 * email n'aurait pas de sens, et le pipeline d'import comme le formulaire
 * doivent le refuser de la même façon.
 */
export function labelsForChannel(channel) {
    return channel === 'phone' ? PHONE_LABELS : EMAIL_LABELS;
}
/** `true` si ce type de contact exige un mot-clé. */
export function contactRequiresKeyword(label) {
    return label === 'autre';
}
/** `true` si ce type de contact impose le masque PNIA. */
export function contactUsesPniaMask(label) {
    return label === 'pnia';
}
/** `true` si ce type de contact impose le masque national `xx xx xx xx xx`. */
export function contactUsesNationalMask(label) {
    return label === 'professionnel' || label === 'personnel';
}
/**
 * Applique au numéro le masque correspondant à son type.
 *
 * `autre` et `urgent` sont rendus tels quels : leur saisie est libre par
 * définition.
 *
 * Un numéro commençant par `+` échappe aussi au masque, quel que soit le
 * type. Un indicatif international ne se découpe pas en paires, et surtout un
 * masque qui retire le `+` rendrait ces numéros impossibles à saisir — le
 * masque doit mettre en forme, jamais empêcher.
 */
export function formatPhoneValue(label, raw) {
    if (raw.trimStart().startsWith('+'))
        return raw;
    if (contactUsesPniaMask(label))
        return formatPniaNumber(raw);
    if (contactUsesNationalMask(label))
        return formatNationalPhone(raw);
    return raw;
}
/**
 * Contrôle des DEUX règles bloquantes, et d'elles seules.
 *
 * `professionnel` et `personnel` reçoivent un masque d'AFFICHAGE
 * (`xx xx xx xx xx`) mais aucune contrainte de longueur : la base contient
 * déjà des numéros à 8 et 9 chiffres, exiger 10 les rendrait non modifiables.
 * `urgent` reste entièrement libre.
 *
 * Partagé entre le formulaire (qui bloque la soumission) et l'API (qui refuse
 * l'écriture), pour que les deux disent exactement la même chose.
 */
export function validateContacts(contacts) {
    const issues = [];
    contacts.forEach((contact, index) => {
        if (contact.value.trim() === '')
            return; // ligne vide : ignorée à l'envoi
        // Les deux règles portent sur un NUMÉRO. Les appliquer à un email
        // rendrait une adresse de type « Autre » impossible à enregistrer : la
        // ligne email n'offre pas de champ Mot-clé, l'utilisateur n'aurait aucun
        // moyen de débloquer le formulaire.
        if (contact.channel !== 'phone')
            return;
        if (contactUsesPniaMask(contact.label) && !isValidPniaNumber(contact.value)) {
            issues.push({
                index,
                message: 'Un numéro PNIA doit comporter 12 chiffres au format xxx xx xx xx xxx.',
            });
        }
        if (contactRequiresKeyword(contact.label) && !contact.keyword?.trim()) {
            issues.push({
                index,
                message: 'Le mot-clé est obligatoire pour le type « Autre ».',
            });
        }
    });
    return issues;
}
//# sourceMappingURL=contacts.js.map