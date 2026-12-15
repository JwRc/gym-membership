import { IsBoolean, IsEnum, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export class LaunchInvoicesDto {
  @IsInt() @Min(2000) year: number;
  @IsInt() @Min(1) @Max(12) month: number;
  @IsIn([1, 3, 6, 12]) repeat: number;
  @IsNumber() @Min(0) amount: number;
  @IsString() dueDate: string; // vencimento do primeiro mês
  @IsBoolean() paid: boolean;
  @IsOptional() @IsString() paidAt?: string;
  @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod;
}

export class PayInvoiceDto {
  @IsEnum(PaymentMethod) method: PaymentMethod;
  @IsOptional() @IsString() paidAt?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BAD_DATE = { message: 'Informe uma data válida.' };

/** Edição de mensalidade: só o que for enviado muda. */
export class UpdateInvoiceDto {
  /** valor final (líquido, já com o desconto família) */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Informe um valor válido.' }) @Min(0, { message: 'Informe um valor válido.' }) amount?: number;
  @IsOptional() @Matches(DATE, BAD_DATE) @IsISO8601({ strict: true }, BAD_DATE) dueDate?: string;
  @IsOptional() @Matches(DATE, BAD_DATE) @IsISO8601({ strict: true }, BAD_DATE) paidAt?: string;
  @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod;
  /** estorna o pagamento: a mensalidade volta para em aberto */
  @IsOptional() @IsBoolean() reopen?: boolean;
}

export class GenerateInvoicesDto {
  @IsInt() @Min(2000) year: number;
  @IsInt() @Min(1) @Max(12) month: number;
}
