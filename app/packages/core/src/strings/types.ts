// The shape of a UI-area string file (SPEC §5.7): text by key, or a nested group of texts.
export interface StringTable {
  readonly [key: string]: string | StringTable;
}
