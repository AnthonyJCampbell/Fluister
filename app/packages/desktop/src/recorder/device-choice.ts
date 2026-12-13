// Device choice (SPEC §4.3): by stored id, then by stored label, then the system default with notice `mic_fallback`.
// Pure: the page passes what enumerateDevices() reported and the stored setting.

export interface InputDevice {
  id: string;
  label: string;
}

export interface StoredDevice {
  id: string | null;
  label: string | null;
}

export type DeviceChoice =
  /** Open this device (`deviceId: { exact: id }`). */
  | { kind: 'device'; id: string; by: 'id' | 'label' }
  /** Open the system default (no deviceId); `fallback` = a stored device was asked for and is not there. */
  | { kind: 'default'; fallback: boolean };

/**
 * Chromium on Windows lists two virtual inputs, 'default' and 'communications', that follow the system setting.
 * They are not devices a user picks (the system default is "no device stored"), so they are never offered or matched.
 */
export const VIRTUAL_DEVICE_IDS: ReadonlySet<string> = new Set(['default', 'communications']);

/** Audio inputs as listed to the user: real devices only, with a label, in the order Chromium reports them. */
export function listInputs(devices: readonly { kind: string; deviceId: string; label: string }[]): InputDevice[] {
  const out: InputDevice[] = [];
  const seen = new Set<string>();
  for (const d of devices) {
    if (d.kind !== 'audioinput' || d.deviceId === '' || VIRTUAL_DEVICE_IDS.has(d.deviceId)) continue;
    if (seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    out.push({ id: d.deviceId, label: d.label });
  }
  return out;
}

/**
 * D31: whether the device behind a live track is still among the listed audio inputs. A track opened by id reports
 * that id; one opened as the system default reports the virtual 'default' and the real device's group. The virtual
 * entries are never matched: for a moment after a removal they can still carry the removed device's group.
 * null = cannot tell (no real id and no group).
 */
export function activeDevicePresent(
  settings: { deviceId?: string; groupId?: string },
  inputs: readonly { deviceId: string; groupId?: string }[],
): boolean | null {
  const real = inputs.filter((d) => d.deviceId !== '' && !VIRTUAL_DEVICE_IDS.has(d.deviceId));
  const id = settings.deviceId ?? '';
  if (id !== '' && !VIRTUAL_DEVICE_IDS.has(id)) return real.some((d) => d.deviceId === id);
  const group = settings.groupId ?? '';
  if (group !== '') return real.some((d) => d.groupId === group);
  return null;
}

export function chooseDevice(available: readonly InputDevice[], stored: StoredDevice): DeviceChoice {
  const wanted = stored.id !== null || stored.label !== null;
  if (!wanted) return { kind: 'default', fallback: false };
  if (stored.id !== null && !VIRTUAL_DEVICE_IDS.has(stored.id)) {
    const byId = available.find((d) => d.id === stored.id);
    if (byId) return { kind: 'device', id: byId.id, by: 'id' };
  }
  if (stored.label !== null && stored.label !== '') {
    const byLabel = available.find((d) => d.label === stored.label);
    if (byLabel) return { kind: 'device', id: byLabel.id, by: 'label' };
  }
  return { kind: 'default', fallback: true };
}

/** What opening the microphone may fail with, as DOMException names map to the Recorder port's errors. */
export type OpenError = 'mic_denied' | 'mic_unavailable';

/** getUserMedia rejections: NotAllowedError/SecurityError = denied; everything else = unavailable. */
export function openErrorOf(err: unknown): OpenError {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'mic_denied' : 'mic_unavailable';
}

/** A device that has vanished between listing and opening, the cue to fall back to the default. */
export function isDeviceGone(err: unknown): boolean {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === 'NotFoundError' || name === 'OverconstrainedError';
}

/**
 * Opens the chosen device; if that device is gone by now (unplugged after the list was read), opens the system
 * default instead and reports the fallback. `open(null)` opens the system default.
 */
export async function openChosen<S>(
  choice: DeviceChoice,
  open: (deviceId: string | null) => Promise<S>,
): Promise<{ ok: true; stream: S; fallback: boolean } | { ok: false; error: OpenError }> {
  if (choice.kind === 'device') {
    try {
      return { ok: true, stream: await open(choice.id), fallback: false };
    } catch (err) {
      if (!isDeviceGone(err)) return { ok: false, error: openErrorOf(err) };
    }
  }
  try {
    return { ok: true, stream: await open(null), fallback: choice.kind === 'device' || choice.fallback };
  } catch (err) {
    return { ok: false, error: openErrorOf(err) };
  }
}
