import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidCpf, parseCpf } from './cpf';

test('CPF válido, com ou sem pontuação, vira só números', () => {
  assert.equal(parseCpf('529.982.247-25'), '52998224725');
  assert.equal(parseCpf(' 52998224725 '), '52998224725');
  assert.equal(parseCpf('111.444.777-35'), '11144477735');
});

test('vazio é aceito (campo opcional)', () => {
  assert.equal(parseCpf(''), '');
  assert.equal(parseCpf('  '), '');
  assert.equal(parseCpf(null), '');
  assert.equal(parseCpf(undefined), '');
});

test('dígito errado, sequência repetida, tamanho errado e letras são inválidos', () => {
  for (const bad of ['529.982.247-24', '123.456.789-00', '111.111.111-11', '5299822472', '529982247250', 'abc', '529.982.247-2x'])
    assert.equal(parseCpf(bad), null, bad);
  assert.equal(isValidCpf('00000000000'), false);
});
