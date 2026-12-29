/**
 * CPF do aluno e do responsável, de ponta a ponta.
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
let planId: string;
let n = 0;

const body = (extra: object = {}) => ({
  name: `Aluno ${++n}`, birthDate: '2015-01-01', email: `c${n}-${run}@e2e.test`, monthlyFee: 100, dueDay: 5, consent: true, planId, ...extra,
});
const create = (extra: object = {}) => http.post('/api/students').set(h).send(body(extra));
const edit = (id: string, b: object) => http.patch(`/api/students/${id}`).set(h).send(b);
const detail = async (id: string) => (await http.get(`/api/students/${id}`).set(h).expect(200)).body;

before(async () => {
  await syncCatalog(prisma);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication<NestExpressApplication>());
  await app.init();
  http = request(app.getHttpServer());
  const email = `cpf-${run}@e2e.test`;
  const r = await createAcademy(prisma, { academyName: `CPF ${run}`, adminName: 'Admin', adminEmail: email, password: PASSWORD, disciplines: ['bjj'] });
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

const A = '529.982.247-25';
const B = '111.444.777-35';

test('cadastro: opcional, normalizado, validado e único na academia', async () => {
  const id = (await create({ cpf: A, guardianName: 'Paulo', guardianCpf: B }).expect(201)).body.id as string;
  const d = await detail(id);
  assert.deepEqual([d.cpf, d.guardian.cpf], ['52998224725', '11144477735']);

  // sem CPF, quantos forem; o responsável pode repetir
  await create().expect(201);
  await create({ cpf: '', guardianName: 'Paulo', guardianCpf: B }).expect(201);

  assert.match((await create({ cpf: '52998224725' }).expect(409)).body.message, /CPF/);
  const { email } = d;
  assert.match((await create({ email }).expect(409)).body.message, /e-mail/);
  await create({ cpf: '123.456.789-00' }).expect(400);
  await create({ guardianName: 'Paulo', guardianCpf: '111.111.111-11' }).expect(400);
  await create({ guardianCpf: B }).expect(400);
});

test('edição: troca, mantém quando não vem, apaga quando vazio; exportação e anonimização', async () => {
  const id = (await create({ cpf: B, guardianName: 'Ana', guardianCpf: A }).expect(201)).body.id as string;
  await edit(id, { phone: '(11) 91234-5678' }).expect(200);
  assert.equal((await detail(id)).cpf, '11144477735');
  await edit(id, { cpf: A }).expect(409);
  await edit(id, { cpf: '1' }).expect(400);
  await edit(id, { guardianName: null }).expect(400);
  await edit(id, { cpf: '', guardianCpf: null }).expect(200);
  let d = await detail(id);
  assert.deepEqual([d.cpf, d.guardian.cpf], [null, null]);

  await edit(id, { cpf: B, guardianCpf: A }).expect(200);
  const { aluno } = (await http.get(`/api/students/${id}/export`).set(h).expect(200)).body;
  assert.deepEqual([aluno.cpf, aluno.responsavel.cpf], ['11144477735', '52998224725']);

  await http.post(`/api/students/${id}/anonymize`).set(h).send({}).expect((r) => assert.ok(r.status < 300, r.text));
  const s = await prisma.student.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([s.cpf, s.guardianCpf], [null, null]);
  // o CPF fica livre para um novo cadastro
  await create({ cpf: B }).expect(201);
});

test('planilha: importa os CPFs e aponta o que já existe', async () => {
  const send = (cpf: string, email: string) => http.post('/api/students/import').set(h).attach('file', Buffer.from(
    `Nome;E-mail;Data de nascimento;Mensalidade;Vencimento;CPF;Responsável;CPF do responsável\nBia ${email};${email};01/02/2014;100;5;${cpf};Paulo;${B}\n`), 'alunos.csv');
  await send('012.345.678-90', `imp1-${run}@e2e.test`).expect(201);
  const s = await prisma.student.findFirstOrThrow({ where: { tenantId, email: `imp1-${run}@e2e.test` } });
  assert.deepEqual([s.cpf, s.guardianCpf], ['01234567890', '11144477735']);
  const r = await send(A, `imp2-${run}@e2e.test`).expect(400);
  assert.ok(JSON.stringify(r.body).includes('Já existe um aluno com esse CPF'));
});

test('edição: null apaga os campos opcionais e campo ausente não mexe', async () => {
  const full = { gender: 'M', phone: '(11) 91234-5678', medicalNotes: 'Asma', guardianName: 'Ana', guardianRelation: 'Mãe', guardianPhone: '(11) 99876-5432' };
  const id = (await create(full).expect(201)).body.id as string;
  const saved = () => prisma.student.findUniqueOrThrow({
    where: { id }, select: { gender: true, phone: true, medicalNotes: true, guardianName: true, guardianRelation: true, guardianPhone: true },
  });
  await edit(id, { dueDay: 5 }).expect(200);
  assert.deepEqual(await saved(), full);
  const cleared = Object.fromEntries(Object.keys(full).map((k) => [k, null]));
  await edit(id, cleared).expect(200);
  assert.deepEqual(await saved(), cleared);
});
