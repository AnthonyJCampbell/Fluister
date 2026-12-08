// lint-as: packages/desktop/src/settings/fixture.tsx
// expect: fluister/no-jsx-string-literals=10
declare const b: boolean;
export const Page = () => (
  <main>
    <h1>General</h1>
    <p>{'Press the shortcut'}</p>
    <p>{`Writing…`}</p>
    <button aria-label="Close" />
    <img alt="Fluister logo" src="x.png" />
    <input placeholder={'Search history'} />
    <div title={`Één idee`} />
    <p>{b ? 'Saving' : 'Save'}</p>
    <div title={b ? 'Yes' : 'No'} />
    <p>{b && 'Ready now'}</p>
  </main>
);
