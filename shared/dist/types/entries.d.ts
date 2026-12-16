import type { EntryContact } from './contacts.js';
export interface Entry {
    id: number;
    categoryId: number;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
}
export interface EntryValue {
    id: number;
    entryId: number;
    fieldId: number;
    value: string;
    createdAt: string;
}
export interface EntryWithValues extends Entry {
    values: Record<number, string>;
    contacts: EntryContact[];
}
export interface CreateEntry {
    categoryId: number;
    values: Record<number, string>;
    contacts?: EntryContact[];
}
export interface UpdateEntry {
    values: Record<number, string>;
    contacts?: EntryContact[];
}
//# sourceMappingURL=entries.d.ts.map