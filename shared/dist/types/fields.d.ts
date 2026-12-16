export declare const FIELD_TYPES: readonly ["text", "number", "email", "phone", "url", "date", "select", "multiselect", "boolean", "textarea", "pavillon"];
export type FieldType = (typeof FIELD_TYPES)[number];
export interface FieldDefinition {
    id: number;
    categoryId: number;
    name: string;
    label: string;
    type: FieldType;
    required: boolean;
    /**
     * Marque le champ comme discriminant : deux entrées de la même catégorie ne
     * peuvent pas porter la même valeur. Non contraint au niveau SQL (les
     * valeurs vivent toutes dans `entry_values.value`) — l'unicité est vérifiée
     * applicativement, notamment par le pipeline d'import.
     */
    unique: boolean;
    placeholder: string | null;
    options: string[] | null;
    order: number;
    visible: boolean;
    createdAt: string;
}
export interface CreateFieldDefinition {
    categoryId: number;
    name: string;
    label: string;
    type: FieldType;
    required?: boolean;
    unique?: boolean;
    placeholder?: string;
    options?: string[];
    order?: number;
    visible?: boolean;
}
export interface UpdateFieldDefinition extends Partial<CreateFieldDefinition> {
}
export interface ReorderFieldsRequest {
    fieldIds: number[];
}
//# sourceMappingURL=fields.d.ts.map