/** Settings that come from the editor, not the file. Keys are the `org.*` setting names. */
export interface Config {
  get<T>(key: string, fallback: T): T;
}

export const configOf = (values: Record<string, unknown> = {}): Config => ({
  get: <T>(key: string, fallback: T): T =>
    key in values ? (values[key] as T) : fallback,
});
