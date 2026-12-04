// Valida modelos/padroes.json. Usado no GitHub (antes de publicar) e por quem edita.
//
//   node scripts/modelos.mjs            → valida e lista os modelos
//   node scripts/modelos.mjs --json     → imprime os modelos no formato interno (usado na publicação)

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashModelos, validarArquivo } from "../shared/core/modelos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = join(ROOT, "modelos", "padroes.json");

let data;
try {
  data = JSON.parse(readFileSync(FILE, "utf8"));
} catch (e) {
  console.error(`modelos/padroes.json não é um JSON válido: ${e.message}`);
  process.exit(1);
}

const result = validarArquivo(data);
if (!result.ok) {
  console.error(`modelos/padroes.json tem ${result.erros.length} problema(s):`);
  for (const erro of result.erros) console.error(`  • ${erro}`);
  process.exit(1);
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(result.modelos));
} else {
  console.log(`modelos/padroes.json está válido: ${result.modelos.length} modelos (versão ${await hashModelos(result.modelos)}).`);
  for (const m of result.modelos) console.log(`  ${m.trigger.padEnd(14)} ${m.name}${m.interactive ? "  (formulário)" : ""}`);
}
