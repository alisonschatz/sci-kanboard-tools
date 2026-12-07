// Define o primeiro admin do backlog (os outros ele adiciona pela extensão).
//
//   npm run backlog:admin -- alison.schatz            → serviço publicado
//   npm run backlog:admin -- alison.schatz --local    → banco local (wrangler dev)
//
// A pessoa precisa ter entrado na extensão com a conta do Kanboard pelo menos uma vez.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Chama o wrangler pelo node, sem shell: funciona igual no Windows.
const WRANGLER = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));

const args = process.argv.slice(2);
const local = args.includes("--local");
const usuario = args.find((a) => !a.startsWith("--"));
if (!usuario || !/^[\w.@-]+$/.test(usuario)) {
  console.error("Informe o usuário do Kanboard: npm run backlog:admin -- alison.schatz");
  process.exit(1);
}

const sql = `INSERT OR IGNORE INTO backlog_admins (usuario_id, nome) SELECT id, nome FROM usuarios WHERE usuario = '${usuario}'; SELECT usuario_id, nome FROM backlog_admins;`;

const out = execFileSync(
  process.execPath,
  [WRANGLER, "d1", "execute", "sci-kanboard-tools", local ? "--local" : "--remote", "--json", "--command", sql],
  { encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)) },
);
const admins = JSON.parse(out).at(-1)?.results ?? [];
if (!admins.length) {
  console.error(`"${usuario}" não está no serviço. Entre na extensão com essa conta e rode de novo.`);
  process.exit(1);
}
console.log("Admins do backlog:", admins.map((a) => a.nome).join(", "));
