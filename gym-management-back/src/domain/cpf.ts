/** CPF: regras puras. No banco fica só com números. */

function checkDigit(digits: string): number {
  // pesos decrescentes até 2: 10…2 para o 1º dígito, 11…2 para o 2º
  const sum = [...digits].reduce((acc, d, i) => acc + Number(d) * (digits.length + 1 - i), 0);
  return ((sum * 10) % 11) % 10;
}

/** Recebe os 11 números. Sequências repetidas (111.111.111-11) passam na conta, mas não existem. */
export function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  return checkDigit(digits.slice(0, 9)) === Number(digits[9]) && checkDigit(digits.slice(0, 10)) === Number(digits[10]);
}

/** "529.982.247-25" → "52998224725". '' se vazio; null se inválido. */
export function parseCpf(v: string | null | undefined): string | null {
  const s = (v ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/[.\-\s]/g, '');
  return isValidCpf(digits) ? digits : null;
}
