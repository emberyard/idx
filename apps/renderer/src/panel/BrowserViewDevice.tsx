import { BROWSER, BROWSER_DEVICES } from '#config';
import { RotateCcwSquare, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DeviceMode } from '../host/preload';
import { Button, DropdownMenu, IconButton, Input, type MenuEntry } from '../ui';

export const presetMode = (id: string): DeviceMode | null => {
  const p = BROWSER_DEVICES.find((d) => d.id === id);
  return p ? { id: p.id, width: p.width, height: p.height, dpr: p.dpr, mobile: p.mobile, touch: p.touch, rotated: false } : null;
};
const DPRS = [1, 2, 3] as const;
const clampDim = (n: number) => Math.min(BROWSER.deviceMax, Math.max(BROWSER.deviceMin, Math.round(n)));

/** ticket 65 device toolbar: preset, W × H, rotate, DPR, touch; Chrome's device mode in one slim row. */
export function BrowserDeviceBar({ device, onChange }: { device: DeviceMode; onChange: (d: DeviceMode | null) => void }) {
  const [w, setW] = useState(String(device.width));
  const [h, setH] = useState(String(device.height));
  useEffect(() => { setW(String(device.width)); setH(String(device.height)); }, [device.width, device.height]);
  const label = BROWSER_DEVICES.find((d) => d.id === device.id)?.label ?? 'Custom';
  const entries: MenuEntry[] = [
    ...(['phone', 'tablet', 'desktop'] as const).flatMap((g): MenuEntry[] => [
      { kind: 'label', id: `g-${g}`, label: g === 'phone' ? 'Phones' : g === 'tablet' ? 'Tablets' : 'Laptops and desktops' },
      ...BROWSER_DEVICES.filter((d) => d.group === g).map((d): MenuEntry => ({
        kind: 'item', id: d.id, label: `${d.label}`, description: `${d.width} × ${d.height} · ${d.dpr}x`, checked: device.id === d.id,
        onSelect: () => { const m = presetMode(d.id); if (m) onChange(m); },
      })),
    ]),
  ];
  const commit = () => {
    const width = clampDim(Number(w) || device.width);
    const height = clampDim(Number(h) || device.height);
    if (width !== device.width || height !== device.height) onChange({ ...device, id: device.id.startsWith('custom') ? device.id : `custom-${device.id}`, width, height });
    else { setW(String(width)); setH(String(height)); }
  };
  return (
    <div role="toolbar" aria-label="Device toolbar" className="flex min-w-0 flex-wrap items-center gap-1 border-b border-border px-2 pb-2 text-xs">
      <DropdownMenu label="Device" entries={entries} trigger={(p) => <Button {...p} size="xs" variant="secondary">{label}</Button>} />
      <Input aria-label="Width" inputMode="numeric" className="w-device-dim text-center tabular-nums" value={w}
        onChange={(e) => setW(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      <span aria-hidden className="text-muted-foreground">×</span>
      <Input aria-label="Height" inputMode="numeric" className="w-device-dim text-center tabular-nums" value={h}
        onChange={(e) => setH(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      <IconButton label="Rotate" size="xs" variant="quiet"
        onClick={() => onChange({ ...device, width: device.height, height: device.width, rotated: !device.rotated })}><RotateCcwSquare /></IconButton>
      <DropdownMenu label="Device pixel ratio" entries={DPRS.map((r): MenuEntry => ({ kind: 'item', id: `dpr-${r}`, label: `${r}x`, checked: device.dpr === r, onSelect: () => onChange({ ...device, dpr: r }) }))}
        trigger={(p) => <Button {...p} size="xs" variant="ghost" aria-label="Device pixel ratio">DPR {device.dpr}</Button>} />
      <Button size="xs" variant={device.touch ? 'secondary' : 'ghost'} aria-pressed={device.touch} onClick={() => onChange({ ...device, touch: !device.touch })}>Touch</Button>
      <div className="flex-1" />
      <IconButton label="Close device toolbar" size="xs" variant="quiet" onClick={() => onChange(null)}><X /></IconButton>
    </div>
  );
}
