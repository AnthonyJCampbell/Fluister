// SPEC §5.7: all English user-facing text, merged from the message table and one file per UI area.
import { history } from './history';
import { messages } from './messages';
import { models } from './models';
import { overlay } from './overlay';
import { settings } from './settings';
import { tray } from './tray';
import { welcome } from './welcome';

export const en = { messages, overlay, tray, settings, models, history, welcome } as const;
export type Strings = typeof en;
