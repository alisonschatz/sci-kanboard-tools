// Publica modelos/padroes.json no banco do serviço (tabela modelos_equipe).
//
//   node scripts/publicar-modelos.mjs            → banco na Cloudflare (--remote)
//   node scripts/publicar-modelos.mjs --local    → banco local (wrangler dev)
//
// Valida o arquivo antes; se houver erro, nada é gravado. A troca é feita numa
// única transação: quem consultar vê a versão antiga ou a nova, nunca metade.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashModelos, validarArquivo } from "../../shared/core/modelos.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, "..", "..", "modelos", "padroes.json");
const local = process.argv.includes("--local");
const origem = process.env.GITHUB_SHA ? `commit ${process.env.GITHUB_SHA.slice(0, 7)}` : "manual";

const result = validarArquivo(JSON.parse(readFileSync(FILE, "utf8")));
if (!result.ok) {
  console.error("modelos/padroes.json tem problemas; nada foi publicado:");
  for (const erro of result.erros) console.error(`  • ${erro}`);
  process.exit(1);
}

const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
const versao = await hashModelos(result.modelos);
const sql = [
  "DELETE FROM modelos_equipe;",
  ...result.modelos.map((m, i) =>
    `INSERT INTO modelos_equipe (id, ordem, atalho, nome, categoria, descricao, interativo, texto) VALUES (${q(m.id)}, ${i}, ${q(m.trigger)}, ${q(m.name)}, ${q(m.category)}, ${q(m.description)}, ${m.interactive ? 1 : 0}, ${q(m.replace)});`),
  `INSERT OR REPLACE INTO publicacoes_modelos (versao, quantidade, origem, publicado_em) VALUES (${q(versao)}, ${result.modelos.length}, ${q(origem)}, ${Date.now()});`,
].join("\n");

const dir = mkdtempSync(join(tmpdir(), "modelos-"));
const sqlFile = join(dir, "publicar.sql");
writeFileSync(sqlFile, sql);
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "sci-kanboard-tools", local ? "--local" : "--remote", "--file", sqlFile, "--yes"], {
    cwd: join(HERE, ".."),
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  console.log(`\n${result.modelos.length} modelos publicados (versão ${versao}, ${origem}).`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
