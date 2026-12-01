import { Field } from './ui';
import { WEEKDAYS, hm } from '../lib/format';

export interface SlotValue { weekday: number; startMin: number; endMin: number }

/** 06:00 a 21:30, de 15 em 15 min (sempre 24h, independente do idioma do navegador). */
export const START_TIMES = Array.from({ length: (1290 - 360) / 15 + 1 }, (_, i) => 360 + i * 15);
const DURATIONS: [number, string][] = [[30, '30 min'], [45, '45 min'], [60, '1h'], [75, '1h15'], [90, '1h30'], [120, '2h']];
const CLOSE = 22 * 60;

/** Dia + início + duração de um horário. Sem `labels`, fica numa linha compacta (listas). */
export function SlotFields({ value, onChange, labels = true }: { value: SlotValue; onChange: (v: SlotValue) => void; labels?: boolean }) {
  const dur = value.endMin - value.startMin;
  const set = (p: Partial<{ weekday: number; startMin: number; dur: number }>) => {
    const startMin = p.startMin ?? value.startMin;
    onChange({ weekday: p.weekday ?? value.weekday, startMin, endMin: Math.min(CLOSE, startMin + (p.dur ?? dur)) });
  };
  const style = labels ? undefined : { height: 32 };
  const day = (
    <select className="input" style={style} value={value.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
      {WEEKDAYS.map((n, i) => <option key={i} value={i}>{n}</option>)}
    </select>
  );
  const start = (
    <select className="input" style={style} value={value.startMin} onChange={(e) => set({ startMin: Number(e.target.value) })}>
      {[...new Set([...START_TIMES, value.startMin])].sort((a, b) => a - b).map((t) => <option key={t} value={t}>{hm(t)}</option>)}
    </select>
  );
  const length = (
    <select className="input" style={style} value={dur} onChange={(e) => set({ dur: Number(e.target.value) })}>
      {[...DURATIONS, ...(DURATIONS.some(([d]) => d === dur) ? [] : [[dur, `${dur} min`] as [number, string]])].map(([d, l]) => <option key={d} value={d}>{l}</option>)}
    </select>
  );
  if (!labels) return <div className="grid3" style={{ gap: 8, flex: 1 }}>{day}{start}{length}</div>;
  return (
    <div className="grid3" style={{ gap: 12 }}>
      <Field label="Dia">{day}</Field>
      <Field label="Início">{start}</Field>
      <Field label="Duração">{length}</Field>
    </div>
  );
}
