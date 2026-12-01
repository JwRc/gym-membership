/**
 * Matrícula por horário (aluno faz só alguns dias de cada turma) e treino particular
 * (turma exclusiva "Particular · Nome"), de ponta a ponta.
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
let mt: string;
let n = 0;

const SEG = 0, TER = 1, QUA = 2, QUI = 3, SEX = 4, SAB = 5;
const NOITE = { startMin: 19 * 60 + 30, endMin: 21 * 60 };

const student = (extra: object) =>
  http.post('/api/students').set(h).send({
    name: `Aluno ${++n}`, birthDate: '2000-01-01', email: `s${n}-${run}@e2e.test`, monthlyFee: 100, dueDay: 5, consent: true,
    ranks: [{ disciplineId: mt, levelOrder: 0 }], ...extra,
  });
const detail = async (id: string) => (await http.get(`/api/students/${id}`).set(h).expect(200)).body;

/** Turma com um horário por dia, sempre 19:30–21:00. Devolve id e slot ids por dia. */
async function turma(name: string, days: number[], capacity = 10) {
  const id = (await http.post('/api/classes').set(h).send({ name, disciplineId: mt, capacity }).expect(201)).body.id as string;
  const slots: Record<number, string> = {};
  for (const weekday of days) slots[weekday] = (await http.post(`/api/classes/${id}/slots`).set(h).send({ weekday, ...NOITE }).expect(201)).body.id;
  return { id, slots };
}

before(async () => {
  await syncCatalog(prisma);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication<NestExpressApplication>());
  await app.init();
  http = request(app.getHttpServer());
  const email = `horarios-${run}@e2e.test`;
  const r = await createAcademy(prisma, { academyName: `Horários ${run}`, adminName: 'Admin', adminEmail: email, password: PASSWORD, disciplines: ['mt'] });
  tenantId = r.tenant.id;
  const login = await http.post('/api/auth/login').set({}).send({ email, password: PASSWORD }).expect(200);
  h = { Authorization: `Bearer ${login.body.token}` };
  const disc = (await http.get('/api/disciplines').set(h).expect(200)).body.disciplines as { id: string; name: string }[];
  mt = disc.find((d) => d.name === 'Muay Thai')!.id;
});

after(async () => {
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${run}@e2e.test` } } });
  await app?.close();
  await prisma.$disconnect();
});

test('aluno faz Seg e Qua na turma 1 e Ter na turma 2', async () => {
  const t1 = await turma('Adulto 1', [SEG, QUA, SEX]);
  const t2 = await turma('Adulto 2', [TER, QUI, SAB]);
  const other = await turma('Outra', [SEG]);

  // horário de outra turma é recusado
  await student({ classes: [{ classGroupId: t1.id, slotIds: [other.slots[SEG]] }] }).expect(400);

  const a = (await student({
    classes: [
      { classGroupId: t1.id, slotIds: [t1.slots[SEG], t1.slots[QUA]] },
      { classGroupId: t2.id, slotIds: [t2.slots[TER]] },
    ],
  }).expect(201)).body.id;

  const d = await detail(a);
  const c1 = d.classes.find((c: { id: string }) => c.id === t1.id);
  const c2 = d.classes.find((c: { id: string }) => c.id === t2.id);
  assert.deepEqual([...c1.slotIds].sort(), [t1.slots[SEG], t1.slots[QUA]].sort());
  assert.equal(c1.days, 'Seg · Qua');
  assert.equal(c2.days, 'Ter');
  assert.equal(c1.private, false);

  // lotação conta a turma inteira; ocupação por horário mostra quem vai
  const list = (await http.get('/api/classes').set(h).expect(200)).body.classes as {
    id: string; count: number; slots: { id: string; studentIds: string[] }[];
  }[];
  const l1 = list.find((c) => c.id === t1.id)!;
  assert.equal(l1.count, 1);
  assert.deepEqual(l1.slots.find((s) => s.id === t1.slots[SEG])!.studentIds, [a]);
  assert.deepEqual(l1.slots.find((s) => s.id === t1.slots[SEX])!.studentIds, []);

  // escolher todos os horários = turma inteira
  await http.patch(`/api/students/${a}`).set(h).send({ classes: [{ classGroupId: t1.id, slotIds: Object.values(t1.slots) }] }).expect(200);
  const d2 = await detail(a);
  assert.deepEqual(d2.classes.map((c: { id: string }) => c.id), [t1.id]);
  assert.deepEqual(d2.classes[0].slotIds, []);
  assert.equal(d2.classes[0].days, 'Seg · Qua · Sex');

  // horário novo da turma entra para quem faz a turma inteira
  await http.post(`/api/classes/${t1.id}/slots`).set(h).send({ weekday: QUI, ...NOITE }).expect(201);
  assert.equal((await detail(a)).classes[0].days, 'Seg · Qua · Qui · Sex');
});

test('apagar o único horário escolhido tira o aluno da turma', async () => {
  const t = await turma('Sábado', [QUA, SAB]);
  const a = (await student({ classes: [{ classGroupId: t.id, slotIds: [t.slots[SAB]] }] }).expect(201)).body.id;
  const b = (await student({ classes: [{ classGroupId: t.id }] }).expect(201)).body.id;
  const r = await http.delete(`/api/classes/slots/${t.slots[SAB]}`).set(h).expect(200);
  assert.equal(r.body.warnings.length, 1);
  assert.deepEqual((await detail(a)).classes, []);
  assert.equal((await detail(b)).classes[0].days, 'Qua');
});

test('treino particular cria a turma exclusiva e acompanha o cadastro', async () => {
  const slots = [{ weekday: SEG, startMin: 7 * 60, endMin: 8 * 60 }, { weekday: QUI, startMin: 18 * 60, endMin: 19 * 60 }];
  // horário inválido
  await student({ privateTrainings: [{ disciplineId: mt, slots: [{ weekday: SEG, startMin: 480, endMin: 420 }] }] }).expect(400);
  // sem horário
  await student({ privateTrainings: [{ disciplineId: mt, slots: [] }] }).expect(400);

  const res = (await student({ name: 'Fulano de Tal', privateTrainings: [{ disciplineId: mt, slots }] }).expect(201)).body;
  const a = res.id as string;
  const g = await prisma.classGroup.findFirstOrThrow({ where: { privateStudentId: a }, include: { slots: true, enrollments: true } });
  assert.equal(g.name, 'Particular · Fulano de Tal');
  assert.equal(g.capacity, 1);
  assert.equal(g.slots.length, 2);
  assert.deepEqual(g.enrollments.map((e) => e.studentId), [a]);

  const d = await detail(a);
  assert.equal(d.privateTrainings.length, 1);
  assert.equal(d.classes[0].private, true);
  assert.equal(d.classes[0].days, 'Seg 07:00 · Qui 18:00');

  // outro aluno não entra na particular, nem por cadastro, nem pela turma, nem por plano
  await student({ classes: [{ classGroupId: g.id }] }).expect(400);
  const b = (await student({}).expect(201)).body.id;
  await http.post(`/api/classes/${g.id}/students`).set(h).send({ studentId: b }).expect(400);
  await http.post('/api/plans').set(h).send({ name: 'X', price: 1, disciplineIds: [mt], classGroupIds: [g.id] }).expect(400);

  // editar outras turmas não derruba a particular; renomear o aluno renomeia a turma
  const t = await turma('Adulto 3', [TER]);
  await http.patch(`/api/students/${a}`).set(h).send({ name: 'Fulano Silva', classes: [{ classGroupId: t.id }] }).expect(200);
  const d2 = await detail(a);
  assert.deepEqual(d2.classes.map((c: { name: string }) => c.name).sort(), ['Adulto 3', 'Particular · Fulano Silva']);

  // trocar horários mantém a mesma turma
  await http.patch(`/api/students/${a}`).set(h).send({ privateTrainings: [{ disciplineId: mt, slots: [{ weekday: SEX, startMin: 600, endMin: 660 }] }] }).expect(200);
  const g2 = await prisma.classGroup.findFirstOrThrow({ where: { privateStudentId: a }, include: { slots: true } });
  assert.equal(g2.id, g.id);
  assert.deepEqual(g2.slots.map((s) => s.weekday), [SEX]);

  // lista vazia remove a particular
  await http.patch(`/api/students/${a}`).set(h).send({ privateTrainings: [] }).expect(200);
  assert.equal(await prisma.classGroup.count({ where: { privateStudentId: a } }), 0);
  assert.deepEqual((await detail(a)).classes.map((c: { name: string }) => c.name), ['Adulto 3']);
});
