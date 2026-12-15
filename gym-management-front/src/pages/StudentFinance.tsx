import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api/client';
import type { InvoiceRow, StudentDetail, StudentInvoices } from '../api/types';
import { Avatar, ErrorBox, Loading } from '../components/ui';
import { InvoicesTable, InvoiceStats } from '../components/InvoiceBlocks';
import { useApp } from '../auth/AppContext';
import { LaunchInvoiceModal, PayInvoiceModal } from '../modals/basic';
import { EditInvoiceModal } from '../modals/EditInvoiceModal';
import { planLine } from './StudentProfile';

export function StudentFinancePage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useApp();
  const q = useQuery({ queryKey: ['student', id], queryFn: () => get<StudentDetail>(`/students/${id}`) });
  const [launch, setLaunch] = useState(false);
  const [pay, setPay] = useState<InvoiceRow | null>(null);
  const [edit, setEdit] = useState<InvoiceRow | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data!;
  const inv: StudentInvoices = s.invoices;
  return (
    <div className="page">
      <div className="crumbs">
        <span className="link" onClick={() => nav('/alunos')}>Alunos</span><span>/</span>
        <span className="link" onClick={() => nav(`/alunos/${s.id}`)}>{s.name}</span><span>/</span><span style={{ color: 'var(--text)' }}>Financeiro</span>
      </div>
      <div className="row gap16">
        <Avatar name={s.name} initials={s.initials} size={48} />
        <div className="grow">
          <h1 style={{ fontSize: 22, letterSpacing: '-0.02em' }}>Financeiro · {s.name}</h1>
          <div className="page-sub">{planLine(s)}</div>
        </div>
        <button className="btn" onClick={() => nav(`/alunos/${s.id}`)}>Ver ficha</button>
        <button className="btn btn-primary" onClick={() => setLaunch(true)}>Lançar mensalidade</button>
      </div>
      {s.family && (
        <div style={{ fontSize: 13, color: 'var(--mute)' }}>
          Membro da <Link to={`/familias/${s.family.id}`} className="ilink">{s.family.name}</Link>
          {s.family.billingMode === 'CONSOLIDATED' ? ' · cobrança consolidada: as mensalidades são pagas pela família.' : ' · cobrança separada, com desconto família.'}
        </div>
      )}
      <InvoiceStats inv={inv} familyDueDay={s.family?.dueDay} />
      <InvoicesTable inv={inv} action="Registrar pagamento" onPay={setPay} onEdit={can('invoices.write') ? setEdit : undefined} />
      {launch && <LaunchInvoiceModal student={s} onClose={() => setLaunch(false)} />}
      {pay && <PayInvoiceModal invoice={{ ...pay, name: s.name }} onClose={() => setPay(null)} />}
      {edit && <EditInvoiceModal invoice={edit} studentName={s.name} onClose={() => setEdit(null)} />}
    </div>
  );
}
