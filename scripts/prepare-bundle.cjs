/**
 * prepare-bundle.cjs
 *
 * Monta bundled/config/ com o que o instalador do app (electron-builder,
 * "extraFiles" em package.json) leva para <pasta do app>/config:
 *   - capas/ dos álbuns
 *   - áudios de aviso do Cronômetro do Culto (abertura, 5 e 1 minuto)
 *
 * Origem (a primeira que tiver as capas; cada áudio, a primeira que o tiver):
 *   1. LOUVORJA_DATA_DIR, ou Documentos/LouvorJA-dados
 *   2. pasta config/ do LouvorJA Delphi instalado (Windows)
 *
 * bundled/ não é versionado (ver .gitignore). Sem origem, mantém o que já
 * estiver em bundled/config; se não houver nada, o build segue e o
 * instalador sai sem esses arquivos (o app busca as capas na API, e o
 * cronômetro procura os áudios nas pastas config/ conhecidas).
 *
 * Uso: node scripts/prepare-bundle.cjs (roda sozinho no npm run electron:build)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const CUE_FILES = ['abertura_escsb.mp3', '5minutos_escsb.mp3', '1minuto_escsb.mp3'];
const COVER_RE = /\.(bmp|jpe?g|png|webp|gif)$/i;

const BUNDLED_CONFIG = path.join(__dirname, '..', 'bundled', 'config');

const CANDIDATES = [
  process.env.LOUVORJA_DATA_DIR || path.join(os.homedir(), 'Documents', 'LouvorJA-dados'),
  ...(process.platform === 'win32' ? [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Louvor JA', 'config'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Louvor JA', 'config'),
    'C:\\Louvor JA\\config',
    'C:\\LouvorJA\\config',
  ] : []),
];

const isFile = (p) => { try { return fs.statSync(p).isFile() && fs.statSync(p).size > 0; } catch (_) { return false; } };
const coversIn = (dir) => { try { return fs.readdirSync(dir).filter((f) => COVER_RE.test(f)); } catch (_) { return []; } };

// Primeira pasta candidata que tiver capas
function findCoversDir() {
  return CANDIDATES.find((dir) => coversIn(path.join(dir, 'capas')).length) || null;
}
// Primeira pasta candidata que tiver o áudio (cada um pode vir de um lugar)
function findCue(file) {
  const dir = CANDIDATES.find((d) => isFile(path.join(d, file)));
  return dir ? path.join(dir, file) : null;
}

// Copia só se o destino não existir ou for diferente (tamanho/data)
function copyIfChanged(src, dest) {
  try {
    const a = fs.statSync(src), b = fs.statSync(dest);
    if (a.size === b.size && a.mtimeMs <= b.mtimeMs) return false;
  } catch (_) { /* destino não existe */ }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

function main() {
  const coversDir = findCoversDir();
  if (coversDir) {
    let copied = 0;
    for (const f of coversIn(path.join(coversDir, 'capas'))) {
      if (copyIfChanged(path.join(coversDir, 'capas', f), path.join(BUNDLED_CONFIG, 'capas', f))) copied++;
    }
    console.log(`[prepare-bundle] capas de ${coversDir}: ${copied} copiadas agora`);
  } else {
    console.log('[prepare-bundle] capas: nenhuma origem encontrada — mantendo as de bundled/config');
  }
  console.log(`[prepare-bundle] capas no instalador: ${coversIn(path.join(BUNDLED_CONFIG, 'capas')).length}`);

  const missing = [];
  for (const f of CUE_FILES) {
    const from = findCue(f);
    if (from) copyIfChanged(from, path.join(BUNDLED_CONFIG, f));
    if (!isFile(path.join(BUNDLED_CONFIG, f))) missing.push(f);
  }
  console.log(missing.length
    ? `[prepare-bundle] áudios do cronômetro: faltando ${missing.join(', ')}`
    : '[prepare-bundle] áudios do cronômetro: 3 de 3 no instalador');
}

main();
