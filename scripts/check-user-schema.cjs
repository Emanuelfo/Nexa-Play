// Somente leitura; usa exatamente a conexão e o modelo do backend.
const { QueryTypes } = require('sequelize');
const db = require('../src/config/database');
const Usuario = require('../src/models/Usuario');
const logErro = require('../src/utils/logErro');

async function run() {
  const columns = await db.query(`
    SELECT n.nspname AS schema, c.relname AS table, a.attname AS column,
      pg_catalog.format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE a.attrelid = to_regclass('usuarios') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum`, { type: QueryTypes.SELECT });
  const expected = Object.values(Usuario.rawAttributes).map(attribute => attribute.field);
  const missing = expected.filter(field => !columns.some(column => column.column === field));
  const skills = columns.find(column => column.column === 'habilidades');
  const incompatible = skills && skills.type !== 'text[]'
    ? [{ column: 'habilidades', expected: 'text[]', actual: skills.type }]
    : [];
  console.log(JSON.stringify({
    event: 'user_schema_check',
    schema: columns[0]?.schema,
    table: columns[0]?.table || 'usuarios',
    table_exists: columns.length > 0,
    missing_columns: missing,
    incompatible_columns: incompatible,
    compatible: columns.length > 0 && !missing.length && !incompatible.length,
  }));
  if (!columns.length || missing.length || incompatible.length) process.exitCode = 1;
}

run().catch(error => {
  logErro('user_schema_check_error', undefined, error, { operation: 'inspect_user_schema', table: 'usuarios' });
  process.exitCode = 1;
}).finally(() => db.close());
