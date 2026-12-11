import { useId, type CSSProperties } from 'react';

export function Slider({ label, value, min, max, step = 0.1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void }) {
  const id = useId();
  return <div className="slider-control">
    <div className="control-label"><label htmlFor={id}>{label}</label><output htmlFor={id}>{step >= 1 ? value.toFixed(0) : value.toFixed(1)}{unit && ` ${unit}`}</output></div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} style={{ '--fill': `${100 * (value - min) / (max - min)}%` } as CSSProperties} />
  </div>;
}

export function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <div className="toggle-control"><label htmlFor={id}>{label}</label><button id={id} className="switch" type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button></div>;
}

export function NumberField({ label, value, min, max, step = 0.1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (value: number) => void }) {
  const id = useId();
  return <div className="number-control"><label htmlFor={id}>{label}</label><div><input id={id} type="number" value={value} min={min} max={max} step={step} onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); }} /><span>{unit}</span></div></div>;
}
