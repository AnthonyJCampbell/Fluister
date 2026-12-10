// lint-as: packages/desktop/src/settings/fixture.tsx
// expect: none
declare const strings: { title: string; close: string; search: string };
export const Page = () => (
  <main lang="en" className="page" role="status">
    <h1>{strings.title}</h1>
    <button aria-label={strings.close} type="button" />
    <input placeholder={strings.search} />
    <span> · </span>
    <span>{42}</span>
  </main>
);
