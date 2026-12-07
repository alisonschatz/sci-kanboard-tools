// Gera o pacote da Chrome Web Store a partir da pasta do projeto.
//
//   node scripts/build.mjs            → dist/chrome e dist/sci-kanboard-tools-<versão>.zip
//   node scripts/build.mjs --no-zip   → só a pasta dist/chrome
//   node scripts/build.mjs --universal → mantém o manifest que também abre no Firefox
//                                         (usado no .zip do site de download)
//
// O manifest.json da raiz serve para o Chrome, o Edge e o Firefox (carregando
// a pasta direto). O build só copia o que é da extensão, deixando de fora o
// site, os scripts e a documentação, e remove as chaves que o Chrome não usa.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip } from "./zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");

// Só isto entra no pacote. Site, scripts, testes e documentação ficam de fora.
const INCLUDE = ["manifest.json", "background.js", "assets", "backlog", "content", "modelos/padroes.json", "offscreen", "options", "popup", "service", "shared"];

// Legado (versões até a 4.6.0 liam os modelos em YAML). Pode ser apagado da pasta.
const LEGACY = ["assets/data", "shared/yaml-parser.js"];

const TARGETS = {
  chrome: {
    exclude: LEGACY,
    manifest(m) {
      const out = structuredClone(m);
      // "scripts" e "browser_specific_settings" existem só para o Firefox carregar a pasta.
      out.background = { service_worker: m.background.service_worker, type: m.background.type };
      delete out.browser_specific_settings;
      return out;
    },
  },
};

const isExcluded = (rel, exclude) =>
  exclude.some((path) => rel === path || rel.startsWith(path + "/"));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function build(target, { zip }) {
  const spec = TARGETS[target];
  const out = join(DIST, target);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  for (const entry of INCLUDE) {
    const src = join(ROOT, entry);
    if (!existsSync(src)) continue;
    cpSync(src, join(out, entry), {
      recursive: true,
      filter: (path) => !isExcluded(relative(ROOT, path).split(sep).join("/"), spec.exclude),
    });
  }

  const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
  const finalManifest = spec.manifest(manifest);
  writeFileSync(join(out, "manifest.json"), JSON.stringify(finalManifest, null, 2) + "\n");

  const files = walk(out);
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
  let line = `${target.padEnd(8)} dist/${target}  ${files.length} arquivos, ${(bytes / 1048576).toFixed(1)} MB`;

  if (zip) {
    const name = `sci-kanboard-tools-${finalManifest.version}.zip`;
    const entries = files
      .map((f) => ({ name: relative(out, f).split(sep).join("/"), data: readFileSync(f) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const buffer = createZip(entries);
    writeFileSync(join(DIST, name), buffer);
    line += `  →  dist/${name} (${(buffer.length / 1048576).toFixed(1)} MB)`;
  }
  console.log(line);
}

const zip = !process.argv.includes("--no-zip");
if (process.argv.includes("--universal")) TARGETS.chrome.manifest = (m) => m;
build("chrome", { zip });
