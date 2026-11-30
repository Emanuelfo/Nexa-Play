const test = require('node:test');
const assert = require('node:assert/strict');
const logErro = require('../src/utils/logErro');

function capture(error, context) {
  const original = console.error;
  let line;
  console.error = value => { line = value; };
  try { logErro('registration_error', { requestId: 'fixture-request', body: { senha: 'secret-password' } }, error, context); }
  finally { console.error = original; }
  return { line, record: JSON.parse(line) };
}

test('42703 identifica coluna e tabela mesmo sem o campo column do driver', () => {
  const { record } = capture({
    name: 'SequelizeDatabaseError',
    original: { code: '42703', message: 'column "habilidades" of relation "usuarios" does not exist', position: '98' },
  }, { operation: 'create_user' });
  assert.deepEqual(record, {
    event: 'registration_error', request_id: 'fixture-request', error: '42703',
    error_type: 'SequelizeDatabaseError', operation: 'create_user', table: 'usuarios', column: 'habilidades', position: 98,
  });
});

test('diagnóstico aceita parent/column estruturados e SELECT com alias', () => {
  let result = capture({ name: 'SequelizeDatabaseError', parent: { code: '42703', column: 'nome_exibicao', schema: 'public', table: 'usuarios' } });
  assert.equal(result.record.column, 'nome_exibicao');
  assert.equal(result.record.schema, 'public');
  result = capture({ code: '42703', message: 'column "Usuario.habilidades" does not exist' }, { table: 'usuarios' });
  assert.equal(result.record.column, 'habilidades');
  assert.equal(result.record.table, 'usuarios');
});

test('logs nunca incluem mensagem, SQL, parâmetros, stack, credenciais ou dados da requisição', () => {
  const secret = 'private@example.invalid secret-password postgresql://credential';
  const { line, record } = capture({
    name: 'SequelizeUniqueConstraintError', message: secret, stack: secret, sql: secret, parameters: [secret],
    original: { code: '23505', detail: secret, message: secret, column: secret, table: secret, schema: secret, position: secret },
  }, { operation: 'create_user', table: 'usuarios', extra: secret });
  assert.equal(record.error, '23505');
  assert.equal(record.table, 'usuarios');
  assert.equal(record.column, undefined);
  assert.doesNotMatch(line, /private@|secret-password|postgresql:|parameters|stack|detail/);
  assert.equal(capture(new Error(secret)).record.error, 'Error');
});
