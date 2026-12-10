// Shared components (SPEC §5.1): keycaps, setting row, page header, confirm dialog, status banner, brand mark.
// They hold no text of their own: every string arrives as a prop (SPEC §5.7).
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens as fluent,
  useId,
} from '@fluentui/react-components';
import { CheckmarkCircle20Filled, ErrorCircle20Filled, Info20Filled, Warning20Filled } from '@fluentui/react-icons';
import type { ReactNode, Ref } from 'react';
import { fontSize, minTarget, radius, spacing } from './tokens';

const useStyles = makeStyles({
  keycaps: { display: 'inline-flex', alignItems: 'center', gap: `${spacing.xs}px` },
  keycap: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: `${minTarget}px`,
    minHeight: `${minTarget}px`,
    boxSizing: 'border-box',
    paddingInline: `${spacing.s}px`,
    fontFamily: 'inherit',
    fontSize: `${fontSize.body}px`,
    fontWeight: fluent.fontWeightSemibold,
    color: fluent.colorNeutralForeground1,
    backgroundColor: fluent.colorNeutralBackground3,
    border: `1px solid ${fluent.colorNeutralStroke1}`,
    borderBottomWidth: '2px',
    borderRadius: `${radius.control}px`,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: `${spacing.l}px`,
    flexWrap: 'wrap',
    paddingBlock: `${spacing.m}px`,
    paddingInline: `${spacing.l}px`,
    backgroundColor: fluent.colorNeutralBackground1,
    border: `1px solid ${fluent.colorNeutralStroke2}`,
    borderRadius: `${radius.card}px`,
  },
  rowText: { display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, flex: '1 1 240px', minWidth: 0 },
  rowLabel: {
    fontSize: `${fontSize.body}px`,
    fontWeight: fluent.fontWeightSemibold,
    color: fluent.colorNeutralForeground1,
  },
  rowDescription: { fontSize: `${fontSize.caption}px`, color: fluent.colorNeutralForeground2 },
  rowControl: { display: 'flex', alignItems: 'center', gap: `${spacing.s}px`, flexWrap: 'wrap' },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: `${spacing.l}px`,
    flexWrap: 'wrap',
  },
  headerText: { display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, minWidth: 0 },
  h1: {
    margin: 0,
    fontSize: `${fontSize.title}px`,
    lineHeight: '36px',
    fontWeight: fluent.fontWeightSemibold,
    color: fluent.colorNeutralForeground1,
    ':focus-visible': { outline: `2px solid ${fluent.colorStrokeFocus2}`, outlineOffset: '2px' },
  },
  headerDescription: { margin: 0, fontSize: `${fontSize.body}px`, color: fluent.colorNeutralForeground2 },
  banner: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: `${spacing.m}px`,
    paddingBlock: `${spacing.m}px`,
    paddingInline: `${spacing.l}px`,
    borderRadius: `${radius.card}px`,
    ...shorthands.borderStyle('solid'),
    ...shorthands.borderWidth('1px'),
    fontSize: `${fontSize.body}px`,
  },
  bannerIcon: { flexShrink: 0, display: 'inline-flex', paddingBlockStart: '1px' },
  bannerText: { display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, minWidth: 0 },
  bannerTitle: { fontWeight: fluent.fontWeightSemibold },
  info: {
    backgroundColor: fluent.colorNeutralBackground3,
    ...shorthands.borderColor(fluent.colorNeutralStroke1),
    color: fluent.colorNeutralForeground1,
  },
  success: {
    backgroundColor: fluent.colorStatusSuccessBackground1,
    ...shorthands.borderColor(fluent.colorStatusSuccessBorder1),
    color: fluent.colorNeutralForeground1,
  },
  warning: {
    backgroundColor: fluent.colorStatusWarningBackground1,
    ...shorthands.borderColor(fluent.colorStatusWarningBorder1),
    color: fluent.colorNeutralForeground1,
  },
  error: {
    backgroundColor: fluent.colorStatusDangerBackground1,
    ...shorthands.borderColor(fluent.colorStatusDangerBorder1),
    color: fluent.colorNeutralForeground1,
  },
  infoIcon: { color: fluent.colorNeutralForeground2 },
  successIcon: { color: fluent.colorStatusSuccessForeground1 },
  warningIcon: { color: fluent.colorStatusWarningForeground1 },
  errorIcon: { color: fluent.colorStatusDangerForeground1 },
});

/** A shortcut as keycaps: `keys` are already-rendered key names, e.g. ["Ctrl", "Shift", "Space"]. */
export function Keycaps({ keys }: { keys: readonly string[] }) {
  const s = useStyles();
  return (
    <span className={s.keycaps}>
      {keys.map((key, i) => (
        <kbd key={`${key}-${i}`} className={s.keycap}>
          {key}
        </kbd>
      ))}
    </span>
  );
}

export interface SettingRowProps {
  label: string;
  description?: string;
  /** The control. It must be labelled by this row: pass `labelId`/`descriptionId` from the render prop. */
  children: (ids: { labelId: string; descriptionId: string | undefined }) => ReactNode;
}

/** One setting: label and help on the left, the control on the right. */
export function SettingRow({ label, description, children }: SettingRowProps) {
  const s = useStyles();
  const labelId = useId('setting-label');
  const descriptionId = useId('setting-description');
  const hasDescription = description !== undefined && description !== '';
  return (
    <div
      className={s.row}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={hasDescription ? descriptionId : undefined}
    >
      <div className={s.rowText}>
        <span id={labelId} className={s.rowLabel}>
          {label}
        </span>
        {hasDescription ? (
          <span id={descriptionId} className={s.rowDescription}>
            {description}
          </span>
        ) : null}
      </div>
      <div className={s.rowControl}>
        {children({ labelId, descriptionId: hasDescription ? descriptionId : undefined })}
      </div>
    </div>
  );
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  /** Buttons on the right. */
  actions?: ReactNode;
  /** The h1 takes focus when the page opens (SPEC §5.4); pass a ref and call `.focus()`. */
  headingRef?: Ref<HTMLHeadingElement>;
}

/** The one `h1` of a page. It is focusable by script (tabIndex -1) so navigation can move focus to it. */
export function PageHeader({ title, description, actions, headingRef }: PageHeaderProps) {
  const s = useStyles();
  return (
    <header className={s.header}>
      <div className={s.headerText}>
        <h1 ref={headingRef} tabIndex={-1} className={s.h1}>
          {title}
        </h1>
        {description !== undefined && description !== '' ? <p className={s.headerDescription}>{description}</p> : null}
      </div>
      {actions !== undefined ? <div>{actions}</div> : null}
    </header>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A modal confirmation for destructive actions (SPEC §5.4). Focus is trapped; Esc cancels. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      modalType="alert"
      open={open}
      onOpenChange={(_e, data) => {
        if (!data.open) onCancel();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>{body}</DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button appearance="primary" onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export type BannerIntent = 'info' | 'success' | 'warning' | 'error';

export interface StatusBannerProps {
  intent: BannerIntent;
  title?: string;
  children: ReactNode;
}

const ICONS = {
  info: Info20Filled,
  success: CheckmarkCircle20Filled,
  warning: Warning20Filled,
  error: ErrorCircle20Filled,
} as const;

/** A message in a page. Errors are `role="alert"`, everything else `role="status"` (SPEC §5.4). */
export function StatusBanner({ intent, title, children }: StatusBannerProps) {
  const s = useStyles();
  const Icon = ICONS[intent];
  return (
    <div className={mergeClasses(s.banner, s[intent])} role={intent === 'error' ? 'alert' : 'status'}>
      <span className={mergeClasses(s.bannerIcon, s[`${intent}Icon`])} aria-hidden="true">
        <Icon />
      </span>
      <div className={s.bannerText}>
        {title !== undefined && title !== '' ? <span className={s.bannerTitle}>{title}</span> : null}
        <span>{children}</span>
      </div>
    </div>
  );
}

/** The brand mark: the accent tile with three sound bars. Decorative unless `label` is given. */
export function BrandMark({ size = 32, label }: { size?: number; label?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      role={label === undefined ? undefined : 'img'}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      focusable="false"
    >
      <rect width="256" height="256" rx="56" fill={fluent.colorBrandBackground} />
      <rect x="57" y="85" width="36" height="86" rx="18" fill={fluent.colorNeutralForegroundOnBrand} />
      <rect x="110" y="48" width="36" height="160" rx="18" fill={fluent.colorNeutralForegroundOnBrand} />
      <rect x="163" y="85" width="36" height="86" rx="18" fill={fluent.colorNeutralForegroundOnBrand} />
    </svg>
  );
}
