export interface PaginatedResponse<T> {
    data: T[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}
export interface ApiError {
    message: string;
    code?: string;
    details?: Record<string, string[]>;
}
export interface SearchParams {
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    filters?: Record<string, string>;
}
//# sourceMappingURL=api.d.ts.map