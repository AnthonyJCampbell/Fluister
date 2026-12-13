// The History page alone, in a window of the e2e harness (the Settings window does not list it yet).
import { defaultSettings } from '../../../packages/core/src/settings/defaults';
import { createRoot } from 'react-dom/client';
import { HistoryPage } from '../../../packages/desktop/src/settings/pages/history/history-page';
import { ThemeProvider } from '../../../packages/desktop/src/ui';

const state = { settings: defaultSettings, saveFailed: false, update: () => Promise.resolve() };

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <main style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <HistoryPage state={state} headingRef={null} goTo={() => undefined} />
    </main>
  </ThemeProvider>,
);
