import { CONTACT_CHANNELS, CONTACT_LABELS } from '@annumica/shared';
import { coerceValue } from './coercion.js';
import { normalizeLabel } from './text.js';
/**
 * Ciblage du panneau « Coordonnees » (`entry_contacts`) par l'import.
 *
 * Ces coordonnees ne sont PAS des champs dynamiques : table dediee, editeur
 * dedie, presentes sur toutes les categories. Elles ont donc leur propre
 * mapping, leur propre detection automatique et leurs propres regles — en
 * particulier, plusieurs colonnes peuvent viser la meme cible (« Tel 1 » et
 * « Tel 2 » sont deux numeros professionnels legitimes), ce qu'un champ
 * dynamique n'autorise jamais.
 */
const CHANNEL_LABELS = {
    phone: 'Telephone',
    email: 'Email',
};
const LABEL_LABELS = {
    personnel: 'personnel',
    professionnel: 'professionnel',
    autre: 'autre',
};
/** Libelle lisible d'une cible, pour les messages d'erreur. */
export function describeContactTarget(target) {
    return `${CHANNEL_LABELS[target.channel]} ${LABEL_LABELS[target.label]}`;
}
// --- Detection automatique -------------------------------------------------
/**
 * Indices de canal.
 *
 * Volontairement restrictif : `numero` et `num` en sont absents alors qu'ils
 * designent souvent un telephone, parce qu'ils designent tout aussi souvent
 * autre chose (un numero IMO, un matricule). Une detection qui se trompe coute
 * plus cher qu'une detection qui s'abstient : l'utilisateur voit une colonne
 * non mappee et la corrige, alors qu'un mauvais rattachement passe inapercu.
 */
const CHANNEL_HINTS = [
    { channel: 'phone', tokens: ['telephone', 'tel', 'phone', 'portable', 'mobile', 'gsm', 'fixe'] },
    { channel: 'email', tokens: ['email', 'e-mail', 'mail', 'courriel', 'mel'] },
];
const LABEL_HINTS = [
    { label: 'professionnel', tokens: ['professionnel', 'professionnelle', 'pro', 'bureau', 'travail', 'work', 'societe', 'entreprise'] },
    { label: 'personnel', tokens: ['personnel', 'personnelle', 'perso', 'prive', 'privee', 'domicile', 'maison', 'home', 'personal'] },
    { label: 'autre', tokens: ['autre', 'other', 'secondaire'] },
];
/**
 * Le libelle par defaut quand le canal est reconnu mais pas le contexte.
 * `professionnel` plutot que `autre` : c'est ce que pose l'editeur manuel a la
 * creation d'un contact, et un annuaire metier est professionnel par nature.
 */
const DEFAULT_LABEL = 'professionnel';
/** Decoupe un en-tete en jetons comparables (`Tel. pro` -> ['tel', 'pro']). */
function tokenize(column) {
    return normalizeLabel(column)
        .split(/[^a-z0-9-]+/)
        .filter((token) => token !== '');
}
function detectTarget(column) {
    const tokens = tokenize(column);
    if (tokens.length === 0)
        return null;
    const channel = CHANNEL_HINTS.find((hint) => tokens.some((token) => hint.tokens.includes(token)))?.channel;
    if (channel === undefined)
        return null;
    const label = LABEL_HINTS.find((hint) => tokens.some((token) => hint.tokens.includes(token)))?.label;
    return {
        target: { channel, label: label ?? DEFAULT_LABEL },
        matched: label === undefined ? 'channel' : 'channel+label',
    };
}
/**
 * Propose des coordonnees pour les colonnes NON deja rattachees a un champ.
 *
 * Le mapping des champs dynamiques est prioritaire : si la categorie declare un
 * champ « Email », la colonne `Email` lui revient, et la detection de
 * coordonnees ne la reconsidere pas. C'est ce qui garantit que l'ajout de cette
 * fonctionnalite ne change aucun import qui fonctionnait deja.
 */
export function suggestContactMapping(columns, fieldMapping) {
    const contactMapping = {};
    const contactSuggestions = [];
    for (const column of columns) {
        if (fieldMapping[column] !== undefined)
            continue;
        const detected = detectTarget(column);
        if (!detected)
            continue;
        contactMapping[column] = detected.target;
        contactSuggestions.push({
            column,
            target: detected.target,
            matched: detected.matched,
        });
    }
    return { contactMapping, contactSuggestions };
}
/**
 * Nettoie un mapping de coordonnees fourni par le client : colonnes inconnues,
 * cibles invalides et conflits avec le mapping des champs sont ecartes.
 *
 * Comme pour `validateMapping`, on ecarte plutot qu'on ne rejette : une colonne
 * disparue entre deux etapes de l'assistant est un cas de concurrence banal.
 */
export function validateContactMapping(contactMapping, columns, fieldMapping) {
    const columnSet = new Set(columns);
    const cleaned = {};
    // `null` est un cas reel et non defensif : les jobs crees avant l'ajout de
    // la colonne `contact_mapping` n'en portent aucune valeur.
    for (const [column, target] of Object.entries(contactMapping ?? {})) {
        if (!columnSet.has(column))
            continue;
        // Une colonne ne peut pas alimenter a la fois un champ et une coordonnee :
        // le champ gagne, c'est la cible la plus explicitement choisie.
        if (fieldMapping[column] !== undefined)
            continue;
        if (!target || typeof target !== 'object')
            continue;
        if (!CONTACT_CHANNELS.includes(target.channel))
            continue;
        if (!CONTACT_LABELS.includes(target.label))
            continue;
        cleaned[column] = { channel: target.channel, label: target.label };
    }
    return cleaned;
}
// --- Validation des valeurs ------------------------------------------------
/**
 * Champ synthetique servant a reutiliser `coerceValue`.
 *
 * Les coordonnees doivent suivre EXACTEMENT les memes regles que les champs
 * dynamiques de type `phone` / `email` — emails en minuscules, telephones
 * limites aux caracteres plausibles. Fabriquer un `FieldDefinition` ici plutot
 * que de dupliquer ces regles garantit qu'elles ne divergeront jamais.
 */
function syntheticField(target) {
    return {
        id: -1,
        categoryId: -1,
        name: `${target.channel}_${target.label}`,
        label: describeContactTarget(target),
        type: target.channel === 'phone' ? 'phone' : 'email',
        required: false,
        unique: false,
        placeholder: null,
        options: null,
        order: 0,
        visible: true,
        createdAt: '',
    };
}
/** Valide et normalise une coordonnee. La valeur vide n'arrive jamais ici. */
export function coerceContact(raw, target, lookups) {
    return coerceValue(raw, syntheticField(target), lookups);
}
//# sourceMappingURL=contacts.service.js.map