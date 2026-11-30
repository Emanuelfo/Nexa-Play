const { setSession } = require("../services/session");
const bcrypt = require("bcrypt");
const { where, fn, col } = require("sequelize");
const Usuario = require("../models/Usuario");
const { ehEmail } = require("../utils/validacao");
const { dadosPublicos, gerarToken } = require("./usuarioController");
const logErro = require("../utils/logErro");

async function login(req, res) {
  let operation = "validate_login";
  try {
    const { id_login, senha, lembrar } = req.body;
    const invalido = () => res.status(401).json({ mensagem: "E-mail, usuário ou senha incorretos. Confira os dados ou crie uma conta." });

    if (typeof id_login !== "string" || !id_login.trim() || id_login.length > 255
      || typeof senha !== "string" || !senha || Buffer.byteLength(senha, "utf8") > 72
      || (lembrar !== undefined && typeof lembrar !== "boolean")) {
      return invalido();
    }

    const identificador = id_login.trim();
    const attributes = ["id", "nome_usuario", "email", "pontos", "senha"];
    operation = "find_login_user";
    const usuario = ehEmail(identificador)
      ? await Usuario.findOne({ attributes, where: where(fn("lower", fn("trim", col("email"))), identificador.toLowerCase()) })
      : await Usuario.findOne({
        attributes,
        where: where(fn("lower", col("nome_usuario")), identificador.replace(/^@/, "").toLowerCase()),
      });

    // Contas sem hash de senha (legado) nunca passam por este caminho.
    operation = "verify_password";
    if (usuario && typeof usuario.senha === "string" && usuario.senha
      && await bcrypt.compare(String(senha), usuario.senha)) {
      operation = "issue_session";
      setSession(req, res, gerarToken(usuario, !!lembrar), !!lembrar);
      return res.json({ usuario: dadosPublicos(usuario) });
    }
    invalido();
  } catch (erro) {
    logErro("login_error", req, erro, { operation, table: "usuarios" });
    res.status(500).json({ mensagem: "Não foi possível fazer login." });
  }
}

module.exports = { login };
