/**
 * Edição, estorno e exclusão de mensalidades, de ponta a ponta.
 *
 * Precisa de um Postgres com as migrations aplicadas (DATABASE_URL/DIRECT_URL)
 * e da API compilada: `npm run test:e2e` faz o build antes.
 */
import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createAcademy } from '../src/modules/tenant/create-academy';
import { syncCatalog } from '../src/modules/disciplines/catalog-sync';
import { addDays, iso, today } from '../src/common/util';

process.env.JWT_SECRET ??= 'e2e-secret';
if (!process.env.DATABASE_URL) throw new Error('Defina DATABASE_URL (e DIRECT_URL) para rodar os testes e2e.');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../dist/app.module');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { configureApp } = require('../dist/app.setup');

const run = Date.now().toString(36);
const PASSWORD = 'senha-e2e-123';
const prisma = new PrismaClient();
let app: NestExpressApplication;
let http: ReturnType<typeof request>;
let h: { Authorization: string };
let tenantId: string;
let planId: string;
let n = 0;

const t = today();
const day = (k: number) => iso(addDays(t, k))!;
const next = t.getUTCMonth() === 11 ? { year: t.getUTCFullYear() + 1, month: 1 } : { year: t.getUTCFullYear(), month: t.getUTCMonth() + 2 };

async function student() {
  const r = await http.post('/api/students').set(h)
    .send({ name: `Aluno ${++n}`, birthDate: '2000-01-01', email: `i${n}-${run}@e2e.test`, monthlyFee: 100, dueDay: 5, consent: true, planId })
    .expect(201);
  return r.body.id as string;
}
/** Lança uma mensalidade num mês distante (sem colidir com a primeira) e devolve o id. */
async function launch(studentId: string, extra: object = {}) {
  await http.post(`/api/students/${studentId}/invoices`).set(h)
    .send({ year: 2031, month: 3, repeat: 1, amount: 100, dueDate: day(-30), paid: false, ...extra }).expect(201);
  return (await prisma.invoice.findFirstOrThrow({ where: { studentId, year: 2031, month: 3 } })).id;
}
const row = async (studentId: string, id: string) =>
  (await http.get(`/api/students/${studentId}/invoices`).set(h).expect(200)).body.rows.find((r: { id: string }) => r.id === id);
const edit = (id: string, body: object) => http.patch(`/api/invoices/${id}`).set(h).send(body);

before(async () => {
  await syncCatalog(prisma);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication<NestExpressApplication>());
  await app.init();
  http = request(app.getHttpServer());
  const email = `inv-${run}@e2e.test`;
  const r = await createAcademy(prisma, { academyName: `Mensalidades ${run}`, adminName: 'Admin', adminEmail: email, password: PASSWORD, disciplines: ['bjj'] });
  tenantId = r.tenant.id;
  const login = await http.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  h = { Authorization: `Bearer ${login.body.token}` };
  const disc = (await http.get('/api/disciplines').set(h).expect(200)).body.disciplines as { id: string }[];
  planId = (await http.post('/api/plans').set(h).send({ name: 'Adulto', price: 100, disciplineIds: [disc[0].id] }).expect(201)).body.id;
});

after(async () => {
  if (tenantId) await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${run}@e2e.test` } } });
  await app?.close();
  await prisma.$disconnect();
});

test('em aberto: valor, vencimento (com o atraso recalculado), validação e exclusão', async () => {
  const s = await student();
  const id = await launch(s);
  await http.post('/api/jobs/invoices/mark-overdue').set(h).send({}).expect(200);
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id } })).status, 'OVERDUE');

  await edit(id, { amount: 89.9 }).expect(200);
  let r = await row(s, id);
  assert.equal(r.amount, 89.9);
  assert.equal(r.state, 'overdue');
  assert.deepEqual([r.canEdit, r.canDelete], [true, true]);

  // dentro da tolerância não continua marcada como atrasada
  await edit(id, { dueDate: day(-1) }).expect(200);
  assert.equal((await row(s, id)).state, 'grace');
  await edit(id, { dueDate: day(10) }).expect(200);
  r = await row(s, id);
  assert.equal(r.state, 'upcoming');
  assert.equal(r.dueDate, day(10));
  await edit(id, { dueDate: day(-30) }).expect(200);
  assert.equal((await row(s, id)).state, 'overdue');

  for (const bad of [{ amount: -1 }, { amount: 1.234 }, { dueDate: '2031-02-31' }, { dueDate: '05/03/2031' }, { method: 'PIX' }, { paidAt: day(0) }, { reopen: true }])
    await edit(id, bad).expect(400);

  const log = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, entityId: id, action: 'invoices.update' }, orderBy: { createdAt: 'asc' } });
  const meta = log.meta as { before: { amount: number }; after: { amount: number } };
  assert.deepEqual([meta.before.amount, meta.after.amount], [100, 89.9]);

  await http.delete(`/api/invoices/${id}`).set(h).expect(200);
  assert.equal(await prisma.invoice.count({ where: { id } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: 'invoices.delete' } }), 1);
  await http.delete(`/api/invoices/${id}`).set(h).expect(404);
});

test('paga: o lançamento acompanha a correção; estorno remove o lançamento e permite pagar de novo', async () => {
  const s = await student();
  const id = await launch(s, { paid: true, paidAt: day(-5), method: 'PIX' });
  await http.delete(`/api/invoices/${id}`).set(h).expect(400);

  await edit(id, { amount: 120, paidAt: day(-2), method: 'CASH' }).expect(200);
  const r = await row(s, id);
  assert.deepEqual([r.state, r.amount, r.paidAt, r.methodCode, r.canDelete], ['paid', 120, day(-2), 'CASH', false]);
  const txs = await prisma.transaction.findMany({ where: { invoiceId: id } });
  assert.equal(txs.length, 1);
  assert.deepEqual([Number(txs[0].amount), iso(txs[0].date)], [120, day(-2)]);

  await edit(id, { reopen: true, method: 'PIX' }).expect(400);
  await edit(id, { reopen: true, dueDate: day(3) }).expect(200);
  const open = await prisma.invoice.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([open.status, open.paidAt, open.paymentMethod], ['PENDING', null, null]);
  assert.equal(await prisma.transaction.count({ where: { invoiceId: id } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: 'invoices.reopen' } }), 1);

  await http.post(`/api/invoices/${id}/pay`).set(h).send({ method: 'DEBIT' }).expect(201);
  assert.equal(await prisma.transaction.count({ where: { invoiceId: id } }), 1);
});

test('na cobrança da família: só o valor, e nada depois de paga; isenta não edita', async () => {
  const a = await student();
  const b = await student();
  const familyId = (await http.post('/api/families').set(h).send({
    guardian: { name: 'Ana Reis', email: `ana-${run}@e2e.test` }, billingMode: 'CONSOLIDATED', dueDay: 10, discountOverride: 'NONE', memberIds: [a, b],
  }).expect(201)).body.id as string;
  await http.post('/api/jobs/invoices/generate').set(h).send(next).expect(200);
  const inv = await prisma.invoice.findFirstOrThrow({ where: { studentId: a, ...next } });
  assert.ok(inv.familyChargeId);

  await edit(inv.id, { amount: 70 }).expect(200);
  const fin = (await http.get(`/api/families/${familyId}/finance`).set(h).expect(200)).body;
  assert.equal(fin.charges.find((c: { id: string }) => c.id === inv.familyChargeId).total, 170);
  await edit(inv.id, { dueDate: day(20) }).expect(400);
  await http.delete(`/api/invoices/${inv.id}`).set(h).expect(400);

  const paid = (await http.post(`/api/families/${familyId}/charges/${inv.familyChargeId}/pay`).set(h).send({ method: 'PIX' }).expect(200)).body;
  assert.equal(paid.total, 170);
  await edit(inv.id, { amount: 60 }).expect(400);
  await edit(inv.id, { reopen: true }).expect(400);
  assert.equal((await row(a, inv.id)).canEdit, false);

  const s = await student();
  const id = await launch(s);
  await prisma.invoice.update({ where: { id }, data: { status: 'EXEMPT' } });
  await edit(id, { amount: 1 }).expect(400);
  await http.delete(`/api/invoices/${id}`).set(h).expect(400);
});

test('financeiro da academia: edita e exclui lançamento manual e expõe as mensalidades de cada linha', async () => {
  const id = (await http.post('/api/finance/transactions').set(h)
    .send({ type: 'EXPENSE', description: 'Aluguel', note: 'Sala 1', amount: 500, date: '2032-05-10', category: 'Aluguel', status: 'PENDING' }).expect(201)).body.id as string;
  const editTx = (body: object) => http.patch(`/api/finance/transactions/${id}`).set(h).send(body);
  const rows = async () => (await http.get('/api/finance').query({ year: 2032, month: 5 }).set(h).expect(200)).body.rows as
    { id: string; source: string; amount: number; date: string; status: string; note: string | null; invoices?: { id: string; canEdit: boolean }[] }[];

  await editTx({ amount: 550.5, date: '2032-05-12', status: 'PAID', note: '' }).expect(200);
  const r = (await rows()).find((x) => x.id === id)!;
  assert.deepEqual([r.amount, r.date, r.status, r.note], [550.5, '2032-05-12', 'paid', null]);
  for (const bad of [{ amount: 0 }, { date: '2032-02-31' }, { description: '' }, { type: 'X' }]) await editTx(bad).expect(400);
  const log = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, entityId: id, action: 'finance.transactions.update' } });
  assert.equal((log.meta as { before: { amount: number } }).before.amount, 500);

  const [a, b] = [await student(), await student()];
  const ids = [await launch(a, { dueDate: '2032-05-20' }), await launch(b, { dueDate: '2032-05-20' })];
  const g = (await rows()).find((x) => x.source === 'INVOICE_GROUP')!;
  assert.deepEqual(g.invoices!.map((i) => i.id).sort(), [...ids].sort());
  assert.ok(g.invoices!.every((i) => i.canEdit));

  // lançamento de mensalidade não se edita por aqui, só pela mensalidade
  await http.post(`/api/invoices/${ids[0]}/pay`).set(h).send({ method: 'PIX' }).expect(201);
  const tx = await prisma.transaction.findFirstOrThrow({ where: { invoiceId: ids[0] } });
  await http.patch(`/api/finance/transactions/${tx.id}`).set(h).send({ amount: 1 }).expect(404);
  await http.delete(`/api/finance/transactions/${tx.id}`).set(h).expect(404);

  await http.delete(`/api/finance/transactions/${id}`).set(h).expect(200);
  assert.ok(!(await rows()).some((x) => x.id === id));
  assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: 'finance.transactions.delete' } }), 1);
});
