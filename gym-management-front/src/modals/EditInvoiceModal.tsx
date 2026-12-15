import { useState } from 'react';
import { del, patch } from '../api/client';
import type { InvoiceRow, PaymentMethod } from '../api/types';
import { Alert, DateInput, Field, Modal, Seg } from '../components/ui';
import { PAYMENT_OPTIONS, brl, moneyInput, parseMoney, todayISO } from '../lib/format';
import { useMutate } from './useMutate';

/** Corrige uma mensalidade: valor, vencimento e, se paga, o pagamento (ou o estorno). Em aberto, também exclui. */
export function EditInvoiceModal({ invoice: i, studentName, onClose }: { invoice: InvoiceRow; studentName: string; onClose: () => void }) {
  const paid = i.state === 'paid';
  const [valor, setValor] = useState(moneyInput(i.amount));
  const [due, setDue] = useState(i.dueDate);
  const [status, setStatus] = useState<'paid' | 'open'>(paid ? 'paid' : 'open');
  const [paidAt, setPaidAt] = useState(i.paidAt ?? '');
  const [method, setMethod] = useState<PaymentMethod | ''>(i.methodCode ?? '');
  const [confirming, setConfirming] = useState(false);
  const m = useMutate();

  const reopen = paid && status === 'open';
  const staysPaid = paid && !reopen;
  const amount = Math.round(parseMoney(valor) * 100) / 100;
  const changes = {
    ...(amount !== i.amount ? { amount } : {}),
    ...(due !== i.dueDate ? { dueDate: due } : {}),
    ...(reopen ? { reopen: true } : {}),
    ...(staysPaid && paidAt !== (i.paidAt ?? '') ? { paidAt } : {}),
    ...(staysPaid && method && method !== i.methodCode ? { method } : {}),
  };
  const dirty = Object.keys(changes).length > 0;
  // a geração automática recria a mensalidade que falta no mês atual (e, no fim do mês, no seguinte)
  const mayComeBack = `${i.year}-${String(i.month).padStart(2, '0')}` >= todayISO().slice(0, 7);

  const save = async () => {
    if (!valor.trim() || !(amount >= 0)) return m.setErr('Informe um valor válido.');
    if (!due || (staysPaid && !paidAt)) return m.setErr('Informe uma data válida (dd/mm/aaaa).');
    const ok = reopen ? `Pagamento de ${i.ref} estornado` : `Mensalidade de ${i.ref} atualizada`;
    if (await m.run(() => patch(`/invoices/${i.id}`, changes), ok)) onClose();
  };
  const remove = async () => {
    if (await m.run(() => del(`/invoices/${i.id}`), `Mensalidade de ${i.ref} excluída`)) onClose();
  };

  const sub = `${studentName} · ${i.ref}`;
  if (confirming)
    return (
      <Modal title="Excluir mensalidade" sub={sub} width={440} onClose={onClose}
        footer={<><button className="btn" onClick={() => { setConfirming(false); m.setErr(null); }}>Voltar</button><button className="btn btn-danger" disabled={m.busy} onClick={remove}>Excluir mensalidade</button></>}>
        <div style={{ fontSize: 13.5 }}>A mensalidade de {i.ref}, no valor de {brl(i.amount)}, será apagada. Essa ação não pode ser desfeita.</div>
        {mayComeBack && <Alert warn>Se a geração automática de mensalidades estiver ligada, ela pode criar esta mensalidade de novo enquanto o aluno estiver ativo.</Alert>}
        {m.err && <Alert>{m.err}</Alert>}
      </Modal>
    );

  return (
    <Modal title="Editar mensalidade" sub={sub} onClose={onClose}
      footer={
        <>
          {i.canDelete && <button className="btn" style={{ marginRight: 'auto', color: 'var(--bad)' }} disabled={m.busy} onClick={() => { setConfirming(true); m.setErr(null); }}>Excluir</button>}
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={m.busy || !dirty} onClick={save}>{reopen ? 'Estornar e salvar' : 'Salvar'}</button>
        </>
      }>
      {paid && <Seg large value={status} onChange={setStatus} options={[{ v: 'paid', label: 'Paga' }, { v: 'open', label: 'Em aberto' }]} />}
      <div className={i.charge ? undefined : 'grid2'} style={{ gap: 12 }}>
        <Field label="Valor (R$)" hint={i.discount ? `Valor final, já com o desconto de ${brl(i.discount)}.` : undefined}>
          <input className="input num" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus />
        </Field>
        {!i.charge && <Field label="Vencimento"><DateInput value={due} onChange={setDue} /></Field>}
      </div>
      {i.charge && <div style={{ fontSize: 12.5, color: 'var(--mute)' }}>Faz parte da cobrança da {i.charge.familyName}: o total da família acompanha o novo valor. Vencimento e pagamento são pela família.</div>}
      {staysPaid && (
        <div className="grid2" style={{ gap: 12 }}>
          <Field label="Pago em"><DateInput value={paidAt} onChange={setPaidAt} /></Field>
          <Field label="Forma de pagamento">
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {!i.methodCode && <option value="">Não informada</option>}
              {PAYMENT_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </select>
          </Field>
        </div>
      )}
      {reopen && <Alert warn>O pagamento será estornado: a mensalidade volta a ficar em aberto e o valor sai das entradas recebidas da academia.</Alert>}
      {m.err && <Alert>{m.err}</Alert>}
    </Modal>
  );
}
