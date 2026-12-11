// Vite's `?worker&url` import: the module is built as its own file and the import is its URL (app://fluister/assets/…).
declare module '*?worker&url' {
  const url: string;
  export default url;
}
