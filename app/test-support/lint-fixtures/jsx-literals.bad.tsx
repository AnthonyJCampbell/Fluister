// lint-as: packages/desktop/src/settings/fixture.tsx
// expect: fluister/no-jsx-string-literals=7
export const Page = () => (
  <main>
    <h1>General</h1>
    <p>{'Press the shortcut'}</p>
    <p>{`Writing…`}</p>
    <button aria-label="Close" />
    <img alt="Fluister logo" src="x.png" />
    <input placeholder={'Search history'} />
    <div title={`Één idee`} />
  </main>
);
