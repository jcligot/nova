export interface Category {
    id: number;
    name: string;
    label: string;
    description: string | null;
    icon: string | null;
    color: string | null;
    order: number;
    visible: boolean;
    createdAt: string;
    updatedAt: string;
}
export interface CreateCategory {
    name: string;
    label: string;
    description?: string;
    icon?: string;
    color?: string;
    order?: number;
    visible?: boolean;
}
export interface UpdateCategory extends Partial<CreateCategory> {
}
export interface CategoryWithFields extends Category {
    fields: import('./fields').FieldDefinition[];
}
//# sourceMappingURL=categories.d.ts.map