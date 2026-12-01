export interface KnexQuery<T = unknown> {
  (table: string): KnexQueryBuilder<T>;
  transaction<TValue>(handler: (trx: KnexQuery<T>) => Promise<TValue>, options?: Record<string, unknown>): Promise<TValue>;
}
export interface KnexQueryBuilder<T = unknown> {
  where(filter: Record<string, unknown>): this;
  whereIn(field: string, values: readonly unknown[]): this;
  whereNot(filter: Record<string, unknown>): this;
  forUpdate(): this;
  first(...fields: string[]): Promise<T | undefined>;
  select(...fields: string[]): Promise<T[]>;
  insert(value: unknown): Promise<unknown>;
  update(value: unknown): Promise<unknown>;
  delete(): Promise<unknown>;
  orderBy(field: string, direction?: string): this;
  limit(value: number): this;
}
export type Knex = KnexQuery;
