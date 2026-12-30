import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get, patch, post } from '../api/client';
import type { ClassGroup, DisciplineT, Plan, StudentDetail, StudentStatus } from '../api/types';
import { Alert, DateInput, Field, Modal } from '../components/ui';
import { SlotFields, type SlotValue } from '../components/SlotFields';
import { WEEKDAYS, WEEKDAYS_SHORT, cpfMask, hm, isMinor, moneyInput, parseMoney } from '../lib/format';
import { soft } from '../lib/theme';
import { useMutate } from './useMutate';

interface TenantT {
  dueDays: number[];
}
type Saved = { id: string; warnings?: string[] };
/** turma → horários escolhidos ([] = todos) */
type Sel = Record<string, string[]>;
type Priv = Record<string, { instructorId: string; slots: SlotValue[] }>;
const overlaps = (a: SlotValue, b: SlotValue) => a.weekday === b.weekday && a.startMin < b.endMin && b.startMin < a.endMin;
const slotKey = (d: string, s: SlotValue) => `${d}|${s.weekday}|${s.startMin}|${s.endMin}`;
const withWarnings = (msg: string) => (r: Saved) => [msg, ...(r.warnings ?? [])].join(' · ');

/** Com `family`, cadastra o aluno já como membro dela (e-mail opcional). */
export function StudentModal({ student, family, onClose }: { student?: StudentDetail; family?: { id: string; name: string }; onClose: () => void }) {
  const nav = useNavigate();
  const editing = !!student;
  const inFamily = !!family || !!student?.family;
  const disc = useQuery({ queryKey: ['disciplines'], queryFn: () => get<{ disciplines: DisciplineT[] }>('/disciplines') });
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => get<{ classes: ClassGroup[]; instructors: { id: string; name: string }[] }>('/classes') });
  const tenant = useQuery({ queryKey: ['tenant'], queryFn: () => get<TenantT>('/tenant') });
  const plansQ = useQuery({ queryKey: ['plans'], queryFn: () => get<{ plans: Plan[] }>('/plans') });
  // arquivado só aparece se for o plano atual do aluno
  const plans = (plansQ.data?.plans ?? []).filter((p) => !p.archived || p.id === student?.plan?.id);

  const [f, setF] = useState({
    name: student?.name ?? '',
    gender: student?.gender ?? '',
    birthDate: student?.birthDate ?? '',
    email: student?.email ?? '',
    phone: student?.phone ?? '',
    cpf: cpfMask(student?.cpf ?? ''),
    status: (student?.status ?? 'ACTIVE') as StudentStatus,
    planId: student?.plan?.id ?? '',
    fee: student ? moneyInput(student.monthlyFee) : '',
    dueDay: student?.dueDay ?? 5,
    medicalNotes: student?.medicalNotes ?? '',
    guardianName: student?.guardian?.name ?? '',
    guardianRelation: student?.guardian?.relation ?? '',
    guardianPhone: student?.guardian?.phone ?? '',
    guardianCpf: cpfMask(student?.guardian?.cpf ?? ''),
    consent: !!student?.consentAt,
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const existing = new Set(student?.ranks.map((r) => r.discipline.id) ?? []);
  const [ranks, setRanks] = useState<Record<string, number>>({});
  const [sel, setSel] = useState<Sel>(() => Object.fromEntries((student?.classes ?? []).filter((c) => !c.private).map((c) => [c.id, c.slotIds ?? []])));
  const classIds = Object.keys(sel);
  const [priv, setPriv] = useState<Priv>(() =>
    Object.fromEntries((student?.privateTrainings ?? []).map((p) => [p.disciplineId, { instructorId: p.instructorId ?? '', slots: p.slots }])),
  );
  // sugestões de turma existente que o usuário dispensou ("manter particular")
  const [kept, setKept] = useState<Set<string>>(new Set());
  const m = useMutate();

  const discs = disc.data?.disciplines ?? [];
  const chosen = new Set([...existing, ...Object.keys(ranks)]);
  const plan = plans.find((p) => p.id === f.planId);
  const allClasses = classes.data?.classes ?? [];
  const instructors = classes.data?.instructors ?? [];

  /** Liga/desliga um horário da turma; sem nenhum, o aluno sai da turma. */
  const toggleSlot = (c: ClassGroup, slotId: string) => {
    const cur = sel[c.id]?.length ? sel[c.id] : c.slots.map((x) => x.id);
    const next = cur.includes(slotId) ? cur.filter((x) => x !== slotId) : [...cur, slotId];
    const s = { ...sel };
    if (!next.length) delete s[c.id];
    else s[c.id] = next.length === c.slots.length ? [] : next;
    setSel(s);
  };

  // treino particular
  const setP = (d: string, p: Priv[string] | null) => {
    const x = { ...priv };
    if (p && p.slots.length) x[d] = p;
    else delete x[d];
    setPriv(x);
  };
  const togglePriv = (d: DisciplineT) =>
    setP(d.id, priv[d.id] ? null : { instructorId: d.instructor?.id ?? '', slots: [{ weekday: 0, startMin: 7 * 60, endMin: 8 * 60 }] });
  const addPrivSlot = (d: string) => {
    const p = priv[d];
    const last = p.slots[p.slots.length - 1];
    setP(d, { ...p, slots: [...p.slots, { ...last, weekday: (last.weekday + 1) % WEEKDAYS.length }] });
  };
  /** Turmas comuns da mesma modalidade nesse horário (sugestão de matricular nelas). */
  const suggestions = (d: string, s: SlotValue) =>
    kept.has(slotKey(d, s))
      ? []
      : allClasses
          .filter((c) => !c.private && c.discipline.id === d)
          .flatMap((c) => c.slots.filter((x) => overlaps(x, s)).map((x) => ({ c, slot: x })))
          .filter(({ c, slot }) => !(c.id in sel && (!sel[c.id].length || sel[c.id].includes(slot.id))));
  /** Troca o horário particular pela turma existente. */
  const enrollInstead = (d: string, i: number, c: ClassGroup, slotId: string) => {
    const cur = sel[c.id];
    const next = cur === undefined ? [slotId] : !cur.length ? [] : [...new Set([...cur, slotId])];
    setSel({ ...sel, [c.id]: next.length === c.slots.length ? [] : next });
    setP(d, { ...priv[d], slots: priv[d].slots.filter((_, j) => j !== i) });
  };

  /** Escolher plano: mensalidade, modalidades e turmas do plano (o servidor aplica o mesmo ao salvar). */
  const choosePlan = (id: string) => {
    const prev = plans.find((p) => p.id === f.planId);
    const next = plans.find((p) => p.id === id);
    const nextDisc = new Set(next?.disciplines.map((d) => d.id));
    const nextClasses = new Set(next?.classGroups.map((c) => c.id));
    const r = { ...ranks };
    prev?.disciplines.forEach((d) => { if (!nextDisc.has(d.id)) delete r[d.id]; });
    next?.disciplines.forEach((d) => { if (!existing.has(d.id) && !(d.id in r)) r[d.id] = 0; });
    setRanks(r);
    const all = classes.data?.classes ?? [];
    const enrolled = new Set(student?.classes.map((c) => c.id));
    const keep = classIds.filter((c) => !prev?.classGroups.some((x) => x.id === c) || nextClasses.has(c));
    const add = [...nextClasses].filter((c) => !keep.includes(c) && (enrolled.has(c) || (all.find((g) => g.id === c)?.count ?? 0) < (all.find((g) => g.id === c)?.capacity ?? Infinity)));
    setSel(Object.fromEntries([...keep.map((c) => [c, sel[c]]), ...add.map((c) => [c, []])]));
    set({ planId: id, ...(next ? { fee: moneyInput(next.price) } : {}) });
  };

  const hasGuardianData = !!(f.guardianName || f.guardianRelation || f.guardianPhone || f.guardianCpf);

  const save = async () => {
    const monthlyFee = parseMoney(f.fee);
    if (!(monthlyFee >= 0)) return m.setErr('Informe a mensalidade.');
    if (!f.birthDate) return m.setErr('Informe a data de nascimento (dd/mm/aaaa).');
    if (hasGuardianData && !f.guardianName.trim()) return m.setErr('Informe o nome do responsável.');
    // na edição, null apaga o valor gravado (undefined não mexe nele)
    const empty = editing ? null : undefined;
    const body = {
      name: f.name, gender: f.gender || empty, birthDate: f.birthDate,
      // membro de família pode ficar sem e-mail
      email: f.email.trim() || (inFamily ? empty : f.email), phone: f.phone || empty,
      monthlyFee, dueDay: Number(f.dueDay), planId: editing ? f.planId || null : f.planId || undefined, medicalNotes: f.medicalNotes || empty,
      guardianName: f.guardianName || empty, guardianRelation: f.guardianRelation || empty, guardianPhone: f.guardianPhone || empty,
      // vazio apaga o CPF gravado
      cpf: f.cpf, guardianCpf: f.guardianCpf,
      classes: Object.entries(sel).map(([classGroupId, slotIds]) => ({ classGroupId, slotIds })),
      privateTrainings: Object.entries(priv)
        .filter(([d]) => chosen.has(d))
        .map(([disciplineId, p]) => ({ disciplineId, instructorId: p.instructorId || null, slots: p.slots })),
      consent: f.consent,
    };
    const newRanks = Object.entries(ranks).map(([disciplineId, levelOrder]) => ({ disciplineId, levelOrder }));
    if (editing) {
      const r = await m.run(() => patch<Saved>(`/students/${student!.id}`, { ...body, status: f.status, addRanks: newRanks }), withWarnings('Cadastro atualizado'));
      if (r) onClose();
    } else {
      if (!f.consent) return m.setErr('Confirme o consentimento do aluno (ou responsável) para o uso dos dados.');
      const r = await m.run(() => post<Saved>('/students', { ...body, ranks: newRanks, familyId: family?.id }), withWarnings(`${f.name} cadastrado`));
      if (r) {
        onClose();
        if (!family) nav(`/alunos/${r.id}`);
      }
    }
  };

  return (
    <Modal title={editing ? 'Editar aluno' : family ? 'Novo membro' : 'Novo aluno'} sub={editing ? student!.name : family?.name} width={640} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={m.busy} onClick={save}>{editing ? 'Salvar' : 'Cadastrar aluno'}</button></>}>
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="Nome completo"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} autoFocus /></Field>
        <div className="grid2" style={{ gap: 12 }}>
          <Field label="Nascimento"><DateInput value={f.birthDate} onChange={(v) => set({ birthDate: v })} /></Field>
          <Field label="Sexo">
            <select className="input" value={f.gender} onChange={(e) => set({ gender: e.target.value as 'M' | 'F' | '' })}><option value="">—</option><option value="M">Masculino</option><option value="F">Feminino</option></select>
          </Field>
        </div>
      </div>
      <div className="grid3" style={{ gap: 12 }}>
        <Field label={inFamily ? 'E-mail (opcional)' : 'E-mail'} hint={inFamily && !f.email ? 'Membro da família: o contato fica com o titular.' : undefined}>
          <input className="input" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label="Telefone"><input className="input" value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="(11) 90000-0000" /></Field>
        <Field label="CPF (opcional)"><input className="input" inputMode="numeric" value={f.cpf} onChange={(e) => set({ cpf: cpfMask(e.target.value) })} placeholder="000.000.000-00" /></Field>
      </div>

      <div className="grid3" style={{ gap: 12 }}>
        <Field label="Plano" hint={plan && (plan.disciplines.length || plan.classGroups.length) ? `Inclui ${[...plan.disciplines, ...plan.classGroups].map((x) => x.name).join(', ')}` : undefined}>
          <select className="input" value={f.planId} onChange={(e) => choosePlan(e.target.value)}>
            <option value="">Sem plano</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (arquivado)' : ''}</option>)}
          </select>
        </Field>
        <Field label="Mensalidade (R$)"><input className="input num" value={f.fee} onChange={(e) => set({ fee: e.target.value })} placeholder="0,00" /></Field>
        <Field label="Dia de vencimento">
          <select className="input" value={f.dueDay} onChange={(e) => set({ dueDay: Number(e.target.value) })}>
            {(tenant.data?.dueDays ?? [1, 5, 10, 15, 20, 30]).map((d) => <option key={d} value={d}>Dia {String(d).padStart(2, '0')}</option>)}
          </select>
        </Field>
      </div>

      <Field label={editing ? 'Modalidades (adicionar)' : 'Modalidades e graduação inicial'}>
        <div className="col gap8">
          {discs.map((d) => {
            const has = existing.has(d.id);
            const on = has || d.id in ranks;
            return (
              <div key={d.id} className="row gap10" style={{ minHeight: 34 }}>
                <div className={'chip' + (on ? ' on' : '')} style={{ ...(on ? { borderColor: d.color, background: soft(d.color) } : {}), cursor: has ? 'default' : 'pointer', minWidth: 150 }}
                  onClick={() => {
                    if (has) return;
                    const r = { ...ranks };
                    if (d.id in r) delete r[d.id];
                    else r[d.id] = 0;
                    setRanks(r);
                    if (!(d.id in ranks) && !f.fee) set({ fee: moneyInput(d.monthlyPrice) });
                  }}>
                  <span className="sq" style={{ width: 7, height: 7, background: d.color }} />{d.name}
                </div>
                {has && <span style={{ fontSize: 12, color: 'var(--mute2)' }}>já matriculado · graduação pela tela de Graduação</span>}
                {!has && d.id in ranks && d.levels.length > 0 && (
                  <select className="input" style={{ width: 200, height: 32 }} value={ranks[d.id]} onChange={(e) => setRanks({ ...ranks, [d.id]: Number(e.target.value) })}>
                    {d.levels.map((l, i) => <option key={i} value={i}>{l.name}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </div>
      </Field>

      <Field label="Turmas" hint={classIds.length ? 'Clique nos horários para escolher só alguns dias da turma.' : undefined}>
        <div className="row wrap gap6">
          {allClasses.filter((c) => !c.private && chosen.has(c.discipline.id)).map((c) => {
            const on = c.id in sel;
            const full = !on && c.count >= c.capacity;
            return (
              <div key={c.id} className={'chip' + (on ? ' on' : '')} title={`${c.days} · ${c.time}`}
                style={{ ...(on ? { borderColor: c.discipline.color, background: soft(c.discipline.color) } : {}), opacity: full ? 0.45 : 1, cursor: full ? 'not-allowed' : 'pointer', flexWrap: 'wrap', height: 'auto', minHeight: 30, paddingBlock: 4 }}
                onClick={() => {
                  if (full) return;
                  const s = { ...sel };
                  if (on) delete s[c.id];
                  else s[c.id] = [];
                  setSel(s);
                }}>
                {c.name}
                {on && c.slots.length > 1 ? (
                  <span className="row gap6" style={{ flexWrap: 'wrap' }}>
                    {c.slots.map((x) => {
                      const att = !sel[c.id].length || sel[c.id].includes(x.id);
                      return (
                        <span key={x.id} title={att ? 'Frequenta este horário' : 'Não frequenta este horário'}
                          onClick={(e) => { e.stopPropagation(); toggleSlot(c, x.id); }}
                          style={{
                            fontSize: 11.5, padding: '1px 7px', borderRadius: 999, cursor: 'pointer',
                            border: `1px solid ${att ? c.discipline.color : 'var(--bd2)'}`,
                            background: att ? 'var(--card)' : 'transparent', color: att ? 'var(--text)' : 'var(--mute2)',
                            textDecoration: att ? 'none' : 'line-through',
                          }}>
                          {WEEKDAYS_SHORT[x.weekday]} {hm(x.startMin)}
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  <span style={{ fontSize: 11.5, color: 'var(--mute)' }}>{c.days} · {c.time}</span>
                )}
                <span style={{ fontSize: 11, color: 'var(--mute2)' }}>{c.count}/{c.capacity}</span>
              </div>
            );
          })}
          {!chosen.size && <span style={{ fontSize: 12.5, color: 'var(--mute2)' }}>Escolha uma modalidade para ver as turmas.</span>}
        </div>
      </Field>

      {chosen.size > 0 && (
        <Field label="Treino particular" hint={!classIds.length && !Object.keys(priv).length ? 'Sem turma? Defina um horário de treino particular: o sistema cria uma turma exclusiva para o aluno.' : undefined}>
          <div className="col gap8">
            {discs.filter((d) => chosen.has(d.id)).map((d) => {
              const p = priv[d.id];
              return (
                <div key={d.id} className="col gap8">
                  <div className="row gap10">
                    <div className={'chip' + (p ? ' on' : '')} style={{ ...(p ? { borderColor: d.color, background: soft(d.color) } : {}), minWidth: 150 }} onClick={() => togglePriv(d)}>
                      <span className="sq" style={{ width: 7, height: 7, background: d.color }} />Particular de {d.name}
                    </div>
                    {p && (
                      <select className="input" style={{ width: 200, height: 32 }} value={p.instructorId} onChange={(e) => setP(d.id, { ...p, instructorId: e.target.value })}>
                        <option value="">Sem professor</option>
                        {instructors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                  </div>
                  {p?.slots.map((s, i) => (
                    <div key={i} className="col gap6" style={{ paddingLeft: 12 }}>
                      <div className="row gap8">
                        <SlotFields labels={false} value={s} onChange={(v) => setP(d.id, { ...p, slots: p.slots.map((x, j) => (j === i ? v : x)) })} />
                        <button className="btn" style={{ height: 32 }} title="Remover horário" onClick={() => setP(d.id, { ...p, slots: p.slots.filter((_, j) => j !== i) })}>Remover</button>
                      </div>
                      {suggestions(d.id, s).map(({ c, slot }) => {
                        const full = !(c.id in sel) && c.count >= c.capacity;
                        return (
                          <Alert warn key={slot.id}>
                            Já existe a turma <b>{c.name}</b> nesse horário ({WEEKDAYS_SHORT[slot.weekday]} {hm(slot.startMin)}–{hm(slot.endMin)}){full ? ', mas está lotada' : ''}.{' '}
                            {!full && <button className="btn" style={{ height: 26, marginLeft: 6 }} onClick={() => enrollInstead(d.id, i, c, slot.id)}>Matricular nela</button>}
                            <button className="btn" style={{ height: 26, marginLeft: 6 }} onClick={() => setKept(new Set([...kept, slotKey(d.id, s)]))}>Manter particular</button>
                          </Alert>
                        );
                      })}
                    </div>
                  ))}
                  {p && (
                    <div style={{ paddingLeft: 12 }}>
                      <button className="btn" style={{ height: 30 }} onClick={() => addPrivSlot(d.id)}>+ horário</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Field>
      )}

      {editing && (
        <Field label="Status">
          <select className="input" value={f.status} onChange={(e) => set({ status: e.target.value as StudentStatus })}>
            <option value="ACTIVE">Ativo</option><option value="LOCKED">Trancado (isento)</option><option value="INACTIVE">Inativo</option>
          </select>
        </Field>
      )}
      {(isMinor(f.birthDate) || hasGuardianData) && (
        <div className="grid2" style={{ gap: 12 }}>
          <Field label="Responsável"><input className="input" value={f.guardianName} onChange={(e) => set({ guardianName: e.target.value })} /></Field>
          <Field label="Parentesco"><input className="input" value={f.guardianRelation} onChange={(e) => set({ guardianRelation: e.target.value })} placeholder="Mãe, Pai…" /></Field>
          <Field label="Telefone do responsável"><input className="input" value={f.guardianPhone} onChange={(e) => set({ guardianPhone: e.target.value })} /></Field>
          <Field label="CPF do responsável (opcional)"><input className="input" inputMode="numeric" value={f.guardianCpf} onChange={(e) => set({ guardianCpf: cpfMask(e.target.value) })} placeholder="000.000.000-00" /></Field>
        </div>
      )}
      <Field label="Observações médicas">
        <textarea className="input" style={{ height: 64, padding: '8px 12px', resize: 'vertical' }} value={f.medicalNotes} onChange={(e) => set({ medicalNotes: e.target.value })} placeholder="Lesões, alergias, restrições…" />
      </Field>
      <div className="row gap10" style={{ fontSize: 13, cursor: 'pointer', alignItems: 'flex-start' }} onClick={() => set({ consent: !f.consent })}>
        <div className={'toggle' + (f.consent ? ' on' : '')} style={{ flexShrink: 0, marginTop: 1 }}><div /></div>
        <span style={{ lineHeight: 1.5 }}>
          O aluno (ou responsável, se for menor) autorizou o uso destes dados pela academia, inclusive as observações de saúde.
          <span style={{ color: 'var(--mute2)' }}> (LGPD)</span>
        </span>
      </div>
      {m.err && <Alert>{m.err}</Alert>}
    </Modal>
  );
}
