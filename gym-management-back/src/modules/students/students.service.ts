import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit/audit.module';
import { AuthUser } from '../../common/auth/auth.types';
import { CacheService } from '../../common/cache/cache.module';
import { brDate, dateOnly, diffDays, initials, iso, num, today } from '../../common/util';
import { parseCpf } from '../../domain/cpf';
import { attendsSlot, normalizeSlotSelection, slotSummary } from '../../domain/schedule';
import { checkSlot } from '../classes/slot.dto';
import { AcademyQueries, duration } from '../shared/academy.queries';
import { addRank } from '../shared/ranks';
import { PlansService } from '../plans/plans.module';
import { InvoicesService } from './invoices.service';
import { CreateStudentDto, ListStudentsQuery, PrivateTrainingInput, StudentClassInput, UpdateStudentDto } from './students.dto';

type Tx = Prisma.TransactionClient;
export const privateClassName = (studentName: string) => `Particular · ${studentName.trim()}`;

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Erro de e-mail/CPF repetido em mensagem para a tela; outros erros passam como vieram. */
function duplicateError(e: unknown): unknown {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return e;
  const target = String((e.meta?.target as string[] | string | undefined) ?? '');
  return new ConflictException(`Já existe um aluno com esse ${target.includes('cpf') ? 'CPF' : 'e-mail'}.`);
}

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly q: AcademyQueries,
    private readonly cache: CacheService,
    private readonly invoices: InvoicesService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
  ) {}

  async list(tenantId: string, f: ListStudentsQuery) {
    const all = await this.cache.getOrSet(tenantId, 'students:rows', 120, () => this.q.studentRows(tenantId));
    const status = f.status ?? 'ACTIVE';
    const counts = { ACTIVE: 0, INACTIVE: 0, LOCKED: 0, all: all.length };
    all.forEach((s) => counts[s.status]++);

    const q = f.q ? norm(f.q.trim()) : '';
    const digits = f.q?.replace(/\D/g, '') ?? '';
    const rows = all.filter((s) => {
      if (status !== 'all' && s.status !== status) return false;
      if (f.disciplineId && f.disciplineId !== 'all' && !s.disciplines.some((d) => d.id === f.disciplineId)) return false;
      if (f.finance && f.finance !== 'all') {
        if (f.finance === 'ok' && s.finance.key !== 'ok') return false;
        if (f.finance === 'today' && s.finance.key !== 'today') return false;
        if (f.finance === 'late' && s.finance.key !== 'late') return false;
      }
      if (q && !norm(s.name).includes(q) && !(digits.length >= 3 && (s.phone ?? '').replace(/\D/g, '').includes(digits))) return false;
      return true;
    });
    return { counts, total: all.length, rows: rows.map(({ openInvoices: _o, ...r }) => r) };
  }

  async detail(tenantId: string, id: string) {
    const disc = await this.q.disciplines(tenantId);
    const s = await this.prisma.student.findFirst({
      where: { id, tenantId, anonymizedAt: null },
      include: {
        plan: true,
        user: { select: { id: true } },
        family: { select: { id: true, name: true, billingMode: true, dueDay: true, guardian: { select: { name: true, studentId: true } } } },
        ranks: true,
        promotions: { orderBy: { date: 'desc' } },
        enrollments: {
          include: {
            slots: { select: { slotId: true } },
            classGroup: { include: { slots: { orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }, instructor: true, discipline: true } },
          },
        },
      },
    });
    if (!s) throw new NotFoundException('Aluno não encontrado.');
    const isPrivate = (g: { privateStudentId: string | null }) => g.privateStudentId === s.id;
    const t = today();
    const row = (await this.q.studentRows(tenantId)).find((r) => r.id === id)!;
    const fin = await this.invoices.forStudent(tenantId, id);

    return {
      id: s.id,
      name: s.name,
      initials: initials(s.name),
      gender: s.gender,
      status: s.status,
      finance: row.finance,
      email: s.email,
      phone: s.phone,
      cpf: s.cpf,
      birthDate: iso(s.birthDate),
      age: Math.floor(diffDays(s.birthDate, t) / 365.25),
      startDate: iso(s.startDate),
      since: duration(diffDays(s.startDate, t)),
      monthlyFee: num(s.monthlyFee),
      dueDay: s.dueDay,
      plan: s.plan ? { id: s.plan.id, name: s.plan.name } : null,
      hasAccess: !!s.user,
      family: s.family
        ? {
            id: s.family.id,
            name: s.family.name,
            guardianName: s.family.guardian.name,
            isGuardian: s.family.guardian.studentId === s.id,
            billingMode: s.family.billingMode,
            dueDay: s.family.billingMode === 'CONSOLIDATED' ? s.family.dueDay : null,
          }
        : null,
      medicalNotes: s.medicalNotes,
      consentAt: s.consentAt?.toISOString() ?? null,
      guardian: s.guardianName ? { name: s.guardianName, relation: s.guardianRelation, phone: s.guardianPhone, cpf: s.guardianCpf } : null,
      ranks: s.ranks
        .filter((r) => disc.has(r.disciplineId))
        .map((r) => {
          const d = disc.get(r.disciplineId)!;
          return {
            ...this.q.rankView(d, r, t),
            history: s.promotions
              .filter((p) => p.disciplineId === r.disciplineId)
              .map((p) => {
                const lv = d.levels.find((l) => l.order === p.levelOrder);
                return {
                  id: p.id,
                  title: p.title,
                  date: brDate(p.date),
                  color: lv?.color ?? '#888',
                  color2: lv?.color2 ?? null,
                  instructor: p.instructorName,
                };
              }),
          };
        }),
      classes: s.enrollments.map((e) => ({
        id: e.classGroup.id,
        name: e.classGroup.name,
        color: e.classGroup.discipline.color,
        instructor: e.classGroup.instructor?.name ?? null,
        private: isPrivate(e.classGroup),
        // [] = todos os horários da turma
        slotIds: e.slots.map((x) => x.slotId),
        // dias/horário só do que o aluno frequenta
        ...slotSummary(e.classGroup.slots.filter((x) => attendsSlot(e.slots.map((y) => y.slotId), x.id))),
      })),
      // para preencher o formulário
      privateTrainings: s.enrollments
        .filter((e) => isPrivate(e.classGroup))
        .map((e) => ({
          classGroupId: e.classGroup.id,
          disciplineId: e.classGroup.disciplineId,
          instructorId: e.classGroup.instructorId,
          slots: e.classGroup.slots.map((x) => ({ weekday: x.weekday, startMin: x.startMin, endMin: x.endMin })),
        })),
      invoices: fin,
    };
  }

  async create(tenantId: string, dto: CreateStudentDto) {
    const disc = await this.q.disciplines(tenantId);
    const ranks = dto.ranks ?? [];
    const plan = dto.planId ? await this.plans.assignable(tenantId, dto.planId) : null;
    const planDisc = plan?.disciplines.filter((x) => disc.has(x.disciplineId)) ?? [];
    if (!ranks.length && !planDisc.length) throw new BadRequestException('Escolha pelo menos uma modalidade.');
    const classes = this.classInputs(dto);
    await this.checkClassGroups(tenantId, classes);
    await this.checkPrivateTrainings(tenantId, dto.privateTrainings);
    for (const r of ranks) {
      const d = disc.get(r.disciplineId);
      if (!d) throw new BadRequestException('Modalidade inválida.');
      if (d.levels.length && !d.levels.some((l) => l.order === r.levelOrder)) throw new BadRequestException(`Nível inválido em ${d.name}.`);
    }
    const start = dto.startDate ? dateOnly(dto.startDate) : today();
    const email = dto.email?.trim().toLowerCase() || null;
    if (dto.familyId) {
      const fam = await this.prisma.family.count({ where: { id: dto.familyId, tenantId } });
      if (!fam) throw new BadRequestException('Família inválida.');
    } else if (!email) throw new BadRequestException('Informe o e-mail do aluno.');
    const guardianCpf = parseCpf(dto.guardianCpf) || null;
    if (guardianCpf && !dto.guardianName?.trim()) throw new BadRequestException('Informe o nome do responsável.');
    try {
      const { s, warnings } = await this.prisma.$transaction(async (tx) => {
        const s = await tx.student.create({
          data: {
            tenantId, name: dto.name.trim(), gender: dto.gender, birthDate: dateOnly(dto.birthDate), email, phone: dto.phone,
            cpf: parseCpf(dto.cpf) || null,
            monthlyFee: dto.monthlyFee, dueDay: dto.dueDay, startDate: start, planId: dto.planId || null,
            medicalNotes: dto.medicalNotes || null, guardianName: dto.guardianName || null,
            guardianRelation: dto.guardianRelation || null, guardianPhone: dto.guardianPhone || null, guardianCpf,
            familyId: dto.familyId || null, consentAt: new Date(),
          },
        });
        for (const r of ranks) await addRank(tx, s.id, disc.get(r.disciplineId)!, r.levelOrder, r.degree ?? 0, start);
        // modalidades e turmas do plano (turma lotada vira aviso)
        const warnings = await this.plans.applyToStudent(tx, {
          studentId: s.id, planId: plan?.id ?? null, prevPlanId: null, base: classes?.map((c) => c.classGroupId) ?? [], enrolled: [], disc, date: start,
        });
        await this.applySlotSelection(tx, s.id, classes);
        await this.syncPrivateTrainings(tx, tenantId, s, dto.privateTrainings);
        return { s, warnings };
      });
      await this.invoices.firstInvoice(tenantId, s.id);
      return { id: s.id, warnings };
    } catch (e) {
      throw duplicateError(e);
    }
  }

  async update(tenantId: string, id: string, dto: UpdateStudentDto) {
    await this.q.studentOr404(tenantId, id);
    const disc = await this.q.disciplines(tenantId);
    const current = await this.prisma.student.findUniqueOrThrow({
      where: { id },
      select: {
        name: true, consentAt: true, planId: true, familyId: true, guardianName: true, guardianCpf: true,
        enrollments: { select: { classGroupId: true, classGroup: { select: { privateStudentId: true } } } },
      },
    });
    const nextEmail = dto.email === undefined ? undefined : dto.email?.trim().toLowerCase() || null;
    if (nextEmail === null && !current.familyId) throw new BadRequestException('Informe o e-mail do aluno.');
    const { classGroupIds: _ids, classes: _classes, privateTrainings, addRanks, birthDate, email: _email, planId, consent, cpf, guardianCpf, ...rest } = dto;
    // o CPF do responsável não fica sem o nome dele
    const nextGuardianName = rest.guardianName === undefined ? current.guardianName : rest.guardianName;
    const nextGuardianCpf = guardianCpf === undefined ? current.guardianCpf : parseCpf(guardianCpf);
    if (nextGuardianCpf && !nextGuardianName?.trim()) throw new BadRequestException('Informe o nome do responsável.');
    const classes = this.classInputs(dto);
    // turmas particulares do aluno não entram na troca de turmas comuns: quem cuida delas é o syncPrivateTrainings
    const privateIds = current.enrollments.filter((e) => e.classGroup.privateStudentId === id).map((e) => e.classGroupId);
    const classGroupIds = classes && [...new Set([...classes.map((c) => c.classGroupId), ...privateIds])];
    const nextPlanId = planId === undefined ? current.planId : planId || null;
    const planChanged = nextPlanId !== current.planId;
    if (planChanged && nextPlanId) await this.plans.assignable(tenantId, nextPlanId);
    await this.checkClassGroups(tenantId, classes, id);
    await this.checkPrivateTrainings(tenantId, privateTrainings);
    return this.prisma.$transaction(async (tx) => {
      await tx.student.update({
        where: { id },
        data: {
          ...rest,
          ...(birthDate ? { birthDate: dateOnly(birthDate) } : {}),
          ...(nextEmail !== undefined ? { email: nextEmail } : {}),
          ...(cpf !== undefined ? { cpf: parseCpf(cpf) || null } : {}),
          ...(guardianCpf !== undefined ? { guardianCpf: nextGuardianCpf || null } : {}),
          ...(planId !== undefined ? { planId: planId || null } : {}),
          // mantém a data original do consentimento; desmarcar registra a revogação
          ...(consent === true && !current.consentAt ? { consentAt: new Date() } : {}),
          ...(consent === false ? { consentAt: null } : {}),
        },
      });
      for (const r of addRanks ?? []) {
        const d = disc.get(r.disciplineId);
        if (!d) throw new BadRequestException('Modalidade inválida.');
        const has = await tx.studentRank.findUnique({ where: { studentId_disciplineId: { studentId: id, disciplineId: d.id } } });
        if (!has) await addRank(tx, id, d, r.levelOrder, r.degree ?? 0, today());
      }
      let warnings: string[] = [];
      if (planChanged) {
        // entra nas modalidades/turmas do plano novo e sai das turmas do antigo
        const enrolled = current.enrollments.map((e) => e.classGroupId);
        warnings = await this.plans.applyToStudent(tx, {
          studentId: id, planId: nextPlanId, prevPlanId: current.planId, base: classGroupIds ?? enrolled, enrolled, disc, date: today(),
        });
      } else if (classGroupIds) {
        await tx.enrollment.deleteMany({ where: { studentId: id, classGroupId: { notIn: classGroupIds } } });
        await tx.enrollment.createMany({ data: classGroupIds.map((classGroupId) => ({ studentId: id, classGroupId })), skipDuplicates: true });
      }
      await this.applySlotSelection(tx, id, classes);
      const name = rest.name?.trim() || current.name;
      await this.syncPrivateTrainings(tx, tenantId, { id, name }, privateTrainings, name !== current.name);
      return { id, warnings };
    }).catch((e) => {
      throw duplicateError(e);
    });
  }

  /** `classes` (com horários) ou o legado `classGroupIds` (turmas inteiras). */
  private classInputs(dto: { classes?: StudentClassInput[]; classGroupIds?: string[] }): StudentClassInput[] | undefined {
    return dto.classes ?? dto.classGroupIds?.map((classGroupId) => ({ classGroupId }));
  }

  /** Turmas enviadas pelo formulário: da academia, não particulares de outro aluno, horários da própria turma. */
  private async checkClassGroups(tenantId: string, classes?: StudentClassInput[], studentId?: string) {
    if (!classes?.length) return;
    const unique = [...new Set(classes.map((c) => c.classGroupId))];
    const groups = await this.prisma.classGroup.findMany({
      where: { id: { in: unique }, tenantId },
      select: { id: true, name: true, privateStudentId: true, slots: { select: { id: true } } },
    });
    if (groups.length !== unique.length) throw new BadRequestException('Turma inválida.');
    for (const c of classes) {
      const g = groups.find((x) => x.id === c.classGroupId)!;
      if (g.privateStudentId && g.privateStudentId !== studentId) throw new BadRequestException(`${g.name} é uma turma particular de outro aluno.`);
      if (c.slotIds?.some((sid) => !g.slots.some((x) => x.id === sid))) throw new BadRequestException(`Horário inválido em ${g.name}.`);
    }
  }

  /** Grava os horários escolhidos nas turmas em que o aluno ficou matriculado. */
  private async applySlotSelection(tx: Tx, studentId: string, classes?: StudentClassInput[]) {
    if (!classes?.length) return;
    const enrolled = await tx.enrollment.findMany({
      where: { studentId, classGroupId: { in: classes.map((c) => c.classGroupId) } },
      select: { classGroupId: true, classGroup: { select: { slots: { select: { id: true } } } } },
    });
    for (const e of enrolled) {
      const chosen = classes.find((c) => c.classGroupId === e.classGroupId)?.slotIds;
      const ids = normalizeSlotSelection(e.classGroup.slots.map((x) => x.id), chosen);
      await tx.enrollmentSlot.deleteMany({ where: { studentId, classGroupId: e.classGroupId } });
      if (ids.length) await tx.enrollmentSlot.createMany({ data: ids.map((slotId) => ({ studentId, classGroupId: e.classGroupId, slotId })) });
    }
  }

  private async checkPrivateTrainings(tenantId: string, list?: PrivateTrainingInput[]) {
    if (!list?.length) return;
    const disc = await this.q.disciplines(tenantId);
    const seen = new Set<string>();
    for (const p of list) {
      const d = disc.get(p.disciplineId);
      if (!d) throw new BadRequestException('Modalidade inválida no treino particular.');
      if (seen.has(d.id)) throw new BadRequestException(`Só um treino particular por modalidade (${d.name}).`);
      seen.add(d.id);
      p.slots.forEach(checkSlot);
      if (p.instructorId && !(await this.prisma.instructor.count({ where: { id: p.instructorId, tenantId } })))
        throw new BadRequestException('Instrutor inválido no treino particular.');
    }
  }

  /**
   * Treino particular = turma exclusiva "Particular · Nome" (capacidade 1), uma por modalidade.
   * `list` undefined não mexe nas particulares (só renomeia, se o aluno mudou de nome).
   */
  private async syncPrivateTrainings(tx: Tx, tenantId: string, student: { id: string; name: string }, list: PrivateTrainingInput[] | undefined, renamed = false) {
    const name = privateClassName(student.name);
    const existing = await tx.classGroup.findMany({ where: { tenantId, privateStudentId: student.id }, select: { id: true, disciplineId: true } });
    if (!list) {
      if (renamed && existing.length) await tx.classGroup.updateMany({ where: { id: { in: existing.map((g) => g.id) } }, data: { name } });
      return;
    }
    const keep = new Set(list.map((p) => p.disciplineId));
    const gone = existing.filter((g) => !keep.has(g.disciplineId)).map((g) => g.id);
    if (gone.length) await tx.classGroup.deleteMany({ where: { id: { in: gone } } });
    for (const p of list) {
      const rank = await tx.studentRank.count({ where: { studentId: student.id, disciplineId: p.disciplineId } });
      if (!rank) throw new BadRequestException('O treino particular precisa ser de uma modalidade do aluno.');
      const slots = p.slots.map((x) => ({ weekday: x.weekday, startMin: x.startMin, endMin: x.endMin }));
      const ex = existing.find((g) => g.disciplineId === p.disciplineId);
      if (ex) {
        await tx.classSlot.deleteMany({ where: { classGroupId: ex.id } });
        await tx.classGroup.update({ where: { id: ex.id }, data: { name, instructorId: p.instructorId || null, slots: { create: slots } } });
        await tx.enrollment.upsert({
          where: { studentId_classGroupId: { studentId: student.id, classGroupId: ex.id } },
          update: {},
          create: { studentId: student.id, classGroupId: ex.id },
        });
      } else {
        await tx.classGroup.create({
          data: {
            tenantId, name, disciplineId: p.disciplineId, instructorId: p.instructorId || null, capacity: 1, privateStudentId: student.id,
            slots: { create: slots }, enrollments: { create: { studentId: student.id } },
          },
        });
      }
    }
  }

  /** LGPD: todos os dados do aluno, para entregar a ele (portabilidade/acesso). */
  async exportData(user: AuthUser, id: string) {
    const s = await this.prisma.student.findFirst({
      where: { id, tenantId: user.tenantId, anonymizedAt: null },
      include: {
        tenant: { select: { name: true, cnpj: true } },
        plan: true,
        ranks: { include: { discipline: { select: { name: true } } } },
        promotions: { include: { discipline: { select: { name: true } } }, orderBy: { date: 'asc' } },
        enrollments: { include: { classGroup: { select: { name: true } } } },
        invoices: { orderBy: [{ year: 'asc' }, { month: 'asc' }] },
        sales: { include: { items: { include: { product: { select: { name: true } } } } }, orderBy: { date: 'asc' } },
        user: { select: { email: true, createdAt: true } },
        family: { select: { name: true, guardian: { select: { name: true, email: true, phone: true, relation: true } } } },
      },
    });
    if (!s) throw new NotFoundException('Aluno não encontrado.');
    await this.audit.record({ tenantId: user.tenantId, userId: user.sub, action: 'students.export', entity: 'students', entityId: id });
    return {
      exportadoEm: new Date().toISOString(),
      controlador: { academia: s.tenant.name, cnpj: s.tenant.cnpj },
      aluno: {
        nome: s.name, sexo: s.gender, dataNascimento: iso(s.birthDate), email: s.email, telefone: s.phone, cpf: s.cpf,
        situacao: s.status, dataInicio: iso(s.startDate), plano: s.plan?.name ?? null, mensalidade: num(s.monthlyFee), diaVencimento: s.dueDay,
        observacoesMedicas: s.medicalNotes,
        responsavel: s.guardianName ? { nome: s.guardianName, parentesco: s.guardianRelation, telefone: s.guardianPhone, cpf: s.guardianCpf } : null,
        familia: s.family
          ? { nome: s.family.name, titular: { nome: s.family.guardian.name, email: s.family.guardian.email, telefone: s.family.guardian.phone, parentesco: s.family.guardian.relation } }
          : null,
        consentimentoEm: s.consentAt?.toISOString() ?? null,
        cadastradoEm: s.createdAt.toISOString(),
        acessoAoSistema: s.user ? { email: s.user.email, criadoEm: s.user.createdAt.toISOString() } : null,
      },
      graduacoes: s.ranks.map((r) => ({ modalidade: r.discipline.name, nivel: r.levelOrder, grau: r.degree, desde: iso(r.levelSince) })),
      historicoGraduacoes: s.promotions.map((p) => ({ modalidade: p.discipline.name, titulo: p.title, data: iso(p.date), professor: p.instructorName })),
      turmas: s.enrollments.map((e) => e.classGroup.name),
      mensalidades: s.invoices.map((i) => ({ referencia: `${String(i.month).padStart(2, '0')}/${i.year}`, vencimento: iso(i.dueDate), valor: num(i.amount), situacao: i.status, pagaEm: iso(i.paidAt), formaPagamento: i.paymentMethod })),
      compras: s.sales.map((v) => ({ numero: v.number, data: iso(v.date), formaPagamento: v.paymentMethod, itens: v.items.map((it) => ({ produto: it.product.name, quantidade: it.qty, valorUnitario: num(it.unitPrice) })) })),
    };
  }

  /**
   * LGPD: apaga os dados pessoais a pedido do titular. Mensalidades pagas e
   * vendas ficam (registros financeiros), sem identificação. Mensalidades em
   * aberto, que não movimentaram dinheiro, são excluídas.
   */
  async anonymize(user: AuthUser, id: string) {
    const s = await this.prisma.student.findFirst({ where: { id, tenantId: user.tenantId, anonymizedAt: null }, select: { id: true } });
    if (!s) throw new NotFoundException('Aluno não encontrado.');
    const removed = 'Aluno removido';
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.student.update({
        where: { id },
        data: {
          name: removed, email: `removido-${id}@anon.invalid`, phone: null, cpf: null, gender: null, birthDate: dateOnly('1900-01-01'),
          medicalNotes: null, guardianName: null, guardianRelation: null, guardianPhone: null, guardianCpf: null,
          status: 'INACTIVE', consentAt: null, anonymizedAt: new Date(), planId: null, familyId: null,
        },
      });
      await tx.user.deleteMany({ where: { studentId: id } });
      await tx.enrollment.deleteMany({ where: { studentId: id } });
      // sai da família: deixa de ser o titular-aluno e sai das cobranças consolidadas
      await tx.guardian.updateMany({ where: { studentId: id }, data: { studentId: null } });
      const charges = await tx.invoice.findMany({ where: { studentId: id, familyChargeId: { not: null }, status: { in: ['PENDING', 'OVERDUE'] } }, select: { familyChargeId: true } });
      const open = await tx.invoice.deleteMany({ where: { studentId: id, status: { in: ['PENDING', 'OVERDUE'] }, transaction: null } });
      for (const c of new Set(charges.map((x) => x.familyChargeId!))) await this.invoices.refreshCharge(tx, c);
      // lançamentos de mensalidade levam o nome do aluno na descrição
      await tx.transaction.updateMany({ where: { invoice: { studentId: id } }, data: { description: `Mensalidade · ${removed}` } });
      return { openInvoicesRemoved: open.count };
    });
    await this.audit.record({ tenantId: user.tenantId, userId: user.sub, action: 'students.anonymize', entity: 'students', entityId: id, meta: result });
    return { ok: true, ...result };
  }
}
