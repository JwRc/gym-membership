import { Type } from 'class-transformer';
import {
  ArrayMinSize, Equals, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min, MinLength, ValidateBy, ValidateIf, ValidateNested,
} from 'class-validator';
import { Gender, StudentStatus } from '@prisma/client';
import { parseCpf } from '../../domain/cpf';
import { SlotDto } from '../classes/slot.dto';

/** CPF com ou sem pontuação, dígitos conferidos; vazio é aceito. */
const IsCpf = (message: string) =>
  ValidateBy({ name: 'isCpf', validator: { validate: (v) => typeof v === 'string' && parseCpf(v) !== null, defaultMessage: () => message } });

export class StudentRankInput {
  @IsString() disciplineId: string;
  @IsInt() @Min(0) levelOrder: number;
  @IsOptional() @IsInt() @Min(0) degree?: number;
}

/** Turma + horários escolhidos (sem `slotIds` ou vazio = todos os horários). */
export class StudentClassInput {
  @IsString() classGroupId: string;
  @IsOptional() @IsArray() @IsString({ each: true }) slotIds?: string[];
}

/** Treino particular: vira uma turma exclusiva "Particular · Nome" (uma por modalidade). */
export class PrivateTrainingInput {
  @IsString() disciplineId: string;
  @IsOptional() @IsString() instructorId?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'Informe pelo menos um horário do treino particular.' })
  @ValidateNested({ each: true }) @Type(() => SlotDto) slots: SlotDto[];
}

export class CreateStudentDto {
  @IsString() @MinLength(3) name: string;
  @IsOptional() @IsEnum(Gender) gender?: Gender;
  @IsString() birthDate: string; // YYYY-MM-DD
  /** Obrigatório, exceto para membro de família (o contato fica com o titular). */
  @ValidateIf((o) => o.email != null && o.email !== '') @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsCpf('CPF do aluno inválido.') cpf?: string;
  @IsNumber() @Min(0) monthlyFee: number;
  @IsInt() @Min(1) @Max(31) dueDay: number;
  @IsOptional() @IsString() startDate?: string;
  @IsOptional() @IsString() planId?: string;
  @IsOptional() @IsString() medicalNotes?: string;
  @IsOptional() @IsString() guardianName?: string;
  @IsOptional() @IsString() guardianRelation?: string;
  @IsOptional() @IsString() guardianPhone?: string;
  @IsOptional() @IsCpf('CPF do responsável inválido.') guardianCpf?: string;
  /** Já entra como membro desta família */
  @IsOptional() @IsString() familyId?: string;
  /** Opcional quando o plano já traz modalidades. */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => StudentRankInput) ranks?: StudentRankInput[];
  /** Legado: turmas inteiras. Prefira `classes`. */
  @IsOptional() @IsArray() @IsString({ each: true }) classGroupIds?: string[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => StudentClassInput) classes?: StudentClassInput[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PrivateTrainingInput) privateTrainings?: PrivateTrainingInput[];
  /** LGPD: autorização do aluno/responsável para o uso dos dados (obrigatória no cadastro) */
  @Equals(true, { message: 'Confirme o consentimento do aluno (ou responsável) para o uso dos dados.' }) consent: boolean;
}

export class UpdateStudentDto {
  @IsOptional() @IsString() @MinLength(3) name?: string;
  /** nos campos opcionais, null apaga e ausente não mexe */
  @IsOptional() @IsEnum(Gender) gender?: Gender | null;
  @IsOptional() @IsString() birthDate?: string;
  /** null/vazio só para membro de família */
  @ValidateIf((o) => o.email != null && o.email !== '') @IsEmail() email?: string | null;
  @IsOptional() @IsString() phone?: string | null;
  /** null/vazio apaga */
  @IsOptional() @IsCpf('CPF do aluno inválido.') cpf?: string | null;
  @IsOptional() @IsEnum(StudentStatus) status?: StudentStatus;
  @IsOptional() @IsNumber() @Min(0) monthlyFee?: number;
  @IsOptional() @IsInt() @Min(1) @Max(31) dueDay?: number;
  @IsOptional() @IsString() planId?: string | null;
  @IsOptional() @IsString() medicalNotes?: string | null;
  @IsOptional() @IsString() guardianName?: string | null;
  @IsOptional() @IsString() guardianRelation?: string | null;
  @IsOptional() @IsString() guardianPhone?: string | null;
  /** null/vazio apaga */
  @IsOptional() @IsCpf('CPF do responsável inválido.') guardianCpf?: string | null;
  /** Legado: turmas inteiras. Prefira `classes`. */
  @IsOptional() @IsArray() @IsString({ each: true }) classGroupIds?: string[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => StudentClassInput) classes?: StudentClassInput[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PrivateTrainingInput) privateTrainings?: PrivateTrainingInput[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => StudentRankInput) addRanks?: StudentRankInput[];
  @IsOptional() @IsBoolean() consent?: boolean;
}

export class ListStudentsQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() disciplineId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'INACTIVE', 'LOCKED', 'all']) status?: string;
  @IsOptional() @IsIn(['all', 'ok', 'today', 'late']) finance?: string;
}
