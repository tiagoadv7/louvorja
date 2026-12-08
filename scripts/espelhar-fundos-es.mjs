// Espelha as imagens de fundo dos álbuns em português nos álbuns em espanhol
// (album_9012…album_9036): cada música em espanhol recebe os mesmos fundos da
// música equivalente do álbum português, slide a slide.
//
// Uso: node scripts/espelhar-fundos-es.mjs [pasta db] [--dry]
//   pasta db: padrão %APPDATA%/louvorja/db. O prepare-bundle copia o catálogo
//   espanhol de Documents/LouvorJA-dados/db quando ela existe — rode nas duas.
//   --pt=<pasta>: onde estão os álbuns em português (padrão: a própria pasta
//   ou %APPDATA%/louvorja/db).
//
// Como acha a equivalente:
//   - álbum: mesmo nome (Adoradores N) ou, senão, o álbum português do mesmo
//     ano da capa (capas/2003.bmp → "Ensina-me a Servir (2003)");
//   - música: atribuição única (cada música portuguesa usada uma vez só) que
//     maximiza semelhança do nome + semelhança da letra + duração parecida;
//   - slide: pela posição no tempo, proporcional à duração de cada gravação.
// O hinário (album_9000) tem fundos próprios e não entra.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const DB_DIR = args.find((a) => !a.startsWith("--")) || path.join(process.env.APPDATA || "", "louvorja", "db");

// Os álbuns em português podem estar em outra pasta (ex.: Documents/LouvorJA-dados/db,
// que o prepare-bundle usa, só tem o catálogo espanhol): --pt=<pasta>, ou o
// banco do app em %APPDATA%/louvorja/db quando a pasta indicada não tem pt_categories.
const ptArg = args.find((a) => a.startsWith("--pt="));
const APPDATA_DB = path.join(process.env.APPDATA || "", "louvorja", "db");
const PT_DIR = ptArg ? ptArg.slice(5)
  : fs.existsSync(path.join(DB_DIR, "pt_categories.json")) ? DB_DIR : APPDATA_DB;
const readFrom = (dir, file) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")); } catch { return null; }
};
const readJson = (file) => readFrom(DB_DIR, file);
const readPt = (file) => readFrom(PT_DIR, file);
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const grams = (s, n) => {
  const t = norm(s), r = new Map();
  for (let i = 0; i <= t.length - n; i++) { const g = t.slice(i, i + n); r.set(g, (r.get(g) || 0) + 1); }
  return r;
};
// Dice sobre n-gramas de caracteres: pega cognatos (Esperanza/Esperança, Señor/Senhor).
const similarity = (a, b, n = 2) => {
  const A = grams(a, n), B = grams(b, n);
  let common = 0, ta = 0, tb = 0;
  for (const v of A.values()) ta += v;
  for (const v of B.values()) tb += v;
  if (!ta || !tb) return 0;
  for (const [k, v] of A) common += Math.min(v, B.get(k) || 0);
  return (2 * common) / (ta + tb);
};
const seconds = (t) => (t ? String(t).split(":").map(Number).reduce((a, b) => a * 60 + b, 0) : 0);
const lyricText = (m) => (m.lyric || []).map((l) => l.lyric).join(" ");

// Atribuição ótima espanhol → português (álbuns têm até ~16 faixas: DP por máscara).
function assign(score) {
  const n = score.length, m = score[0]?.length || 0, memo = new Map();
  const solve = (i, mask) => {
    if (i === n) return [0, []];
    const key = `${i},${mask}`;
    if (memo.has(key)) return memo.get(key);
    const skip = solve(i + 1, mask);
    let best = [skip[0], [-1, ...skip[1]]];
    for (let j = 0; j < m; j++) {
      if (mask & (1 << j)) continue;
      const r = solve(i + 1, mask | (1 << j));
      if (score[i][j] + r[0] > best[0]) best = [score[i][j] + r[0], [j, ...r[1]]];
    }
    memo.set(key, best);
    return best;
  };
  return solve(0, 0)[1];
}

const ptAlbums = [];
for (const category of readPt("pt_categories.json") || []) {
  for (const a of category.albums || []) if (!ptAlbums.some((x) => x.id_album === a.id_album)) ptAlbums.push(a);
}
if (!ptAlbums.length) {
  console.error(`pt_categories.json não encontrado em ${PT_DIR}`);
  process.exit(1);
}

let changedMusics = 0, changedSlides = 0;
for (let albumId = 9001; albumId <= 9999; albumId++) {
  const album = readJson(`album_${albumId}.json`);
  if (!album) continue;
  const esMusics = (album.musics || []).map((m) => readJson(`music_${m.id_music}.json`)).filter(Boolean);
  if (!esMusics.length) continue;

  const coverYear = (String(esMusics[0].albums?.[0]?.url_image || "").match(/(\d{4})/) || [])[1];
  const ptAlbum =
    ptAlbums.find((p) => norm(p.name) === norm(album.name)) ||
    ptAlbums.find((p) => coverYear && (p.subtitle || "").match(/\d{4}/g)?.includes(coverYear));
  const ptAlbumJson = ptAlbum && readPt(`album_${ptAlbum.id_album}.json`);
  const ptMusics = (ptAlbumJson?.musics || []).map((m) => readPt(`music_${m.id_music}.json`)).filter((m) => m?.lyric?.length);
  if (!ptMusics.length) {
    console.log(`${albumId} ${album.name}: álbum português não encontrado no banco — pulando`);
    continue;
  }

  const score = esMusics.map((e) => ptMusics.map((p) => {
    const diff = Math.abs(seconds(e.duration) - seconds(p.duration));
    return similarity(e.name, p.name) + 1.5 * similarity(lyricText(e), lyricText(p), 3) + 0.5 * Math.max(0, 1 - diff / 30);
  }));
  const match = assign(score);
  console.log(`\n${albumId} ${album.name} ← ${ptAlbum.id_album} ${ptAlbum.name}`);

  esMusics.forEach((es, i) => {
    const pt = ptMusics[match[i]];
    if (!pt) { console.log(`  ${es.name}: sem equivalente`); return; }
    const esDur = seconds(es.duration) || 1, ptDur = seconds(pt.duration) || esDur;
    const ptSlides = pt.lyric
      .filter((l) => l.url_image)
      .map((l) => ({ t: seconds(l.time), url_image: l.url_image, image_position: l.image_position ?? null }))
      .sort((a, b) => a.t - b.t);
    let changed = 0;
    const set = (obj, key, value) => { if (obj[key] !== value) { obj[key] = value; changed++; } };

    set(es, "url_image", pt.url_image || ptSlides[0]?.url_image || es.url_image);
    set(es, "image_position", pt.image_position ?? null);
    es.lyric.forEach((l, k) => {
      // Posição no tempo proporcional à duração (as gravações têm andamentos
      // parecidos); sem tempo, usa a posição relativa do slide.
      const target = l.time ? seconds(l.time) * (ptDur / esDur) : (k / Math.max(1, es.lyric.length - 1)) * ptDur;
      let slide = ptSlides[0];
      for (const s of ptSlides) { if (s.t <= target + 0.5) slide = s; else break; }
      if (!slide) return;
      set(l, "url_image", slide.url_image);
      set(l, "image_position", slide.image_position);
    });

    if (changed) {
      changedMusics++;
      changedSlides += changed;
      if (!dry) fs.writeFileSync(path.join(DB_DIR, `music_${es.id_music}.json`), JSON.stringify(es), "utf8");
    }
    const imgs = new Set(es.lyric.map((l) => l.url_image)).size;
    console.log(`  ${es.name} ← ${pt.name} (${imgs} fundo${imgs > 1 ? "s" : ""}${changed ? "" : ", já igual"})`);
  });
}
console.log(`\n${dry ? "[simulação] " : ""}${changedMusics} músicas atualizadas (${changedSlides} campos).`);
