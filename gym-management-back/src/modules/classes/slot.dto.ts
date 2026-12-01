import { BadRequestException } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';

export const OPEN_MIN = 6 * 60;
export const CLOSE_MIN = 22 * 60;

export class SlotDto {
  @IsInt() @Min(0) @Max(6) weekday: number;
  @IsInt() @Min(OPEN_MIN) @Max(CLOSE_MIN) startMin: number;
  @IsInt() @Min(OPEN_MIN) @Max(CLOSE_MIN) endMin: number;
}

export function checkSlot(s: SlotDto) {
  if (s.endMin <= s.startMin) throw new BadRequestException('O horário de término precisa ser depois do início.');
}
