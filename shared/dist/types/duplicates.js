/**
 * Bornes du seuil acceptees par l'API.
 *
 * En dessous de 0,5 tout ressemble a tout : le rapport devient une liste de
 * paires au hasard, et l'operateur perd confiance en l'outil. 1 est l'egalite
 * stricte apres normalisation — utile pour ne voir que les doublons parfaits.
 */
export const DUPLICATE_THRESHOLD_MIN = 0.5;
export const DUPLICATE_THRESHOLD_MAX = 1;
/**
 * Reglages proposes par l'interface. Nommes plutot que numeriques : « 0,82 »
 * ne veut rien dire pour qui n'a pas lu l'algorithme, « Equilibre » si.
 */
export const DUPLICATE_THRESHOLD_PRESETS = [
    { value: 0.92, label: 'Strict', hint: 'Quasi identiques uniquement' },
    { value: 0.8, label: 'Équilibré', hint: 'Fautes de frappe et abréviations' },
    { value: 0.65, label: 'Large', hint: 'Beaucoup de bruit, à relire' },
];
//# sourceMappingURL=duplicates.js.map