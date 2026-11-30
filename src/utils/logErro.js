// Nunca registrar message/detail/sql/parameters/stack: podem conter dados pessoais,
// hashes de senha ou credenciais. Somente metadados estruturais são permitidos.
function identifier(value) {
  return typeof value === "string" && /^[a-z_][a-z0-9_]{0,62}$/i.test(value) ? value : undefined;
}

function logErro(evento, req, erro, context = {}) {
  const databaseError = erro?.original || erro?.parent || erro;
  const code = databaseError?.code;
  // O PostgreSQL nem sempre preenche o campo column para SQLSTATE 42703.
  // Extraímos apenas identificadores da mensagem padronizada, nunca a mensagem.
  const missing = code === "42703" && typeof databaseError.message === "string"
    ? databaseError.message.match(/^column "(?:[a-z_][a-z0-9_]*\.)?([a-z_][a-z0-9_]*)" (?:of relation "([a-z_][a-z0-9_]*)" )?does not exist$/i)
    : null;
  console.error(JSON.stringify({
    event: evento,
    request_id: req?.requestId,
    error: typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : identifier(erro?.name) || "Error",
    error_type: identifier(erro?.name),
    operation: identifier(context.operation),
    schema: identifier(databaseError?.schema),
    table: identifier(databaseError?.table) || identifier(missing?.[2]) || identifier(context.table),
    column: identifier(databaseError?.column) || identifier(missing?.[1]),
    position: /^\d{1,9}$/.test(String(databaseError?.position)) ? Number(databaseError.position) : undefined,
  }));
}

module.exports = logErro;
