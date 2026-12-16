export declare const CONTACT_CHANNELS: readonly ["phone", "email"];
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
/**
 * Types proposés pour un numéro de téléphone, **dans l'ordre d'affichage du
 * menu**. `urgent` et `pnia` s'ajoutent aux trois valeurs historiques, qui
 * gardent exactement leur sémantique.
 */
export declare const PHONE_LABELS: readonly ["professionnel", "personnel", "autre", "urgent", "pnia"];
/**
 * Types proposés pour une adresse email — inchangés. `urgent` et `pnia`
 * qualifient un numéro, pas une adresse : les proposer ici n'aurait pas de
 * sens et ferait apparaître un masque téléphonique sur un champ email.
 */
export declare const EMAIL_LABELS: readonly ["personnel", "professionnel", "autre"];
/**
 * Ensemble des libellés stockables, tous canaux confondus. Sert aux contrôles
 * d'appartenance (import, validation) ; l'ordre n'y a pas de sens.
 */
export declare const CONTACT_LABELS: readonly ["professionnel", "personnel", "autre", "urgent", "pnia"];
export type ContactLabel = (typeof CONTACT_LABELS)[number];
export interface EntryContact {
    id?: number;
    channel: ContactChannel;
    label: ContactLabel;
    value: string;
    /**
     * Mot-clé libre décrivant le numéro (« Astreinte », « Standard »…).
     * Obligatoire pour `autre`, `null` pour tous les autres types : c'est le
     * type qui porte le sens ailleurs.
     */
    keyword?: string | null;
    order: number;
}
/** Découpage du numéro PNIA : 3 + 2 + 2 + 2 + 3 = 12 chiffres. */
export declare const PNIA_GROUPS: readonly [3, 2, 2, 2, 3];
export declare const PNIA_DIGIT_COUNT = 12;
/** Découpage d'un numéro national : 2 + 2 + 2 + 2 + 2 = 10 chiffres. */
export declare const NATIONAL_GROUPS: readonly [2, 2, 2, 2, 2];
export declare const NATIONAL_DIGIT_COUNT = 10;
/** Masque PNIA — `xxx xx xx xx xxx`. */
export declare function formatPniaNumber(raw: string): string;
/** Masque national — `xx xx xx xx xx`. */
export declare function formatNationalPhone(raw: string): string;
/** `true` si la valeur est un numéro PNIA complet et correctement formaté. */
export declare function isValidPniaNumber(value: string): boolean;
/**
 * Types valides pour un canal donné.
 *
 * `urgent` et `pnia` qualifient un numéro : les accepter sur une adresse
 * email n'aurait pas de sens, et le pipeline d'import comme le formulaire
 * doivent le refuser de la même façon.
 */
export declare function labelsForChannel(channel: ContactChannel): readonly ContactLabel[];
/** `true` si ce type de contact exige un mot-clé. */
export declare function contactRequiresKeyword(label: ContactLabel): boolean;
/** `true` si ce type de contact impose le masque PNIA. */
export declare function contactUsesPniaMask(label: ContactLabel): boolean;
/** `true` si ce type de contact impose le masque national `xx xx xx xx xx`. */
export declare function contactUsesNationalMask(label: ContactLabel): boolean;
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
export declare function formatPhoneValue(label: ContactLabel, raw: string): string;
export interface ContactValidationIssue {
    /** Index dans le tableau soumis, pour pointer la ligne fautive. */
    index: number;
    message: string;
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
export declare function validateContacts(contacts: readonly EntryContact[]): ContactValidationIssue[];
//# sourceMappingURL=contacts.d.ts.map