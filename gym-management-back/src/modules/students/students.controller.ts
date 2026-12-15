import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can, CurrentUser, NoAutoAudit } from '../../common/auth/decorators';
import { AuthUser } from '../../common/auth/auth.types';
import { StudentsService } from './students.service';
import { InvoicesService } from './invoices.service';
import { CreateStudentDto, ListStudentsQuery, UpdateStudentDto } from './students.dto';
import { LaunchInvoicesDto, PayInvoiceDto, UpdateInvoiceDto } from './invoices.dto';

@Can('students.read')
@Controller()
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly invoices: InvoicesService,
  ) {}

  @Get('students')
  list(@CurrentUser() u: AuthUser, @Query() q: ListStudentsQuery) {
    return this.students.list(u.tenantId, q);
  }

  @Can('students.write') @Post('students')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateStudentDto) {
    return this.students.create(u.tenantId, dto);
  }

  @Get('students/:id')
  detail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.students.detail(u.tenantId, id);
  }

  @Can('students.write') @Patch('students/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateStudentDto) {
    return this.students.update(u.tenantId, id, dto);
  }

  @Get('students/:id/invoices')
  invoicesOf(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.invoices.forStudent(u.tenantId, id);
  }

  @Can('students.export') @Get('students/:id/export')
  exportData(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.students.exportData(u, id);
  }

  @Can('students.delete') @NoAutoAudit() @Post('students/:id/anonymize') @HttpCode(200)
  anonymize(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.students.anonymize(u, id);
  }

  @Can('invoices.write') @Post('students/:id/invoices')
  launch(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: LaunchInvoicesDto) {
    return this.invoices.launch(u.tenantId, id, dto);
  }

  @Can('invoices.write') @Post('invoices/:id/pay')
  pay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PayInvoiceDto) {
    return this.invoices.pay(u.tenantId, id, dto);
  }

  // auditoria própria, com os valores de antes e depois
  @Can('invoices.write') @NoAutoAudit() @Patch('invoices/:id')
  updateInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateInvoiceDto) {
    return this.invoices.update(u, id, dto);
  }

  @Can('invoices.write') @NoAutoAudit() @Delete('invoices/:id')
  removeInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.invoices.remove(u, id);
  }
}
