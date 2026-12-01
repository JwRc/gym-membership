import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendsSlot, findConflicts, normalizeSlotSelection, slotSummary } from './schedule';

test('sem horários escolhidos o aluno frequenta todos', () => {
  assert.equal(attendsSlot([], 's1'), true);
});

test('com horários escolhidos frequenta só eles', () => {
  assert.equal(attendsSlot(['s1', 's3'], 's1'), true);
  assert.equal(attendsSlot(['s1', 's3'], 's2'), false);
});

test('escolher todos os horários vira turma inteira', () => {
  assert.deepEqual(normalizeSlotSelection(['a', 'b', 'c'], ['c', 'a', 'b']), []);
  assert.deepEqual(normalizeSlotSelection(['a', 'b'], undefined), []);
  assert.deepEqual(normalizeSlotSelection(['a', 'b'], []), []);
});

test('seleção parcial ignora ids de outra turma e repetidos', () => {
  assert.deepEqual(normalizeSlotSelection(['a', 'b', 'c'], ['a', 'a', 'x']), ['a']);
});

test('seleção só com ids de outra turma vira turma inteira', () => {
  assert.deepEqual(normalizeSlotSelection(['a', 'b'], ['x']), []);
});

test('conflitos: sobreposição no mesmo dia, ignorando o próprio slot', () => {
  const groups = [
    { name: 'Boxe 1', slots: [{ id: 's1', weekday: 0, startMin: 1170, endMin: 1260 }] },
    { name: 'Boxe 2', slots: [{ id: 's2', weekday: 1, startMin: 1170, endMin: 1260 }] },
  ];
  assert.deepEqual(findConflicts(groups, 0, 1200, 1230), ['Boxe 1 (19:30–21:00)']);
  assert.deepEqual(findConflicts(groups, 0, 1260, 1320), []);
  assert.deepEqual(findConflicts(groups, 0, 1170, 1260, 's1'), []);
});

test('resumo dos horários frequentados', () => {
  assert.deepEqual(slotSummary([{ weekday: 2, startMin: 1170, endMin: 1260 }, { weekday: 0, startMin: 1170, endMin: 1260 }]), {
    days: 'Seg · Qua',
    time: '19:30–21:00',
  });
});
