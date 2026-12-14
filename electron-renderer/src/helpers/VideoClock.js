// Relógio único do vídeo local (Mídia › Vídeo).
//
// O som sai de UM lugar só: o <audio> da janela principal
// (components/VideoLocalPlayer.vue), que publica a cada 0,25 s
// "modules.video_player.config.clock" = { t, at, playing }:
//   t       — posição do áudio (s)
//   at      — Date.now() no momento da leitura (mesmo relógio em todas as janelas)
//   playing — se o áudio estava tocando
//   src     — vídeo a que o tempo se refere (relógio de outro vídeo é ignorado)
//
// Projeção, retorno, janela PiP e miniplayer só mostram a IMAGEM, sempre mudos,
// e seguem esse relógio. Pequenas diferenças são corrigidas mudando a
// velocidade (sem salto de imagem); só uma diferença grande (seek, vídeo
// recém-carregado) faz um seek de verdade.
//
// Antes a correção era lenta (no máx. 8% de velocidade, ~3 s para alinhar) e o
// seek mirava só 80 ms à frente, então cada tela ficava alguns segundos num
// quadro diferente das outras depois de abrir, voltar ou buscar. Agora:
//   - correção proporcional mais forte (até 25%): alinha em ~1 s;
//   - o seek mira à frente pelo tempo que os seeks DESTE vídeo realmente levam
//     (medido no evento "seeked"), e não é repetido enquanto um está em curso;
//   - margem final de 15 ms (menos de meio quadro), também com o vídeo pausado.

const HARD = 0.35;       // acima disto (s), reposiciona (seek)
const SOFT = 0.015;      // abaixo disto, velocidade normal
const MAX_RATE = 0.25;   // ajuste máximo de velocidade (±25%)
const GAIN = 1.2;        // fração da diferença corrigida por segundo
const PAUSED_TOL = 0.03; // pausado: mesmo quadro (1 quadro a 30 fps ≈ 33 ms)

// Tempo que os seeks de cada <video> levam (média móvel), para mirar à frente.
const seekStats = new WeakMap();
function seekInfo(el) {
  let s = seekStats.get(el);
  if (s) return s;
  s = { lead: 0.15, startedAt: 0 };
  seekStats.set(el, s);
  el.addEventListener?.("seeked", () => {
    if (!s.startedAt) return; // seek feito por outro código (abrir, operador)
    const took = (performance.now() - s.startedAt) / 1000;
    s.startedAt = 0;
    s.lead = Math.max(0.05, Math.min(0.8, s.lead * 0.6 + took * 0.4));
  });
  return s;
}

// Posição em que o áudio está AGORA, estimada a partir da última leitura
export function expectedTime(clock, fallback = 0, src = null) {
  if (!clock || typeof clock.t !== "number") return fallback;
  if (src && clock.src && clock.src !== src) return fallback;
  if (!clock.playing) return clock.t;
  const elapsed = Math.max(0, Math.min(1.5, (Date.now() - (clock.at || 0)) / 1000));
  return clock.t + elapsed;
}

function clampToDuration(t, dur, loop) {
  if (!dur || !isFinite(dur)) return t;
  if (loop && t >= dur) return t % dur;
  return Math.min(t, Math.max(0, dur - 0.05));
}

// Aproxima o <video> do relógio. Retorna a diferença (s) para diagnóstico.
export function followClock(el, clock, { loop = false, src = null } = {}) {
  if (!el || !clock || el.readyState < 1) return 0;
  if (src && clock.src && clock.src !== src) return 0;
  // Um seek ainda em curso: esperar. Repetir agora reiniciaria a busca e a
  // imagem ficaria parada mais tempo.
  if (el.seeking) return 0;
  const dur = el.duration;
  const target = clampToDuration(expectedTime(clock), dur, loop);
  const drift = target - el.currentTime;
  if (el.paused) {
    if (Math.abs(drift) > PAUSED_TOL) el.currentTime = target;
    if (el.playbackRate !== 1) el.playbackRate = 1;
    return drift;
  }
  if (Math.abs(drift) > HARD) {
    // Mira onde o áudio vai estar quando o seek terminar
    const s = seekInfo(el);
    s.startedAt = performance.now();
    el.playbackRate = 1;
    el.currentTime = clampToDuration(target + s.lead, dur, loop);
  } else if (Math.abs(drift) > SOFT) {
    const rate = 1 + Math.max(-MAX_RATE, Math.min(MAX_RATE, drift * GAIN));
    if (Math.abs(el.playbackRate - rate) > 0.005) el.playbackRate = rate;
  } else if (el.playbackRate !== 1) {
    el.playbackRate = 1;
  }
  return drift;
}

// Liga um seguidor periódico ao <video> devolvido por getEl(). Retorna a função para desligar.
export function startFollowing(getEl, getClock, getOpts = () => ({}), ms = 100) {
  const id = setInterval(() => {
    try { followClock(getEl(), getClock(), getOpts()); } catch { /* */ }
  }, ms);
  return () => clearInterval(id);
}
