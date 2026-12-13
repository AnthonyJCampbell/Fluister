// SPEC §5.7: user-facing text for the models (owner S20). Download errors come from messages.ts.
import type { StringTable } from './types';

export const models = {
  description: 'Speech models run on this computer. Download one, then choose it to dictate with.',
  listLabel: 'Speech models',
  loadFailed: "Couldn't read the list of models. Close Settings and open it again.",
  showAll: 'Show all models',
  labels: {
    recommended: 'Recommended',
    slow: 'Slow on most laptops',
    builtIn: 'Built in',
    active: 'In use',
    notDownloaded: 'Not downloaded',
    ready: 'Ready',
  },
  engines: {
    parakeet: 'Parakeet',
    whisper: 'Whisper',
  },
  /** {speed} is the measured real-time factor, e.g. "0.40". */
  speed: 'Measured speed: {speed} × real time',
  speedUnknown: 'Speed not measured yet',
  actions: {
    download: 'Download',
    cancel: 'Cancel',
    delete: 'Delete',
    use: 'Use',
    retry: 'Retry',
  },
  /** {percent}, {done}, {total} */
  downloading: 'Downloading {percent}% ({done} of {total})',
  verifying: 'Checking the download…',
  failed: {
    unknown_model: 'That model is not in the list.',
    cancelled: 'Download cancelled.',
    use: "That model didn't start. Pick another or try again.",
    delete: "Couldn't delete that model. Close other programs that use it and try again.",
  },
  confirmDelete: {
    title: 'Delete this model?',
    /** {name} */
    body: '{name} will be removed from this computer. You can download it again later.',
    confirm: 'Delete',
    cancel: 'Keep',
  },
  /** Texts for role="status". {name} */
  status: {
    downloaded: '{name} is ready.',
    deleted: '{name} was deleted.',
    nowUsing: 'Now using {name}.',
  },
} as const satisfies StringTable;
