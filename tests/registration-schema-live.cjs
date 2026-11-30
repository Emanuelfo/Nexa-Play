// PostgreSQL real, somente usuários sintéticos em tabela TEMP e ROLLBACK.
// Não chama app.js, não modifica tabelas públicas nem consome suas sequências.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../src/config/database');
const Usuario = require('../src/models/Usuario');
const cadastro = require('../src/controllers/usuarioController');
const { login } = require('../src/controllers/authController');
const logErro = require('../src/utils/logErro');

process.env.JWT_SECRET = 'isolated-postgres-auth-test-secret-at-least-32-bytes';
process.env.NODE_ENV = 'test';

async function run() {
  const transaction = await db.transaction();
  const query = db.query.bind(db);
  let server;
  // Uma conexão garante que todas as consultas do modelo usem a tabela TEMP.
  db.query = (sql, options = {}) => query(sql, { ...options, transaction });
  try {
    await db.query(`CREATE TEMP TABLE usuarios (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      nome_usuario varchar(100) NOT NULL, nome_exibicao varchar(100) NOT NULL,
      email varchar(255) NOT NULL UNIQUE, senha varchar(255),
      pontos integer NOT NULL DEFAULT 0, biografia text NOT NULL DEFAULT '',
      avatar_url text, capa_url text, perfil_publico boolean NOT NULL DEFAULT true,
      mostrar_biografia boolean NOT NULL DEFAULT true, mostrar_pontos boolean NOT NULL DEFAULT true,
      mostrar_amigos boolean NOT NULL DEFAULT true, mostrar_conquistas boolean NOT NULL DEFAULT true,
      mostrar_progresso boolean NOT NULL DEFAULT true,
      criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now()
    ) ON COMMIT DROP`);
    await db.query('SET LOCAL search_path TO pg_temp, public');
    const [[resolved]] = await db.query("SELECT to_regclass('usuarios') = to_regclass('pg_temp.usuarios') AS isolated");
    assert.equal(resolved.isolated, true);
    await db.query('CREATE UNIQUE INDEX ON pg_temp.usuarios (lower(nome_usuario))');

    const password = 'synthetic-test-password';
    const hash = await bcrypt.hash(password, 4);
    await db.query(`INSERT INTO pg_temp.usuarios (nome_usuario, nome_exibicao, email, senha, pontos, biografia)
      VALUES ('existing_fixture', 'Existing fixture', 'existing@example.invalid', :hash, 123, 'Preserve fixture')`, {
      replacements: { hash },
    });
    const [[existingBefore]] = await db.query("SELECT to_jsonb(u) AS data FROM pg_temp.usuarios u WHERE nome_usuario = 'existing_fixture'");

    // Reproduz o INSERT anterior com o Sequelize instalado, sem SQL simulado.
    await db.query('SAVEPOINT before_old_insert');
    await assert.rejects(Usuario.create({
      nome_usuario: 'old_insert', nome_exibicao: 'Old insert', email: 'old@example.invalid', senha: hash,
    }, { returning: ['id', 'nome_usuario', 'email', 'pontos'] }), error => {
      assert.equal(error.original?.code, '42703');
      const original = console.error;
      let record;
      console.error = line => { record = JSON.parse(line); };
      try { logErro('registration_error', { requestId: 'synthetic-test' }, error, { operation: 'create_user' }); }
      finally { console.error = original; }
      assert.equal(record.column, 'habilidades');
      assert.equal(record.table, 'usuarios');
      return true;
    });
    await db.query('ROLLBACK TO SAVEPOINT before_old_insert');

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.requestId = 'synthetic-request'; next(); });
    app.post('/api/usuarios', cadastro.cadastrar);
    app.post('/api/login', login);
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const post = (endpoint, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const assertSession = (response, remember) => {
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly/);
      assert.equal(/Max-Age=/.test(cookie), remember);
      const token = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
      return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    };
    for (const phase of ['legacy', 'migrated']) {
      if (phase === 'migrated') {
        // Executa o SQL entregue ao usuário, redirecionando SOMENTE a tabela
        // para pg_temp e mantendo a transação externa sempre em rollback.
        const migration = fs.readFileSync(path.join(__dirname, '../db/migrations/20261130_cadastro_usuarios.sql'), 'utf8');
        const sql = migration.replace(/^BEGIN;\s*$/gm, '').replace(/^COMMIT;\s*$/gm, '')
          .replaceAll('public.usuarios', 'pg_temp.usuarios');
        await db.query(sql);
        await db.query(sql); // Idempotência.
      }
      let response = await post('login', { id_login: 'existing@example.invalid', senha: password });
      assert.equal(response.status, 200, 'conta existente continua entrando');
      assert.equal((await response.json()).usuario.pontos, 123);

      const username = `fixture_${phase}`;
      const email = `${phase}@example.invalid`;
      const body = { nome_completo: 'Synthetic fixture', nome_usuario: username.toUpperCase(), email: ` ${email.toUpperCase()} `, senha: password,
        pontos: 99999, habilidades: ['ignored'], perfil_publico: false };
      response = await post('usuarios', body);
      assert.equal(response.status, 201);
      const result = await response.json();
      assert.equal(result.usuario.nome_usuario, username);
      assert.equal(result.usuario.email, email);
      assert.equal(result.usuario.pontos, 0);
      assert.equal(result.usuario.senha, undefined);
      assert.equal(result.token, undefined);
      assert.equal(String(assertSession(response, false).id), String(result.usuario.id));
      const [[stored]] = await db.query('SELECT * FROM pg_temp.usuarios WHERE id = :id', { replacements: { id: result.usuario.id } });
      assert.notEqual(stored.senha, password);
      assert.equal(await bcrypt.compare(password, stored.senha), true);
      assert.equal(stored.biografia, '');
      assert.equal(stored.perfil_publico, true);
      assert.ok(stored.criado_em && stored.atualizado_em);
      if (phase === 'migrated') {
        assert.deepEqual(stored.habilidades, []);
        assert.equal(stored.area, null);
        assert.equal(stored.portfolio_url, null);
      }
      response = await post('usuarios', { ...body, nome_usuario: `other_${phase}` });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).campo, 'email');
      response = await post('usuarios', { ...body, email: `other_${phase}@example.invalid` });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).campo, 'nome_usuario');
      response = await post('login', { id_login: email, senha: 'wrong-password' });
      assert.equal(response.status, 401);
      for (const id_login of [` ${email.toUpperCase()} `, `@${username.toUpperCase()}`]) {
        response = await post('login', { id_login, senha: password, lembrar: true });
        assert.equal(response.status, 200);
        assert.equal(String(assertSession(response, true).id), String(result.usuario.id));
        assert.equal((await response.json()).usuario.senha, undefined);
      }
      const [[existingAfter]] = await db.query("SELECT to_jsonb(u) - 'area' - 'habilidades' - 'portfolio_url' AS data FROM pg_temp.usuarios u WHERE nome_usuario = 'existing_fixture'");
      assert.deepEqual(existingAfter.data, existingBefore.data);
      console.log(`PASS PostgreSQL ${phase}: registration 201, existing/new email and username login 200, wrong password 401, duplicates 409, bcrypt, cookies, defaults and fixture preservation.`);
    }
    // Uma coluna obrigatória ausente ainda deve falhar, com diagnóstico interno
    // preciso e resposta pública genérica (sem sucesso falso ou retry oculto).
    await db.query('SAVEPOINT required_column_error');
    await db.query('ALTER TABLE pg_temp.usuarios RENAME COLUMN nome_exibicao TO incompatible_name');
    const originalError = console.error;
    let record;
    console.error = line => { record = JSON.parse(line); };
    try {
      const response = await post('usuarios', {
        nome_completo: 'Synthetic failure', nome_usuario: 'failure_fixture', email: 'failure@example.invalid', senha: password,
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { mensagem: 'Não foi possível cadastrar o usuário.' });
      assert.equal(record.event, 'registration_error');
      assert.equal(record.request_id, 'synthetic-request');
      assert.equal(record.operation, 'create_user');
      assert.equal(record.column, 'nome_exibicao');
      assert.equal(record.error, '42703');
      assert.equal(record.sql, undefined);
      assert.equal(record.message, undefined);
    } finally {
      console.error = originalError;
      await db.query('ROLLBACK TO SAVEPOINT required_column_error');
    }
    console.log('PASS: original 42703 on usuarios.habilidades reproduced; additive migration runs twice; no public table writes.');
    console.log('PASS: required-column errors stay HTTP 500 with safe, correlated column/operation diagnostics.');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    db.query = query;
    await transaction.rollback();
  }
}

run().catch(error => {
  logErro('registration_schema_test_error', undefined, error, { operation: 'verify_registration' });
  // Assert messages contain only synthetic fixture data; never dump database errors.
  if (error.code === 'ERR_ASSERTION') console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
