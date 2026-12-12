// Globo ao Vivo: o painel do dono.
// Busca os cliques novos a cada poucos segundos e, para cada um, gira o globo até a cidade,
// solta um ping dourado e mostra o cartão. "Simular clique" só desenha na tela (não grava nada).
import * as THREE from "./lib/three.module.min.js";
import { EffectComposer } from "./lib/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "./lib/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "./lib/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "./lib/addons/postprocessing/OutputPass.js";
import { Line2 } from "./lib/addons/lines/Line2.js";
import { LineMaterial } from "./lib/addons/lines/LineMaterial.js";
import { LineGeometry } from "./lib/addons/lines/LineGeometry.js";
import { BRAZIL_RINGS } from "./lib/brazil.js";

const D2R = Math.PI / 180;
const INTERVALO = 4000;          // ms entre as consultas de cliques novos
const LIMITE_PONTOS = 40;        // pontos que ficam no globo
const REDUZIR = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (id) => document.getElementById(id);
// ?embed=1: aberto dentro da Sala de controle (botão ⚙): mostra só ajustes e ferramentas, sem globo e sem som
const EMBED = new URLSearchParams(location.search).has("embed");
if (EMBED) document.documentElement.classList.add("embed");
const avisarSala = (tipo) => { if (EMBED && parent !== window) parent.postMessage({ sala: tipo }, location.origin); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const p01 = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const eOut = (k) => 1 - Math.pow(1 - k, 3);
const eIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

const UF = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal",
  ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais",
  PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };
const nomePais = (() => { try { const d = new Intl.DisplayNames(["pt-BR"], { type: "region" }); return (c) => (c ? d.of(c) : ""); } catch { return (c) => c || ""; } })();
const dinheiro = (v) => (v == null ? "" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
let pctComissao = 0, pctCategorias = {}; // porcentagens salvas no painel (aba Histórico)
const NOMES_ORIGEM = { instagram: "Instagram", tiktok: "TikTok", whatsapp: "WhatsApp", facebook: "Facebook", google: "Google", youtube: "YouTube",
  pinterest: "Pinterest", kwai: "Kwai", direto: "Acesso direto", site: "Próprio site", outro: "Outro site", desconhecida: "Sem informação" };
const nomeOrigem = (o) => NOMES_ORIGEM[o || "desconhecida"] || o;
const comissaoDe = (e) => { const pct = (e.categoria && pctCategorias[e.categoria]) || pctComissao; return pct && e.valor != null ? Math.round(e.valor * pct) / 100 : null; };
const textoComissao = (e) => {
  if (e.tipo === "venda") { const c = e.comissao ?? comissaoDe(e) ?? e.valor; return c == null ? "" : "+ " + dinheiro(c) + (e.plataforma ? " · " + e.plataforma : ""); }
  const c = comissaoDe(e); return c == null ? "" : "comissão possível " + dinheiro(c);
};
const hora = (ts) => new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const nomeEstado = (e) => (e.pais === "BR" && UF[e.uf]) || e.estado || "";

// ---------- Cena ----------
const canvas = $("cena");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setClearColor(0x010208, 1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.0005, 300);
const ll = (lat, lon, r = 1) => {
  const phi = (90 - lat) * D2R, th = (lon + 180) * D2R;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};

const loader = new THREE.TextureLoader();
const [dayTex, nightTex, waterTex, topoTex, cloudTex] = await Promise.all(
  ["earth-blue-marble.jpg", "earth-night.jpg", "earth-water.png", "earth-topology.png", "earth-clouds.jpg"].map((f) => loader.loadAsync("tex/" + f))
);
[topoTex, cloudTex].forEach((t) => { t.anisotropy = 8; });
cloudTex.wrapS = THREE.RepeatWrapping;
[dayTex, nightTex].forEach((t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; });
const sunDir = new THREE.Vector3(1, 0, 0);
// Sol na posição real de agora: o lado do globo que está de dia ou de noite é o de verdade.
function solAgora() {
  const d = new Date(), doy = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const h = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  sunDir.copy(ll(decl, -15 * (h - 12))).normalize();
}
solAgora(); setInterval(solAgora, 30000);
const nuvemDesloc = { value: 0 };
// tema do globo: 0 real (sol de agora), 1 noite, 2 dia, 3 neon. corMarca: a cor escolhida em Aparência
const temaU = { value: 0 }, corMarcaU = { value: new THREE.Color(0x2bff88) };
const TEMAS = { real: 0, noite: 1, dia: 2, neon: 3 };
let aparenciaAtual = "", logoNovo = null;
const LUZ_TEMA = "(tema > 1.5 && tema < 2.5) ? normalize(cameraPosition + vec3(0.0, 0.8, 0.0)) : normalize(sunDir)";

const VERT = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv; varying vec3 vN; varying vec3 vP;
  void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position,1.0); vP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }`;
const terra = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 192), new THREE.ShaderMaterial({
  uniforms: { dayMap: { value: dayTex }, nightMap: { value: nightTex }, waterMap: { value: waterTex }, topoMap: { value: topoTex },
    cloudMap: { value: cloudTex }, sunDir: { value: sunDir }, nuvem: nuvemDesloc, tema: temaU, corMarca: corMarcaU },
  vertexShader: VERT,
  fragmentShader: `
    #include <logdepthbuf_pars_fragment>
    uniform sampler2D dayMap, nightMap, waterMap, topoMap, cloudMap; uniform vec3 sunDir; uniform float nuvem; uniform float tema; uniform vec3 corMarca;
    varying vec2 vUv; varying vec3 vN; varying vec3 vP;
    // relevo: inclina a luz pelas montanhas (mapa de altitude)
    vec3 relevo(vec3 N, float h){
      vec3 sx = dFdx(vP), sy = dFdy(vP); float hx = dFdx(h), hy = dFdy(h);
      vec3 r1 = cross(sy, N), r2 = cross(N, sx); float det = dot(sx, r1);
      return normalize(abs(det) * N - sign(det) * (hx * r1 + hy * r2));
    }
    void main(){
      #include <logdepthbuf_fragment>
      vec3 N0 = normalize(vN), V = normalize(cameraPosition - vP), L = ${LUZ_TEMA};
      float agua = texture2D(waterMap, vUv).r;
      vec3 N = relevo(N0, texture2D(topoMap, vUv).r * 0.01 * (1.0 - agua));
      float ndl0 = dot(N0, L), ndl = dot(N, L);
      float dia = smoothstep(-0.08, 0.16, ndl0);
      if (tema > 0.5 && tema < 1.5) dia = 0.0;
      float sombra = texture2D(cloudMap, vec2(vUv.x + nuvem - 0.0015, vUv.y)).r;
      vec3 base = texture2D(dayMap, vUv).rgb;
      vec3 cor = base * (0.05 + 1.1 * max(ndl, 0.0)) * (1.0 - 0.28 * sombra);
      // brilho do sol no mar
      vec3 H = normalize(L + V);
      cor += vec3(1.0, 0.9, 0.72) * pow(max(dot(N0, H), 0.0), 140.0) * 0.4 * agua * smoothstep(0.0, 0.2, ndl0);
      cor += vec3(0.12, 0.24, 0.45) * pow(1.0 - max(dot(N0, V), 0.0), 4.0) * agua * max(ndl0, 0.0);
      // pôr do sol na linha entre o dia e a noite
      float crep = smoothstep(-0.14, 0.0, ndl0) * (1.0 - smoothstep(0.0, 0.22, ndl0));
      cor += vec3(0.85, 0.32, 0.08) * crep * 0.10;
      vec3 noite = pow(texture2D(nightMap, vUv).rgb, vec3(1.35)) * 2.3 + base * vec3(0.025, 0.04, 0.07);
      vec3 c = mix(noite, cor, dia);
      // ar azul na borda, mais forte do lado do sol
      float borda = pow(1.0 - max(dot(N0, V), 0.0), 2.6);
      c = mix(c, vec3(0.32, 0.58, 1.0) * (0.08 + 0.9 * smoothstep(-0.25, 0.5, ndl0)), borda * 0.6);
      if (tema > 2.5) { // neon: fundo escuro, cidades e litoral na cor da marca
        float costa = clamp(length(vec2(dFdx(agua), dFdy(agua))) * 6.0, 0.0, 1.0);
        vec3 luzes = pow(texture2D(nightMap, vUv).rgb, vec3(1.2));
        c = mix(vec3(0.006, 0.014, 0.035), vec3(0.025, 0.055, 0.08), 1.0 - agua)
          + corMarca * (luzes.r + luzes.g) * 1.5 + corMarca * costa * 0.8 + vec3(0.1, 0.8, 1.0) * borda * 0.45;
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
}));
scene.add(terra);

// nuvens numa camada própria, um pouco acima do chão (andam devagar)
const nuvens = new THREE.Mesh(new THREE.SphereGeometry(1.006, 160, 160), new THREE.ShaderMaterial({
  uniforms: { cloudMap: { value: cloudTex }, sunDir: { value: sunDir }, nuvem: nuvemDesloc, tema: temaU },
  vertexShader: VERT,
  fragmentShader: `
    #include <logdepthbuf_pars_fragment>
    uniform sampler2D cloudMap; uniform vec3 sunDir; uniform float nuvem; uniform float tema;
    varying vec2 vUv; varying vec3 vN; varying vec3 vP;
    void main(){
      #include <logdepthbuf_fragment>
      vec3 N = normalize(vN), L = ${LUZ_TEMA}, V = normalize(cameraPosition - vP);
      float q = texture2D(cloudMap, vec2(vUv.x + nuvem, vUv.y)).r;
      float ndl = dot(N, L), luz = smoothstep(-0.12, 0.2, ndl);
      float crep = smoothstep(-0.14, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.25, ndl));
      vec3 c = mix(vec3(0.015, 0.02, 0.035), vec3(1.0, 0.98, 0.96) * (0.18 + 0.9 * max(ndl, 0.0)), luz) + vec3(1.0, 0.45, 0.2) * crep * 0.35;
      float a = smoothstep(0.06, 0.85, q) * 0.92 * (0.45 + 0.55 * luz) * (0.35 + 0.65 * max(dot(N, V), 0.0));
      gl_FragColor = vec4(c, a);
    }`,
  transparent: true, depthWrite: false,
}));
nuvens.renderOrder = 1;
scene.add(nuvens);

const atmoMat = new THREE.ShaderMaterial({
  uniforms: { sunDir: { value: sunDir }, tema: temaU, corMarca: corMarcaU },
  vertexShader: `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vN; varying vec3 vP; varying vec3 vNW;
    void main(){ vN = normalize(normalMatrix*normal); vNW = normalize(mat3(modelMatrix)*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vP = mv.xyz; gl_Position = projectionMatrix*mv;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `
    #include <logdepthbuf_pars_fragment>
    uniform vec3 sunDir; uniform float tema; uniform vec3 corMarca; varying vec3 vN; varying vec3 vP; varying vec3 vNW;
    void main(){
      #include <logdepthbuf_fragment>
      float f = dot(normalize(-vP), vN); float i = pow(clamp(-f * 3.2, 0.0, 1.0), 3.0);
      float s = tema > 1.5 ? 1.0 : tema > 0.5 ? 0.3 : 0.25 + 0.75 * smoothstep(-0.5, 0.5, dot(-vNW, sunDir));
      vec3 ar = tema > 2.5 ? corMarca : vec3(0.30, 0.58, 1.0);
      gl_FragColor = vec4(ar * i * 0.9 * s, i * s); }`,
  side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.045, 96, 96), atmoMat));

{ // estrelas
  let a = 11; const rnd = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = 1800, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1, ang = rnd() * Math.PI * 2, r = 70 + rnd() * 10, s = Math.sqrt(1 - u * u);
    pos.set([r * s * Math.cos(ang), r * u, r * s * Math.sin(ang)], i * 3);
    const b = Math.pow(rnd(), 2.2) * 0.8 + 0.1; col.set([b * 0.85, b * 0.9, b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.12, vertexColors: true, depthWrite: false })));
}

// contorno do Brasil
const linhas = [];
function contorno(rings, width, color, opacity) {
  rings.forEach((ring) => {
    const pos = []; ring.forEach(([lo, la]) => { const v = ll(la, lo, 1.0004); pos.push(v.x, v.y, v.z); });
    const g = new LineGeometry(); g.setPositions(pos);
    const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthWrite: false });
    linhas.push(m); const ln = new Line2(g, m); ln.renderOrder = 2; scene.add(ln);
  });
}
contorno(BRAZIL_RINGS, 6, 0x2bff88, 0.35);
contorno(BRAZIL_RINGS, 1.6, 0xbfffe0, 0.9);

// pontos e anéis
const GLOW = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.15, "rgba(255,255,255,0.8)");
  g.addColorStop(0.4, "rgba(255,255,255,0.18)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const COR = { clique: new THREE.Color(0xffc83d), venda: new THREE.Color(0x2bff88), vivo: new THREE.Color(0xff3b4e) };
const ringGeo = new THREE.RingGeometry(0.92, 1.0, 128);
const pontos = [], aneis = [];
function ponto(lat, lon, tipo, nasce) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: COR[tipo], blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  s.position.copy(ll(lat, lon, 1.0007)); s.renderOrder = 3; scene.add(s);
  pontos.push({ s, nasce });
  while (pontos.length > LIMITE_PONTOS) { const p = pontos.shift(); scene.remove(p.s); p.s.material.dispose(); }
}
function anel(lat, lon, cor, px, dur, t0, op) {
  const r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: cor, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const p = ll(lat, lon, 1.0005); r.position.copy(p); r.lookAt(p.clone().multiplyScalar(2)); r.visible = false; r.renderOrder = 3;
  scene.add(r); aneis.push({ r, t0, px, dur, op });
}

// arco de luz: sai do centro do Brasil e "voa" até a cidade do clique
const ORIGEM_ARCO = { lat: -14.2, lon: -51.9 };
const arcos = [];
function arco(lat, lon, t0, dur) {
  const a = ll(ORIGEM_ARCO.lat, ORIGEM_ARCO.lon), b = ll(lat, lon), ang = a.angleTo(b);
  if (ang < 0.01) return;
  const n = 64, pos = [], alto = 0.04 + ang * 0.35;
  for (let i = 0; i <= n; i++) {
    const k = i / n, v = new THREE.Vector3().copy(a).lerp(b, k).normalize();
    v.multiplyScalar(1.001 + Math.sin(Math.PI * k) * alto); pos.push(v.x, v.y, v.z);
  }
  const g = new LineGeometry(); g.setPositions(pos);
  const m = new LineMaterial({ color: 0xffc83d, linewidth: 3, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
  m.resolution.set(W, H); linhas.push(m);
  const l = new Line2(g, m); l.renderOrder = 3; g.instanceCount = 0; scene.add(l);
  arcos.push({ l, g, m, t0, dur, n });
}

// mapa de calor: cidades com mais cliques (30 dias) brilham mais
const calor = new THREE.Group(); calor.visible = false; calor.renderOrder = 2; scene.add(calor);
let cidadesCalor = [];
function montarCalor(cidades) {
  cidadesCalor = cidades || [];
  for (const c of [...calor.children]) { calor.remove(c); c.material.dispose(); }
  const max = Math.max(1, ...cidadesCalor.map((c) => c.n));
  for (const c of cidadesCalor) {
    const k = Math.sqrt(c.n / max);
    const cor = new THREE.Color(0xffc83d).lerp(new THREE.Color(0xff3b4e), k);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: cor, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.35 + 0.55 * k }));
    s.position.copy(ll(c.lat, c.lon, 1.002)); s.userData = { k }; s.renderOrder = 2; calor.add(s);
  }
}
async function buscarCalor() {
  try {
    const r = await fetch("/api/historico?dias=30", { cache: "no-store" });
    if (r.ok) montarCalor((await r.json()).cidades);
  } catch (e) {}
}
buscarCalor(); setInterval(() => { if (!document.hidden) buscarCalor(); }, 120000);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.45, 0.72);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let W = 1, H = 1;
let gravando = null;
function ajustar() {
  W = innerWidth; H = innerHeight;
  let pr = Math.min(devicePixelRatio || 1, 2);
  if (gravando) { W = 540; H = 960; pr = 2; } // vídeo vertical 1080×1920
  renderer.setPixelRatio(pr); renderer.setSize(W, H, false);
  composer.setPixelRatio(pr); composer.setSize(W, H);
  camera.aspect = W / H; camera.updateProjectionMatrix();
  linhas.forEach((m) => m.resolution.set(W, H));
}
addEventListener("resize", ajustar); ajustar();

// ---------- Câmera ----------
const CASA = { lat: -15, lon: -53, d: W < 760 ? 3.6 : 2.7 };
let cam = { ...CASA }, voo = null, parado = true, mexeuEm = -1e9;
function voarPara(alvo, dur) {
  let dl = alvo.lon - cam.lon; dl = ((dl + 540) % 360) - 180; // menor caminho
  voo = { de: { ...cam }, para: { lat: alvo.lat, lon: cam.lon + dl, d: alvo.d }, t0: performance.now() / 1000, dur: REDUZIR ? 0.01 : dur };
  parado = false;
}

// ---------- Interface ----------
// ---------- Som ----------
// Sons gerados aqui mesmo (sem arquivo externo) e tocados por <audio>, que toca mais alto e
// funciona no iPhone mesmo com a chave do silencioso. A escolha fica salva neste aparelho.
function wav(notas, dur) {
  const sr = 44100, n = Math.floor(sr * dur), dados = new Float32Array(n);
  for (const [f, t0, amp] of notas) {
    const i0 = Math.floor(t0 * sr);
    for (let i = i0; i < n; i++) {
      const t = (i - i0) / sr, env = Math.min(1, t / 0.004) * Math.exp(-t * 5.5);
      dados[i] += amp * env * (Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 9) + 0.25 * Math.sin(2 * Math.PI * f * 5.4 * t) * Math.exp(-t * 16));
    }
  }
  let pico = 0; for (const v of dados) pico = Math.max(pico, Math.abs(v));
  const buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
  const txt = (o, s) => [...s].forEach((c, k) => d.setUint8(o + k, c.charCodeAt(0)));
  txt(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); txt(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true);
  d.setUint16(22, 1, true); d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  txt(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.round((dados[i] / pico) * 0.92 * 32767), true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
// pacote com 5 sons: cada aparelho escolhe um para o clique e outro para a venda (fica salvo nele)
const PACOTE = {
  brilho: ["Brilho", [[1318.5, 0, 1], [1975.5, 0.12, 0.9]], 1.1],
  conquista: ["Conquista", [[1046.5, 0, 0.8], [1318.5, 0.1, 0.85], [1568, 0.2, 0.9], [2093, 0.32, 1]], 1.5],
  sino: ["Sino", [[880, 0, 1], [1318.5, 0.02, 0.45], [1760, 0.04, 0.3]], 2.2],
  moedas: ["Moedas", [[2637, 0, 1], [3136, 0.07, 0.8], [2637, 0.14, 0.7], [3520, 0.21, 0.95]], 1.0],
  caixa: ["Caixa registradora", [[1568, 0, 0.55], [2093, 0.05, 0.65], [4186, 0.19, 1], [3136, 0.27, 0.8], [4186, 0.35, 0.6]], 1.4],
};
const audioDe = (k, tipo) => { if (!PACOTE[k] && tipo) return new Audio("/painel/sala/sons/" + tipo + ".mp3"); const [, notas, dur] = PACOTE[k] || PACOTE.brilho; return new Audio(wav(notas, dur)); };
const SONS = {
  clique: audioDe(localStorage.getItem("som-clique") || "brilho"),
  venda: audioDe(localStorage.getItem("som-venda") || "conquista"),
};
let somLigado = localStorage.getItem("globo-som") === "1", liberado = false;
function botaoSom(texto, ligado) {
  $("b-som").textContent = texto; $("b-som").classList.toggle("on", ligado);
  $("aviso-som").hidden = !(somLigado && !ligado); // som escolhido, mas o navegador ainda não liberou
}
async function liberar(tocarTeste) {
  try {
    if (tocarTeste) { SONS.clique.currentTime = 0; await SONS.clique.play(); }
    else for (const a of Object.values(SONS)) { a.muted = true; await a.play(); a.pause(); a.currentTime = 0; a.muted = false; }
    liberado = true; botaoSom("🔊 Som ligado", true);
    if (somPendente) { const t = somPendente; somPendente = null; tocar(t); }
  } catch (e) { liberado = false; botaoSom("Toque para ativar o som", false); }
}
$("b-som").addEventListener("click", (ev) => {
  ev.stopPropagation();
  if (somLigado && liberado) { somLigado = false; localStorage.setItem("globo-som", "0"); botaoSom("Ativar som", false); return; }
  somLigado = true; localStorage.setItem("globo-som", "1"); liberar(true);
});
// O navegador só deixa tocar depois de um toque na página. Qualquer toque libera.
document.addEventListener("pointerdown", () => { if (somLigado && !liberado) liberar(false); });
if (somLigado) botaoSom("Toque para ativar o som", false);

// Celular: ao voltar para o painel, confere se o som continua liberado
// e mantém a tela acesa enquanto o painel está aberto.
let travaTela = null;
async function manterTelaAcesa() {
  try { if ("wakeLock" in navigator && !travaTela) { travaTela = await navigator.wakeLock.request("screen"); travaTela.addEventListener("release", () => (travaTela = null)); } } catch (e) {}
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  manterTelaAcesa();
  buscar();
  if (somLigado && liberado) {
    const a = SONS.clique; a.muted = true;
    a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; })
      .catch(() => { a.muted = false; liberado = false; botaoSom("Toque para ativar o som", false); });
  }
});
document.addEventListener("pointerdown", manterTelaAcesa, { once: true });
let somPendente = null;
function tocar(tipo) {
  if (EMBED) return;
  if (!somLigado) return;
  if (!liberado) { somPendente = tipo; return; } // toca assim que a pessoa tocar na tela
  const a = SONS[tipo === "venda" ? "venda" : "clique"];
  a.currentTime = 0; a.play().catch(() => botaoSom("Toque para ativar o som", false));
}

let esconder = null;
function mostrarCartao(e) {
  const venda = e.tipo === "venda";
  if (gravando) gravando.atual = { ...e, desde: performance.now() / 1000 };
  $("cartao").classList.toggle("venda", venda);
  $("c-tipo").textContent = (venda ? "VENDA CONFIRMADA ✓" : "CLIQUE EM COMPRAR") + (e.teste ? " · TESTE" : "") + (e.replay ? " · REPLAY" : "");
  $("c-hora").textContent = hora(e.ts);
  $("c-prod").textContent = [e.produto, textoComissao(e)].filter(Boolean).join(" · ");
  const cidade = e.cidade ? `${e.cidade}${e.uf ? ", " + e.uf : ""}` : "Local não identificado";
  const veio = e.origem && !["direto", "site", "outro"].includes(e.origem) ? ` · veio do ${nomeOrigem(e.origem)}` : "";
  $("c-local").textContent = `${cidade}${venda ? "" : " (aprox.)"}${e.pais ? " · " + nomePais(e.pais) : ""}${veio}`;
  $("cartao").classList.add("ver");
  clearTimeout(esconder);
  esconder = setTimeout(() => $("cartao").classList.remove("ver"), 6500);

  $("local").hidden = !e.cidade;
  $("l-pais").textContent = nomePais(e.pais);
  $("l-estado").textContent = nomeEstado(e);
  $("l-cidade").textContent = e.cidade || "";
  $("l-tag").textContent = venda ? "exata ✓" : "aprox.";
  $("l-tag").style.borderColor = $("l-tag").style.color = venda ? "var(--g)" : "var(--gold)";
}

function adicionarNaLista(e) {
  $("vazio").hidden = true;
  const li = document.createElement("li");
  if (e.tipo === "venda") li.className = "venda";
  const i = document.createElement("i"), s = document.createElement("span"), em = document.createElement("em");
  s.textContent = `${e.produto || "Produto"} · ${e.cidade || "?"}${e.uf ? ", " + e.uf : ""}${e.teste ? " (teste)" : ""}`;
  em.textContent = hora(e.ts);
  li.append(i, s, em);
  $("lista").prepend(li);
  while ($("lista").children.length > 12) $("lista").lastChild.remove();
}

// ---------- Notificações no celular (push) ----------
// Chegam mesmo com o painel fechado ou a tela bloqueada. No iPhone, só com o painel na tela de início.
let chaveVapid = "", registro = null;
const temPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const ehIphone = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalado = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const bPush = $("b-push");
function rotuloPush(texto, ligado) { bPush.textContent = texto; bPush.classList.toggle("on", ligado); bPush.hidden = false; }
const paraBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const postar = (url, dados) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dados || {}) });

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then(async (r) => {
    registro = r;
    if (temPush && (await r.pushManager.getSubscription())) rotuloPush("📲 Avisos ligados", true);
    else rotuloPush("📲 Avisos no celular", false);
  }).catch(() => rotuloPush("📲 Avisos no celular", false));
} else rotuloPush("📲 Avisos no celular", false);

bPush.addEventListener("click", async (ev) => {
  ev.stopPropagation();
  if (!temPush) {
    if (ehIphone && !instalado) { $("ajuda").hidden = false; return; }
    rotuloPush("Este navegador não recebe avisos", false); return;
  }
  try {
    registro = registro || (await navigator.serviceWorker.ready);
    const atual = await registro.pushManager.getSubscription();
    if (atual) { // desligar
      await postar("/api/push/sair", { endpoint: atual.endpoint });
      await atual.unsubscribe();
      rotuloPush("📲 Avisos no celular", false); return;
    }
    const permissao = await Notification.requestPermission();
    if (permissao !== "granted") { rotuloPush("Avisos bloqueados: libere nas configurações", false); return; }
    if (!chaveVapid) await buscar();
    const insc = await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: paraBytes(chaveVapid) });
    const r = await postar("/api/push/inscrever", insc.toJSON());
    if (!r.ok) throw new Error("inscrição " + r.status);
    rotuloPush("📲 Avisos ligados", true);
    postar("/api/push/teste"); // chega uma notificação de teste
  } catch (e) { rotuloPush("Não deu certo: tente de novo", false); console.log(e); }
});
$("ajuda-ok").addEventListener("click", () => ($("ajuda").hidden = true));

// ---------- Fila de eventos ----------
const fila = [];
let ocupado = false;
function proximo() {
  if (ocupado || !fila.length) return;
  ocupado = true;
  const e = fila.shift();
  const rapido = fila.length > 2;
  const temLugar = e.lat != null && e.lon != null;
  const voo1 = rapido ? 1.2 : 2.2;
  const vooX = e.replay ? e.voo : voo1;
  if (temLugar) voarPara({ lat: e.lat, lon: e.lon, d: 1.9 }, vooX);
  const chegada = performance.now() / 1000 + (temLugar && !REDUZIR ? vooX : 0);
  if (temLugar && !REDUZIR) arco(e.lat, e.lon, performance.now() / 1000, Math.max(0.5, vooX * 0.9));
  setTimeout(() => {
    if (temLugar) {
      ponto(e.lat, e.lon, e.tipo === "venda" ? "venda" : "clique", chegada);
      const cor = e.tipo === "venda" ? COR.venda : COR.clique;
      [0, 0.3].forEach((d) => anel(e.lat, e.lon, cor, 80, 0.9, chegada + d, 0.85));
      [0, 0.3, 0.6].forEach((d) => anel(e.lat, e.lon, COR.vivo, 300, 1.1, chegada + 0.15 + d, 0.7));
    }
    mostrarCartao(e); if (!e.replay) adicionarNaLista(e); tocar(e.tipo);
    if (e.replay) mostrarFaixa(`Replay de hoje · ${e.ordem} de ${e.total}`);
    const segura = e.replay ? e.segura : rapido ? 2000 : 5000;
    setTimeout(() => {
      ocupado = false;
      if (e.replay && e.ordem === e.total) { mostrarFaixa("Fim do replay", 2500); replayAtivo = false; if (fimDoReplay) { const f = fimDoReplay; fimDoReplay = null; f(); } document.body.classList.remove("replay"); $("b-replay").setAttribute("aria-pressed", "false"); }
      if (!fila.length && (performance.now() / 1000 - mexeuEm > 10 || e.replay)) { voarPara(CASA, 3); setTimeout(() => (parado = true), 3000); }
      proximo();
    }, segura);
  }, (temLugar && !REDUZIR ? vooX : 0) * 1000);
}

// ---------- Busca no servidor ----------
let ultimoId = 0, primeira = true;
async function buscar() {
  try {
    const r = await fetch("/api/eventos" + (ultimoId ? `?desde=${ultimoId}` : ""), { cache: "no-store" });
    if (r.status === 401) { location.href = "/entrar"; return; }
    const dados = await r.json();
    $("n-cliques").innerHTML = `${dados.hoje.cliques}`;
    if (dados.loja) $("nome").textContent = dados.loja;
    if (dados.aparencia) aplicarAparencia(dados.aparencia);
    if (dados.vapid) chaveVapid = dados.vapid;
    if (typeof dados.comissao === "number") pctComissao = dados.comissao;
    if (dados.categorias) pctCategorias = dados.categorias;
    for (const e of dados.eventos) {
      ultimoId = Math.max(ultimoId, e.id);
      if (primeira) { // os últimos cliques aparecem parados, sem animação
        if (e.lat != null) ponto(e.lat, e.lon, e.tipo === "venda" ? "venda" : "clique", -999);
        adicionarNaLista(e);
      } else fila.push(e);
    }
    primeira = false;
    proximo();
  } catch (err) { /* sem conexão: tenta de novo na próxima rodada */ }
}
buscar();
setInterval(buscar, INTERVALO); // continua buscando com o painel em outra aba, para o som avisar

// simulação local: só desenha, não grava nada
const TESTE = [["Curitiba", "PR", -25.43, -49.27], ["São Paulo", "SP", -23.55, -46.63], ["Recife", "PE", -8.05, -34.9],
  ["Porto Alegre", "RS", -30.03, -51.23], ["Belo Horizonte", "MG", -19.92, -43.94], ["Manaus", "AM", -3.12, -60.02],
  ["Goiânia", "GO", -16.68, -49.25], ["Salvador", "BA", -12.97, -38.5], ["Florianópolis", "SC", -27.6, -48.55]];
$("b-demo").addEventListener("click", () => {
  const [cidade, uf, lat, lon] = TESTE[Math.floor(Math.random() * TESTE.length)];
  fila.push({ teste: true, tipo: "clique", ts: Date.now(), produto: "Produto de teste", valor: [89.9, 59.9, 129.9][Math.floor(Math.random() * 3)],
    cidade, uf, pais: "BR", lat: lat + (Math.random() - 0.5) * 0.2, lon: lon + (Math.random() - 0.5) * 0.2 });
  proximo();
});

// ---------- Desenho ----------
$("aviso").remove();
const pxWorld = (d) => (2 * (d - 1) * Math.tan(15 * D2R)) / H;

// ---------- Mexer no globo: arrastar gira, pinça / rodinha / + e − aproximam ----------
const D_MIN = 1.12, D_MAX = 6;
const toques = new Map();
let pinca = null, giro = { lat: 0, lon: 0 };
canvas.style.touchAction = "none";
function interagiu() { mexeuEm = performance.now() / 1000; voo = null; parado = false; }
const grausPorPx = () => pxWorld(cam.d) / D2R;
const distPinca = () => { const [a, b] = [...toques.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
function zoom(fator, animar) {
  const d = clamp(1 + (cam.d - 1) * fator, D_MIN, D_MAX);
  interagiu();
  if (animar && !REDUZIR) voarPara({ lat: cam.lat, lon: cam.lon, d }, 0.45); else cam.d = d;
}
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  toques.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
  giro = { lat: 0, lon: 0 }; interagiu();
  if (toques.size === 2) pinca = { dist: distPinca(), d: cam.d };
});
canvas.addEventListener("pointermove", (e) => {
  const p = toques.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y, dtm = Math.max(8, e.timeStamp - p.t) / 1000;
  p.x = e.clientX; p.y = e.clientY; p.t = e.timeStamp;
  interagiu();
  if (toques.size === 1) {
    const k = grausPorPx();
    cam.lon -= dx * k; cam.lat = clamp(cam.lat + dy * k, -80, 80);
    // velocidade do dedo (graus por segundo), com limite, para o globo seguir girando ao soltar
    const lim = 240, vl = clamp((-dx * k) / dtm, -lim, lim), va = clamp((dy * k) / dtm, -lim, lim);
    giro = { lon: giro.lon * 0.3 + vl * 0.7, lat: giro.lat * 0.3 + va * 0.7, t: e.timeStamp };
  } else if (toques.size === 2 && pinca) {
    cam.d = clamp(1 + (pinca.d - 1) * (pinca.dist / distPinca()), D_MIN, D_MAX);
  }
});
const soltar = (e) => {
  toques.delete(e.pointerId); if (toques.size < 2) pinca = null;
  if (toques.size === 1 || !giro.t || e.timeStamp - giro.t > 90) giro = { lat: 0, lon: 0 }; // parou antes de soltar: sem embalo
};
canvas.addEventListener("pointerup", soltar);
canvas.addEventListener("pointercancel", soltar);
canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0018), false); }, { passive: false });
canvas.addEventListener("dblclick", () => zoom(0.5, true));
$("z-mais").addEventListener("click", () => zoom(0.6, true));
$("z-menos").addEventListener("click", () => zoom(1.6, true));
$("z-casa").addEventListener("click", () => { interagiu(); voarPara(CASA, 1.6); setTimeout(() => (parado = true), 1600); mexeuEm = -1e9; });
addEventListener("keydown", (e) => {
  if (!$("hist").hidden || /INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) return;
  const k = grausPorPx() * 40;
  const mapa = { ArrowLeft: [0, k], ArrowRight: [0, -k], ArrowUp: [-k, 0], ArrowDown: [k, 0] };
  if (mapa[e.key]) { e.preventDefault(); interagiu(); cam.lat = clamp(cam.lat + mapa[e.key][0], -80, 80); cam.lon += mapa[e.key][1]; }
  else if (e.key === "+" || e.key === "=") zoom(0.75, true);
  else if (e.key === "-") zoom(1.33, true);
});
setTimeout(() => $("dica").classList.add("some"), 6000);
let ultimo = performance.now() / 1000;
function quadro() {
  if (EMBED) return; // dentro da Sala o globo deste painel não é desenhado
  const t = performance.now() / 1000, dt = Math.min(0.05, t - ultimo); ultimo = t;
  nuvemDesloc.value = t * 0.00004;
  if (!voo && !toques.size && (Math.abs(giro.lon) + Math.abs(giro.lat)) > 0.5) { // continua girando um pouco ao soltar
    cam.lon += giro.lon * dt; cam.lat = clamp(cam.lat + giro.lat * dt, -80, 80);
    const f = Math.pow(0.04, dt); giro.lon *= f; giro.lat *= f;
  }
  if (!voo && !parado && !ocupado && !fila.length && !toques.size && t - mexeuEm > 40) { voarPara(CASA, 3); setTimeout(() => (parado = true), 3000); }
  if (voo) {
    const k = eIO(p01(t, voo.t0, voo.t0 + voo.dur));
    const arco = Math.sin(Math.PI * k) * Math.min(0.8, Math.abs(voo.para.lon - voo.de.lon) / 60);
    cam = { lat: voo.de.lat + (voo.para.lat - voo.de.lat) * k, lon: voo.de.lon + (voo.para.lon - voo.de.lon) * k, d: voo.de.d + (voo.para.d - voo.de.d) * k + arco };
    if (k >= 1) voo = null;
  } else if (parado && !REDUZIR) {
    cam.lon += Math.cos(t * 0.05) * 0.4 * dt; // respira devagar enquanto espera
  }
  camera.position.copy(ll(cam.lat, cam.lon, cam.d));
  camera.lookAt(0, 0, 0);
  const pw = pxWorld(cam.d);
  for (const p of pontos) {
    const a = p01(t, p.nasce, p.nasce + 0.25), pop = 1 + 1.6 * (1 - eOut(a)) * (a > 0 && a < 1 ? 1 : 0);
    const sz = 20 * pw * pop; p.s.scale.set(sz, sz, 1); p.s.material.opacity = a;
  }
  for (let i = aneis.length - 1; i >= 0; i--) {
    const { r, t0, px, dur, op } = aneis[i], k = (t - t0) / dur;
    if (k > 1) { scene.remove(r); r.material.dispose(); aneis.splice(i, 1); continue; }
    r.visible = k >= 0;
    if (k >= 0) { const s = Math.max(1e-6, px * Math.min(1, W / 900) * pw * eOut(k)); r.scale.set(s, s, s); r.material.opacity = Math.pow(1 - k, 1.6) * op; }
  }
  for (let i = arcos.length - 1; i >= 0; i--) {
    const a = arcos[i], k = (t - a.t0) / a.dur;
    if (k > 2.2) { scene.remove(a.l); a.g.dispose(); a.m.dispose(); linhas.splice(linhas.indexOf(a.m), 1); arcos.splice(i, 1); continue; }
    a.g.instanceCount = Math.round(a.n * eOut(clamp(k, 0, 1)));
    a.m.opacity = k < 1 ? 0.95 : 0.95 * (1 - (k - 1) / 1.2);
  }
  if (calor.visible) for (const s of calor.children) { const sz = (14 + 46 * s.userData.k) * pw * (0.9 + 0.1 * Math.sin(t * 2 + s.userData.k * 9)); s.scale.set(sz, sz, 1); }
  atualizarRotulos();
  composer.render();
  if (gravando) desenharVideo(t);
  requestAnimationFrame(quadro);
}
// nomes das cidades quando aproxima (as que tiveram cliques nos últimos 30 dias)
const caixaRot = $("rotulos"), rotulos = new Map(), vTmp = new THREE.Vector3();
function atualizarRotulos() {
  const mostrar = cam.d < 2.3 && !document.body.classList.contains("tv");
  const camDir = camera.position.clone().normalize();
  const usados = new Set();
  if (mostrar) for (const c of cidadesCalor.slice(0, 40)) {
    const chave = c.cidade + "|" + c.uf, p = ll(c.lat, c.lon, 1.003);
    if (p.clone().normalize().dot(camDir) < 0.25) continue; // lado de trás do globo
    vTmp.copy(p).project(camera);
    if (Math.abs(vTmp.x) > 1 || Math.abs(vTmp.y) > 1) continue;
    let span = rotulos.get(chave);
    if (!span) { span = document.createElement("span"); span.textContent = c.cidade; const b = document.createElement("b"); b.textContent = c.n; span.append(b); caixaRot.append(span); rotulos.set(chave, span); }
    span.style.transform = `translate(${((vTmp.x + 1) / 2) * W}px, ${((1 - vTmp.y) / 2) * H}px) translate(-50%, -160%)`;
    usados.add(chave);
  }
  for (const [k, span] of rotulos) if (!usados.has(k)) { span.remove(); rotulos.delete(k); }
}

quadro();

// ---------- Mapa de calor, replay do dia e modo TV ----------
$("b-calor").addEventListener("click", () => {
  calor.visible = !calor.visible;
  $("b-calor").setAttribute("aria-pressed", String(calor.visible));
  mostrarFaixa(calor.visible ? (cidadesCalor.length ? "Mapa de calor: cliques dos últimos 30 dias" : "Ainda sem cliques para o mapa de calor") : "Mapa de calor desligado", 2500);
});

let esconderFaixa = null;
function mostrarFaixa(texto, ms) {
  $("faixa").textContent = texto; $("faixa").hidden = false;
  clearTimeout(esconderFaixa);
  if (ms) esconderFaixa = setTimeout(() => ($("faixa").hidden = true), ms);
}

let replayAtivo = false;
$("b-replay").addEventListener("click", () => iniciarReplay());
async function iniciarReplay(aoTerminar) {
  if (replayAtivo) { // parar
    for (let i = fila.length - 1; i >= 0; i--) if (fila[i].replay) fila.splice(i, 1);
    replayAtivo = false; $("b-replay").setAttribute("aria-pressed", "false"); document.body.classList.remove("replay"); mostrarFaixa("Replay parado", 2000); return;
  }
  const r = await fetch("/api/historico?dias=1", { cache: "no-store" }).catch(() => null);
  if (!r || !r.ok) return mostrarFaixa("Não deu para carregar o replay", 2500);
  const eventos = (await r.json()).eventos.filter((e) => e.lat != null).reverse().slice(-60);
  if (!eventos.length) return mostrarFaixa("Ainda não há cliques hoje", 2500);
  replayAtivo = true; $("b-replay").setAttribute("aria-pressed", "true"); document.body.classList.add("replay");
  const por = clamp(30 / eventos.length, 1.1, 3.5); // o dia inteiro em uns 30 segundos
  eventos.forEach((e, i) => fila.push({ ...e, tipo: "clique", replay: true, ordem: i + 1, total: eventos.length, voo: por * 0.45, segura: por * 550 }));
  mostrarFaixa(`Replay de hoje · ${eventos.length} cliques`);
  fimDoReplay = aoTerminar || null;
  proximo();
  return eventos;
}
let fimDoReplay = null;

let esconderSairTv = null;
function mostrarSairTv() {
  $("sair-tv").hidden = false; $("sair-tv").classList.remove("some");
  clearTimeout(esconderSairTv); esconderSairTv = setTimeout(() => $("sair-tv").classList.add("some"), 2500);
}
function modoTv(ligar) {
  document.body.classList.toggle("tv", ligar);
  if (ligar) {
    mostrarSairTv();
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    $("sair-tv").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
}
$("b-tv").addEventListener("click", () => modoTv(true));
$("sair-tv").addEventListener("click", () => modoTv(false));
document.addEventListener("pointerdown", () => { if (document.body.classList.contains("tv")) mostrarSairTv(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("tv")) modoTv(false); });
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.body.classList.contains("tv")) modoTv(false); });

// ---------- Histórico (origem, horários, rankings, meta, ajustes e planilha) ----------
let diasHist = 1, ultimoHist = null, siteHist = "";
const dataHora = (ts) => {
  const d = new Date(ts), hoje = new Date();
  const dia = d.toDateString() === hoje.toDateString() ? "Hoje" : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return `${dia} · ${hora(ts)}`;
};
const el = (tag, cls, txt) => { const x = document.createElement(tag); if (cls) x.className = cls; if (txt != null) x.textContent = txt; return x; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

function barrasVerticais(alvo, valores, rotulo) {
  const max = Math.max(1, ...valores), caixa = $(alvo); caixa.textContent = "";
  valores.forEach((v, i) => {
    const b = el("div", v ? "" : "vazio"), barra = el("i");
    barra.style.height = `${(v / max) * 100}%`;
    b.dataset.tip = `${rotulo(i)}: ${plural(v, "clique", "cliques")}`; b.tabIndex = 0; b.setAttribute("aria-label", b.dataset.tip);
    b.append(barra); caixa.append(b);
  });
}
function ranking(alvo, itens, nome, sub) {
  const ol = $(alvo); ol.textContent = "";
  for (const x of itens) {
    const li = el("li");
    li.append(el("span", "n", nome(x)), el("span", "c", x.comissao != null ? dinheiro(x.comissao) : ""), el("span", "s", sub ? sub(x) : ""), el("span", "v", plural(x.n, "clique", "cliques")));
    ol.append(li);
  }
}

async function carregarHistorico() {
  const r = await fetch(`/api/historico?dias=${diasHist}${siteHist ? "&site=" + encodeURIComponent(siteHist) : ""}`, { cache: "no-store" });
  if (r.status === 401) { location.href = "/entrar"; return; }
  const d = await r.json(); ultimoHist = d;
  const cfg = d.config;
  pctComissao = cfg.comissao || 0; pctCategorias = cfg.categorias || {};
  $("h-planilha").href = `/api/exportar?dias=${diasHist}`;

  document.body.classList.toggle("equipe", d.papel === "equipe");
  if (d.papel !== "equipe") carregarVendasAuto().catch(() => {});
  $("ap-nome").value = cfg.nomeLoja || "";
  if ($("ap-cidade")) { if ($("ap-cidade").options.length < 2) CIDADES_DONO.forEach((c, i) => $("ap-cidade").add(new Option(c[0], String(i)))); const i = CIDADES_DONO.findIndex((c) => cfg.cidadeDono && c[0] === cfg.cidadeDono.nome); $("ap-cidade").value = i >= 0 ? String(i) : ""; }
  $("h-papel").hidden = d.papel !== "equipe";

  // vários sites: filtro
  const chipsSite = $("h-sites");
  chipsSite.hidden = (d.sites || []).length < 2;
  if (!chipsSite.hidden && chipsSite.children.length !== d.sites.length + 1) {
    chipsSite.textContent = "";
    for (const st of ["", ...d.sites]) {
      const b = el("button", "chip" + (st === siteHist ? " on" : ""), st || "Todos os sites"); b.type = "button";
      b.addEventListener("click", () => { siteHist = st; chipsSite.querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === b)); carregarHistorico().catch(() => {}); });
      chipsSite.append(b);
    }
  }

  // comparação com o período anterior
  const nomePer = diasHist === 1 ? "ontem" : diasHist === 7 ? "7 dias antes" : "30 dias antes";
  const variacao = (agora, antes, id, fmt) => {
    const c = $(id); c.className = "cmp";
    if (antes == null || agora == null) { c.textContent = ""; return; }
    if (!antes) { c.textContent = agora ? `novo · ${nomePer}: 0` : ""; return; }
    const pct = Math.round(((agora - antes) / antes) * 100);
    c.textContent = `${pct > 0 ? "▲ +" : pct < 0 ? "▼ " : ""}${pct}% · ${nomePer}: ${fmt(antes)}`;
    c.classList.add(pct > 0 ? "sobe" : pct < 0 ? "desce" : "x");
  };
  variacao(d.total.cliques, d.anterior.cliques, "h-cmp-cliques", (v) => v);
  variacao(d.total.comissao, d.anterior.comissao, "h-cmp-comissao", dinheiro);

  // meta do dia
  $("h-meta").hidden = !cfg.meta;
  if (cfg.meta) {
    const k = Math.min(1, d.hoje / cfg.meta);
    $("h-meta-n").textContent = d.hoje >= cfg.meta ? `${d.hoje} de ${cfg.meta} · batida ✓` : `${d.hoje} de ${cfg.meta}`;
    $("h-meta-i").style.width = `${k * 100}%`;
    $("h-meta-barra").setAttribute("aria-valuenow", Math.round(k * 100));
  }

  // resumo
  $("h-cliques").textContent = d.total.cliques;
  $("h-comissao").textContent = d.total.comissao != null ? dinheiro(d.total.comissao) : "Defina a %";
  $("h-comissao").classList.toggle("peq", d.total.comissao == null);
  $("h-top-prod").textContent = d.produtos[0] ? `${d.produtos[0].produto} (${d.produtos[0].n})` : "—";
  $("h-top-cid").textContent = d.cidades[0] ? `${d.cidades[0].cidade}${d.cidades[0].uf ? ", " + d.cidades[0].uf : ""} (${d.cidades[0].n})` : "—";

  // de onde vieram
  const ul = $("h-origens"); ul.textContent = "";
  const maxO = Math.max(1, ...d.origens.map((o) => o.n));
  for (const o of d.origens) {
    const li = el("li"), trilho = el("span", "trilho"), barra = el("i");
    barra.style.width = `${(o.n / maxO) * 100}%`; trilho.append(barra);
    const pctTxt = d.total.cliques ? ` · ${Math.round((o.n / d.total.cliques) * 100)}%` : "";
    const a = d.anterior.origens[o.origem] || 0, dif = o.n - a;
    li.append(el("span", "nome", nomeOrigem(o.origem)), trilho, el("span", "num", `${o.n}${pctTxt}${dif ? ` (${dif > 0 ? "+" : ""}${dif})` : ""}`));
    ul.append(li);
  }
  $("h-camp-bloco").hidden = !d.campanhas.length;
  ranking("h-campanhas", d.campanhas, (x) => x.campanha, (x) => nomeOrigem(x.origem));

  // horários
  barrasVerticais("h-horas", d.porHora, (i) => `${i}h às ${i + 1}h`);
  barrasVerticais("h-semana", d.porDia, (i) => DIAS_SEMANA[i]);
  const hMax = d.porHora.indexOf(Math.max(...d.porHora)), sMax = d.porDia.indexOf(Math.max(...d.porDia));
  $("h-melhor").textContent = d.total.cliques
    ? `Mais cliques entre ${hMax}h e ${hMax + 1}h${diasHist > 1 ? ` · melhor dia: ${DIAS_SEMANA[sMax]}` : ""}. Poste um pouco antes desse horário.`
    : "Ainda sem cliques neste período.";

  // rankings
  ranking("h-produtos", d.produtos, (x) => x.produto);
  ranking("h-estados", d.estados, (x) => (x.pais === "BR" ? (UF[x.uf] || x.estado || x.uf) : `${x.estado || x.uf} · ${nomePais(x.pais)}`));

  // vistos × clicados
  const ol = $("h-vistos"); ol.textContent = "";
  for (const v of d.visitas.produtos.slice(0, 12)) {
    const li = el("li");
    li.append(el("span", "n", v.produto), el("span", "c", `${v.taxa}%`), el("span", "s", `${plural(v.vistas, "visita", "visitas")} → ${plural(v.cliques, "clique", "cliques")}`),
      el("span", "v", v.vistas >= 10 && v.taxa < 10 ? "taxa baixa" : ""));
    ol.append(li);
  }

  // comissão real
  const vd = d.vendas;
  $("v-n").textContent = vd.importadas ? vd.n : "—";
  $("v-c").textContent = vd.importadas ? dinheiro(vd.comissao) : "Importe o relatório";
  $("v-c").classList.toggle("peq", !vd.importadas);
  // vendas que não vieram de cliques deste site (ex.: relatório com vendas de outros canais) deixam a taxa sem sentido: só mostra até 100%
  $("v-taxa").textContent = vd.importadas && d.total.cliques && vd.n <= d.total.cliques ? `${((vd.n / d.total.cliques) * 100).toFixed(1).replace(".", ",")}%` : "—";
  $("v-ultima").textContent = vd.ultima ? new Date(vd.ultima).toLocaleDateString("pt-BR") : "nenhuma ainda";
  ranking("v-produtos", vd.produtos.map((x) => ({ produto: x.produto, n: x.n, comissao: x.c })), (x) => x.produto);
  $("v-produtos").querySelectorAll(".v").forEach((x) => (x.textContent = x.textContent.replace("clique", "venda")));

  // links
  const lr = d.links.resumo, totalL = Object.values(lr).reduce((a, b) => a + b, 0);
  $("l-resumo").textContent = totalL
    ? `${totalL} links vigiados · ${lr.ok || 0} funcionando · ${lr.quebrado || 0} quebrados · ${lr.nao_conferido || 0} ainda não conferidos`
    : "Os links aparecem aqui conforme as pessoas visitam e clicam nos produtos.";
  ranking("l-quebrados", d.links.quebrados.map((x) => ({ produto: x.produto, n: 0, comissao: null })), (x) => "⚠️ " + x.produto, () => "link quebrado: troque no seu site");
  $("l-quebrados").querySelectorAll(".v").forEach((x) => (x.textContent = ""));

  // lista
  const lista = $("h-lista"); lista.textContent = "";
  for (const e of d.eventos) {
    const li = el("li");
    li.append(el("span", "p", e.produto || "Produto"), el("span", "c", e.comissao != null ? dinheiro(e.comissao) : ""),
      el("span", "l", [e.cidade ? e.cidade + " (aprox.)" : "Cidade não identificada", nomeEstado(e), nomePais(e.pais)].filter(Boolean).join(" · ")),
      el("span", "t", dataHora(e.ts)));
    if (e.origem) li.append(el("span", "o", `Veio de: ${nomeOrigem(e.origem)}${e.campanha ? " · " + e.campanha : ""}`));
    lista.append(li);
  }
  $("h-vazio").hidden = d.eventos.length > 0;

  // ajustes (não mexe se a pessoa estiver digitando)
  if (!$("h-form").contains(document.activeElement)) preencherAjustes(cfg, d.categoriasVistas);
}

function preencherAjustes(cfg, vistas) {
  $("h-pct").value = cfg.comissao ? String(cfg.comissao).replace(".", ",") : "";
  $("h-form").classList.toggle("falta", !cfg.comissao);
  const cats = [...new Set([...(vistas || []), ...Object.keys(cfg.categorias || {})])].sort();
  $("h-cats-bloco").hidden = !cats.length;
  const caixa = $("h-cats"); caixa.textContent = "";
  for (const c of cats) {
    const linha = el("label", "h-cat"), inp = el("input");
    inp.inputMode = "decimal"; inp.placeholder = cfg.comissao ? String(cfg.comissao).replace(".", ",") : "%"; inp.dataset.cat = c;
    inp.value = cfg.categorias?.[c] ? String(cfg.categorias[c]).replace(".", ",") : "";
    linha.append(el("span", null, c), inp); caixa.append(linha);
  }
  $("h-meta-in").value = cfg.meta || "";
  $("h-meta-dia-r").value = cfg.metaDiaR || 1000;
  $("h-meta-mes-r").value = cfg.metaMesR || 30000;
  $("h-resumo").checked = cfg.resumo !== false;
  $("h-alta").checked = cfg.alertaAlta !== false;
  $("h-parado").value = String(cfg.alertaParado ?? 6);
  $("h-vparadas").value = String(cfg.alertaVendasDias ?? 2);
  $("h-contador").checked = !!cfg.contador;
  $("h-contador-n").value = cfg.contadorMinimo || 5;
  $("h-contador-min").hidden = !cfg.contador;
  $("h-silencio").checked = !!cfg.silencio;
  for (const [id, v] of [["h-sil-de", cfg.silencioDe], ["h-sil-ate", cfg.silencioAte]]) {
    const sel = $(id);
    if (!sel.options.length) for (let h = 0; h < 24; h++) sel.append(new Option(`${h}h`, h));
    sel.value = v ?? 0;
  }
  $("h-sil-horas").hidden = !cfg.silencio;
}
$("h-silencio").addEventListener("change", () => ($("h-sil-horas").hidden = !$("h-silencio").checked));
$("h-contador").addEventListener("change", () => ($("h-contador-min").hidden = !$("h-contador").checked));

function abrirHistorico(abrir) {
  $("hist").hidden = !abrir;
  if (abrir) { carregarHistorico().catch(() => {}); $("h-voltar").focus(); }
  else $("b-hist").focus();
}
$("b-hist").addEventListener("click", (ev) => { ev.stopPropagation(); abrirHistorico(true); });
$("h-voltar").addEventListener("click", () => abrirHistorico(false));
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("hist").hidden) abrirHistorico(false); });
document.querySelectorAll(".h-periodo:not(#h-sites) .chip").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".h-periodo:not(#h-sites) .chip").forEach((x) => x.classList.toggle("on", x === b));
  diasHist = Number(b.dataset.dias); carregarHistorico().catch(() => {});
}));
$("h-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const categorias = {};
  document.querySelectorAll("#h-cats input").forEach((i) => { if (i.value.trim()) categorias[i.dataset.cat] = i.value; });
  const corpo = { categorias, meta: $("h-meta-in").value, metaDiaR: $("h-meta-dia-r").value, metaMesR: $("h-meta-mes-r").value, resumo: $("h-resumo").checked, silencio: $("h-silencio").checked,
    silencioDe: $("h-sil-de").value, silencioAte: $("h-sil-ate").value,
    alertaAlta: $("h-alta").checked, alertaParado: $("h-parado").value, alertaVendasDias: $("h-vparadas").value, contador: $("h-contador").checked, contadorMinimo: $("h-contador-n").value };
  if ($("h-pct").value.trim()) corpo.comissao = $("h-pct").value;
  const r = await fetch("/api/ajustes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  $("h-pct-msg").style.color = r.ok ? "var(--g)" : "var(--red)";
  $("h-pct-msg").textContent = r.ok ? "Ajustes salvos ✓" : d.erro || "Não deu para salvar.";
  if (r.ok) avisarSala("ajustes");
  if (r.ok) { document.activeElement?.blur(); carregarHistorico().catch(() => {}); }
});
setInterval(() => { if (!$("hist").hidden && !document.hidden && !$("h-form").contains(document.activeElement)) carregarHistorico().catch(() => {}); }, 15000);
if (location.hash === "#historico" || EMBED) abrirHistorico(true);
if (EMBED) {
  $("h-titulo").textContent = "Ajustes e ferramentas";
  $("h-voltar").hidden = true;
  const topo = document.querySelector("#hist .h-topo"), push = $("b-push");
  topo.append(push);
  // atalhos para as partes mais usadas
  const nav = document.createElement("div"); nav.className = "h-periodo h-atalhos";
  [["Importar vendas", "v-sec"], ["Vendas automáticas", "vendas-auto"], ["Avisos e metas", "ajustes"], ["Links de afiliado", "l-sec"], ["Cliques", "h-cliques"]].forEach(([t, id]) => {
    const alvo = $(id); if (!alvo) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = t;
    b.addEventListener("click", () => alvo.scrollIntoView({ behavior: "smooth", block: "start" }));
    nav.append(b);
  });
  topo.after(nav);
  const ir = new URLSearchParams(location.search).get("ir");
  if (ir && $(ir)) setTimeout(() => $(ir).scrollIntoView({ block: "start" }), 600);
}
addEventListener("hashchange", () => { if (location.hash === "#historico") abrirHistorico(true); });

// ---------- Gerador de links com rastreio ----------
function montarLink() {
  const sites = ultimoHist?.sites || [];
  let base = $("g-pagina").value.trim() || (sites[0] ? "https://" + sites[0] + "/" : "");
  if (!base) return "";
  try {
    const u = new URL(base.startsWith("http") ? base : "https://" + base);
    const nome = $("g-nome").value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    u.searchParams.set("utm_source", $("g-rede").value);
    if (nome) u.searchParams.set("utm_campaign", nome);
    return u.toString();
  } catch (e) { return ""; }
}
["g-rede", "g-nome", "g-pagina"].forEach((id) => $(id).addEventListener("input", () => ($("g-saida").textContent = montarLink())));
$("h-gerador").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const link = montarLink(); $("g-saida").textContent = link || "Cole o endereço da página.";
  if (!link) return;
  try { await navigator.clipboard.writeText(link); $("g-saida").textContent = link + "  ✓ copiado"; } catch (e) {}
});
$("g-compartilhar").addEventListener("click", () => { const link = montarLink(); if (link && navigator.share) navigator.share({ url: link }).catch(() => {}); });

// ---------- Importar relatório de vendas (CSV) ----------
let csvLinhas = [], csvCab = [];
function lerCsv(txt) {
  txt = txt.replace(/^\uFEFF/, "");
  const prim = txt.split(/\r?\n/)[0] || "";
  const sep = (prim.match(/;/g) || []).length > (prim.match(/,/g) || []).length ? ";" : (prim.match(/\t/g) || []).length > (prim.match(/,/g) || []).length ? "\t" : ",";
  const linhas = []; let campo = "", linha = [], aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (aspas) { if (c === '"' && txt[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') aspas = false; else campo += c; }
    else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && txt[i + 1] === "\n") i++; linha.push(campo); campo = ""; if (linha.some((x) => x.trim())) linhas.push(linha); linha = []; }
    else campo += c;
  }
  linha.push(campo); if (linha.some((x) => x.trim())) linhas.push(linha);
  return linhas;
}
const numeroBr = (v) => {
  let t = String(v || "").replace(/[^0-9,.-]/g, "");
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  const n = parseFloat(t); return Number.isFinite(n) ? n : null;
};
const dataBr = (v) => {
  const t = String(v || "").trim();
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) { const a = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(a, +m[2] - 1, +m[1], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)).getTime(); }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)).getTime();
  return null;
};
const CAMPOS = [["data", "Data da venda", /data|date|dia|fecha/i], ["produto", "Produto", /produto|t[ií]tulo|item|descri|product|nombre/i],
  ["comissao", "Comissão", /comiss|ganho|commission|earning|payout|comisi/i], ["valor", "Valor da venda (opcional)", /valor|pre[cç]o|total|price|amount|monto|precio|revenue/i],
  ["pedido", "Nº do pedido (opcional)", /pedido|order|transa|venda|id/i], ["status", "Situação (opcional)", /status|situa[cç]|estado|state/i],
  ["moeda", "Moeda (opcional)", /moeda|currency|moneda/i], ["pais", "País (opcional)", /pa[ií]s|country|region/i],
  ["loja", "Loja / anunciante (opcional)", /anunciante|advertiser|merchant|loja|brand|marca|programa|campaign name/i]];
const OPCIONAIS = ["valor", "pedido", "status", "moeda", "pais", "loja"];
// cada programa: moeda e país padrão (quando a planilha não diz) e se é rede com várias lojas
const PROGS = [["mercadolivre", "Mercado Livre", "BRL", "BR"], ["amazon", "Amazon Brasil", "BRL", "BR"], ["amazon-us", "Amazon EUA", "USD", "US"],
  ["amazon-uk", "Amazon Reino Unido", "GBP", "GB"], ["amazon-es", "Amazon Espanha", "EUR", "ES"], ["amazon-de", "Amazon Alemanha", "EUR", "DE"],
  ["amazon-fr", "Amazon França", "EUR", "FR"], ["amazon-it", "Amazon Itália", "EUR", "IT"], ["amazon-ca", "Amazon Canadá", "CAD", "CA"],
  ["amazon-mx", "Amazon México", "MXN", "MX"], ["amazon-jp", "Amazon Japão", "JPY", "JP"], ["shopee", "Shopee", "BRL", "BR"], ["tiktok", "TikTok Shop", "BRL", "BR"],
  ["awin", "Awin (rede)", "EUR", "GB", true], ["impact", "Impact (rede)", "USD", "US", true], ["rakuten", "Rakuten (rede)", "USD", "US", true],
  ["admitad", "Admitad (rede)", "USD", "US", true], ["flexoffers", "FlexOffers (rede)", "USD", "US", true], ["sovrn", "Sovrn (rede)", "USD", "US", true],
  ["", "Outro programa (em reais, Brasil)", "BRL", "BR"]];
for (const [k, n] of PROGS) $("v-prog").append(new Option(n, k));
const progAtual = () => PROGS.find((p) => p[0] === $("v-prog").value) || PROGS[0];
// situação: a planilha de cada programa usa palavras diferentes
const situacaoDe = (t) => {
  t = String(t || "").toLowerCase();
  if (!t.trim()) return null;
  if (/cancel|declin|rejeit|reject|recus|devol|refund|reembols|revers|void|estorn|negad/.test(t)) return "cancelada";
  if (/pag[oa]|paid|liquid|settled|recebid/.test(t)) return "paga";
  if (/aprov|approv|confirm|valid|accept|locked|conclu/.test(t)) return "aprovada";
  if (/pend|aguard|open|process|análise|analise|espera|review|hold/.test(t)) return "pendente";
  return null;
};
const NOMES_SIT = { pendente: "⏳ pendente", aprovada: "✓ aprovada", paga: "💰 paga", cancelada: "✕ cancelada" };
function previaVendas() {
  const col = Object.fromEntries(CAMPOS.map(([k]) => [k, $("v-col-" + k).value]));
  const [pk, , moedaP, paisP, rede] = progAtual(), usa = (k) => col[k] !== "" && col[k] != null;
  const slug = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
  const prontas = csvLinhas.map((l) => {
    const m = usa("moeda") && /^[A-Za-z]{3}$/.test(String(l[col.moeda]).trim()) ? String(l[col.moeda]).trim().toUpperCase() : moedaP;
    const p = usa("pais") && /^[A-Za-z]{2}$/.test(String(l[col.pais]).trim()) ? String(l[col.pais]).trim().toUpperCase() : paisP;
    const loja = usa("loja") ? slug(l[col.loja]) : "";
    const site = pk.startsWith("amazon") ? "amazon" : rede && loja ? `${pk}-${loja}` : pk || (loja || "");
    return { ts: dataBr(l[col.data]), produto: l[col.produto], comissao: numeroBr(l[col.comissao]), valor: usa("valor") ? numeroBr(l[col.valor]) : null,
      pedido: usa("pedido") ? l[col.pedido] : "", status: usa("status") ? situacaoDe(l[col.status]) : null, moeda: m, pais: p, site };
  }).filter((x) => x.ts && x.comissao != null);
  const porMoeda = {}, porSit = {};
  for (const x of prontas) { porMoeda[x.moeda] = (porMoeda[x.moeda] || 0) + x.comissao; if (x.status) porSit[x.status] = (porSit[x.status] || 0) + 1; }
  const fm = (cod, v) => { try { return v.toLocaleString("pt-BR", { style: "currency", currency: cod }); } catch (e) { return cod + " " + v.toFixed(2); } };
  $("v-previa").textContent = `${prontas.length} de ${csvLinhas.length} linhas entendidas · comissão: ${Object.entries(porMoeda).map(([c, v]) => fm(c, v)).join(" + ") || "—"}` +
    (Object.keys(porSit).length ? ` · ${Object.entries(porSit).map(([s, n]) => `${n} ${NOMES_SIT[s]}`).join(", ")}` : "") +
    (Object.keys(porMoeda).some((c) => c !== "BRL") ? " · outras moedas viram reais pela cotação de agora" : "") +
    (prontas[0] ? ` · exemplo: ${new Date(prontas[0].ts).toLocaleDateString("pt-BR")}, ${prontas[0].produto}, ${fm(prontas[0].moeda, prontas[0].comissao)}` : "");
  return prontas;
}
$("v-prog").addEventListener("change", () => { if (!$("v-mapa").hidden) previaVendas(); });
// arrastar o arquivo para a caixa
const caixaSoltar = $("v-soltar");
for (const ev of ["dragenter", "dragover"]) caixaSoltar.addEventListener(ev, (e) => { e.preventDefault(); caixaSoltar.classList.add("sobre"); });
for (const ev of ["dragleave", "drop"]) caixaSoltar.addEventListener(ev, () => caixaSoltar.classList.remove("sobre"));
caixaSoltar.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) abrirCsv(f); });
$("v-arquivo").addEventListener("change", () => { const f = $("v-arquivo").files[0]; if (f) abrirCsv(f); });
async function abrirCsv(f) {
  // tenta reconhecer o programa pelo nome do arquivo
  const nm = f.name.toLowerCase().replace(/[_ ]/g, "-"), porTamanho = PROGS.filter(([k]) => k).sort((a, b) => b[0].length - a[0].length);
  const achou = porTamanho.find(([k]) => nm.includes(k) || nm.includes(k.replace("-", ""))) || porTamanho.find(([k]) => nm.includes(k.split("-")[0]));
  if (achou) $("v-prog").value = achou[0];
  const todas = lerCsv(await f.text());
  csvCab = todas[0] || []; csvLinhas = todas.slice(1);
  const caixa = $("v-colunas"); caixa.textContent = "";
  for (const [k, rotulo, rx] of CAMPOS) {
    const lab = el("label", null, rotulo), sel = el("select"); sel.id = "v-col-" + k;
    if (OPCIONAIS.includes(k)) sel.append(new Option("— não usar —", ""));
    csvCab.forEach((c, i) => sel.append(new Option(c || `coluna ${i + 1}`, i)));
    const achou = csvCab.findIndex((c) => rx.test(c) && !(k === "valor" && /comiss/i.test(c)) && !(k === "pedido" && /data|date|fecha|dia/i.test(c)) && !(k === "produto" && /id$|c[oó]d/i.test(c)));
    if (achou >= 0) sel.value = achou;
    sel.addEventListener("change", previaVendas); lab.append(sel); caixa.append(lab);
  }
  $("v-mapa").hidden = false; $("v-msg").textContent = ""; previaVendas();
}
$("v-cancelar").addEventListener("click", () => { $("v-mapa").hidden = true; $("v-arquivo").value = ""; });
$("v-confirmar").addEventListener("click", async () => {
  const linhas = previaVendas();
  if (!linhas.length) { $("v-msg").textContent = "Nenhuma linha com data e comissão: confira as colunas."; return; }
  let r = null, d = { novas: 0, atualizadas: 0, lidas: 0 };
  for (let i = 0; i < linhas.length; i += 200) {
    $("v-msg").textContent = `Importando… ${Math.min(i + 200, linhas.length)} de ${linhas.length}`;
    r = await fetch("/api/vendas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ linhas: linhas.slice(i, i + 200) }) });
    const p = await r.json().catch(() => ({}));
    if (!r.ok) { d = p; break; }
    d.novas += p.novas || 0; d.atualizadas += p.atualizadas || 0; d.lidas += p.lidas || 0;
  }
  $("v-msg").textContent = r.ok ? `${plural(d.novas, "venda nova importada", "vendas novas importadas")} (${d.lidas - d.novas} já existiam${d.atualizadas ? `; ${d.atualizadas} com situação atualizada` : ""}).` : d.erro || "Não deu para importar.";
  if (r.ok) { $("v-mapa").hidden = true; $("v-arquivo").value = ""; carregarHistorico().catch(() => {}); }
  avisarSala("vendas");
});
$("v-limpar").addEventListener("click", async () => {
  if (!confirm("Apagar todas as vendas importadas? Você pode importar o relatório de novo depois.")) return;
  await fetch("/api/vendas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ limpar: true }) });
  carregarHistorico().catch(() => {});
});

// ---------- Links e senha da equipe ----------
$("l-vigiar").addEventListener("click", async () => {
  $("l-vigiar").disabled = true; $("l-resumo").textContent = "Conferindo os links…";
  const r = await fetch("/api/links/vigiar", { method: "POST" }).catch(() => null);
  $("l-vigiar").disabled = false;
  if (r && r.ok) carregarHistorico().catch(() => {});
});
async function senhaEquipe(corpo) {
  const r = await fetch("/api/equipe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  $("h-equipe-msg").style.color = r.ok ? "var(--g)" : "var(--red)";
  $("h-equipe-msg").textContent = r.ok ? (d.equipe ? "Senha da equipe salva ✓" : "Acesso da equipe removido.") : d.erro || "Não deu para salvar.";
  if (r.ok) $("h-equipe-senha").value = "";
}
$("h-equipe").addEventListener("submit", (ev) => { ev.preventDefault(); senhaEquipe({ senha: $("h-equipe-senha").value }); });
$("h-equipe-apagar").addEventListener("click", () => senhaEquipe({ apagar: true }));
$("h-sair-todos").addEventListener("click", async () => {
  if (!confirm("Desconectar o painel em todos os aparelhos, inclusive neste?")) return;
  const r = await fetch("/api/sair-de-todos", { method: "POST" }).catch(() => null);
  if (r && r.ok) location.href = "/entrar";
});

// ---------- Vídeo do dia (replay em 9:16 para postar) ----------
const LOGO = new Image(); LOGO.src = "/logo.png";
function textoAjustado(ctx, txt, max, tam, peso = 800) {
  let t = tam; ctx.font = `${peso} ${t}px Inter, system-ui, sans-serif`;
  while (ctx.measureText(txt).width > max && t > 20) { t -= 2; ctx.font = `${peso} ${t}px Inter, system-ui, sans-serif`; }
  return t;
}
function caixaArredondada(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
function desenharVideo(t) {
  const g = gravando, ctx = g.ctx, Wv = 1080, Hv = 1920;
  ctx.drawImage(renderer.domElement, 0, 0, Wv, Hv);
  // sombra em cima e embaixo, para o texto ler bem
  let gr = ctx.createLinearGradient(0, 0, 0, 520); gr.addColorStop(0, "rgba(7,16,28,.92)"); gr.addColorStop(1, "rgba(7,16,28,0)");
  ctx.fillStyle = gr; ctx.fillRect(0, 0, Wv, 520);
  gr = ctx.createLinearGradient(0, Hv - 640, 0, Hv); gr.addColorStop(0, "rgba(7,16,28,0)"); gr.addColorStop(1, "rgba(7,16,28,.95)");
  ctx.fillStyle = gr; ctx.fillRect(0, Hv - 640, Wv, 640);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  if (LOGO.complete && LOGO.naturalWidth) ctx.drawImage(LOGO, Wv / 2 - 44, 96, 88, 88);
  ctx.fillStyle = "#2bff88"; ctx.font = "800 30px Inter, system-ui, sans-serif"; ctx.fillText("AO VIVO · CLIQUES EM COMPRAR HOJE", Wv / 2, 236);
  const n = g.atual ? g.atual.ordem : 0;
  ctx.fillStyle = "#fff"; ctx.font = "900 150px Inter, system-ui, sans-serif"; ctx.fillText(String(n), Wv / 2, 392);
  ctx.fillStyle = "#a9b6c7"; ctx.font = "700 34px Inter, system-ui, sans-serif";
  ctx.fillText(`${plural(g.cidadesVistas.size, "cidade", "cidades")} · ${plural(g.estadosVistos.size, "estado", "estados")}`, Wv / 2, 448);
  const e = g.atual;
  if (e && !g.fim) {
    if (e.cidade) g.cidadesVistas.add(e.cidade + e.uf); if (e.uf) g.estadosVistos.add(e.uf);
    const a = clamp((t - e.desde) / 0.35, 0, 1), y = Hv - 470 + (1 - eOut(a)) * 60;
    ctx.globalAlpha = a;
    ctx.fillStyle = "rgba(13,26,44,.94)"; caixaArredondada(ctx, 70, y, Wv - 140, 300, 36); ctx.fill();
    ctx.strokeStyle = "#ffc83d"; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = "#ffc83d"; ctx.font = "900 30px Inter, system-ui, sans-serif"; ctx.fillText("CLIQUE EM COMPRAR · " + hora(e.ts), Wv / 2, y + 66);
    ctx.fillStyle = "#fff"; textoAjustado(ctx, e.produto || "", Wv - 220, 48, 900); ctx.fillText(e.produto || "", Wv / 2, y + 146);
    const lugar = e.cidade ? `📍 ${e.cidade}${e.uf ? ", " + e.uf : ""}` : "📍 " + nomePais(e.pais);
    ctx.fillStyle = "#cfd8e3"; textoAjustado(ctx, lugar, Wv - 220, 40, 700); ctx.fillText(lugar, Wv / 2, y + 222);
    ctx.globalAlpha = 1;
  }
  if (g.fim) {
    ctx.fillStyle = "rgba(7,16,28,.78)"; ctx.fillRect(0, Hv / 2 - 260, Wv, 520);
    ctx.fillStyle = "#fff"; ctx.font = "900 92px Inter, system-ui, sans-serif"; ctx.fillText(`${g.total} cliques`, Wv / 2, Hv / 2 - 60);
    ctx.fillStyle = "#2bff88"; ctx.font = "800 46px Inter, system-ui, sans-serif";
    ctx.fillText(`em ${plural(g.cidadesVistas.size, "cidade", "cidades")} hoje`, Wv / 2, Hv / 2 + 20);
    ctx.fillStyle = "#a9b6c7"; ctx.font = "700 34px Inter, system-ui, sans-serif"; ctx.fillText("Cada ponto é alguém clicando em Comprar", Wv / 2, Hv / 2 + 110);
  }
  if (g.site) { ctx.fillStyle = "#fff"; ctx.font = "800 38px Inter, system-ui, sans-serif"; ctx.fillText(g.site, Wv / 2, Hv - 90); }
}
function tipoDeVideo() {
  for (const m of ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm"]) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}
async function gravarVideo() {
  const tipo = tipoDeVideo();
  if (!tipo || !HTMLCanvasElement.prototype.captureStream) return alert("Este navegador não grava vídeo. Use o Chrome no computador ou o Safari atualizado.");
  if (replayAtivo) iniciarReplay(); // para o replay que estiver rodando
  abrirHistorico(false);
  const tela = document.createElement("canvas"); tela.width = 1080; tela.height = 1920;
  const sites = ultimoHist?.sites || [];
  gravando = { ctx: tela.getContext("2d"), atual: null, fim: false, cidadesVistas: new Set(), estadosVistos: new Set(), site: sites[0] || "", total: 0 };
  document.body.classList.add("gravando"); ajustar();
  const fluxo = tela.captureStream(30), pedacos = [];
  const rec = new MediaRecorder(fluxo, { mimeType: tipo, videoBitsPerSecond: 8_000_000 });
  rec.ondataavailable = (ev) => ev.data.size && pedacos.push(ev.data);
  const acabou = new Promise((ok) => (rec.onstop = ok));
  voarPara(CASA, 0.1);
  await new Promise((r) => setTimeout(r, 400));
  rec.start(500);
  mostrarFaixa("Gravando o vídeo do dia…");
  const eventos = await iniciarReplay(() => setTimeout(() => { gravando.fim = true; setTimeout(() => rec.stop(), 3000); }, 1200));
  if (!eventos || !eventos.length) { rec.stop(); await acabou; gravando = null; document.body.classList.remove("gravando"); ajustar(); return; }
  gravando.total = eventos.length;
  await acabou;
  gravando = null; document.body.classList.remove("gravando"); ajustar();
  const ext = tipo.includes("mp4") ? "mp4" : "webm";
  const arquivo = new File(pedacos, `globo-ao-vivo-${new Date().toLocaleDateString("sv-SE")}.${ext}`, { type: tipo.split(";")[0] });
  entregarArquivo(arquivo, "Vídeo do dia pronto");
}
function entregarArquivo(arquivo, titulo) {
  const url = URL.createObjectURL(arquivo);
  const caixa = $("entrega");
  $("e-titulo").textContent = titulo;
  $("e-baixar").href = url; $("e-baixar").download = arquivo.name;
  $("e-compartilhar").hidden = !(navigator.canShare && navigator.canShare({ files: [arquivo] }));
  $("e-compartilhar").onclick = () => navigator.share({ files: [arquivo] }).catch(() => {});
  const vid = $("e-video"), img = $("e-img");
  vid.hidden = !arquivo.type.startsWith("video"); img.hidden = !vid.hidden;
  if (!vid.hidden) vid.src = url; else img.src = url;
  caixa.hidden = false;
}
$("e-fechar").addEventListener("click", () => { $("entrega").hidden = true; $("e-video").pause(); });
$("h-video").addEventListener("click", () => gravarVideo());

// ---------- Card da semana (imagem para stories) ----------
async function cardDaSemana() {
  const r = await fetch("/api/historico?dias=7", { cache: "no-store" });
  if (!r.ok) return;
  const d = await r.json();
  const c = document.createElement("canvas"); c.width = 1080; c.height = 1920;
  const ctx = c.getContext("2d");
  if (document.fonts) await document.fonts.ready;
  const fundo = ctx.createRadialGradient(540, 700, 80, 540, 900, 1300); fundo.addColorStop(0, "#10233d"); fundo.addColorStop(1, "#07101c");
  ctx.fillStyle = fundo; ctx.fillRect(0, 0, 1080, 1920);
  // globo em miniatura, do jeito que está na tela agora
  const g = renderer.domElement, lado = Math.min(g.width, g.height);
  ctx.save(); ctx.beginPath(); ctx.arc(540, 700, 380, 0, Math.PI * 2); ctx.clip();
  composer.render();
  ctx.drawImage(g, (g.width - lado) / 2, (g.height - lado) / 2, lado, lado, 160, 320, 760, 760);
  ctx.restore();
  ctx.textAlign = "center";
  if (LOGO.complete && LOGO.naturalWidth) ctx.drawImage(LOGO, 496, 90, 88, 88);
  ctx.fillStyle = "#2bff88"; ctx.font = "800 34px Inter, system-ui, sans-serif"; ctx.fillText("MINHA SEMANA AO VIVO", 540, 240);
  ctx.fillStyle = "#fff"; ctx.font = "900 140px Inter, system-ui, sans-serif"; ctx.fillText(String(d.total.cliques), 540, 1230);
  ctx.fillStyle = "#cfd8e3"; ctx.font = "800 44px Inter, system-ui, sans-serif"; ctx.fillText("cliques em Comprar em 7 dias", 540, 1300);
  const estados = d.estados.length, cidades = new Set(d.eventos.map((e) => e.cidade).filter(Boolean)).size;
  const linhas = [
    [`${estados}`, estados === 1 ? "estado" : "estados"], [`${cidades}`, cidades === 1 ? "cidade" : "cidades"],
  ];
  linhas.forEach(([num, rot], i) => {
    const x = 330 + i * 420;
    ctx.fillStyle = "#ffc83d"; ctx.font = "900 86px Inter, system-ui, sans-serif"; ctx.fillText(num, x, 1450);
    ctx.fillStyle = "#a9b6c7"; ctx.font = "700 36px Inter, system-ui, sans-serif"; ctx.fillText(rot, x, 1500);
  });
  if (d.produtos[0]) {
    ctx.fillStyle = "rgba(255,255,255,.08)"; caixaArredondada(ctx, 90, 1570, 900, 150, 32); ctx.fill();
    ctx.fillStyle = "#a9b6c7"; ctx.font = "700 30px Inter, system-ui, sans-serif"; ctx.fillText("O MAIS CLICADO", 540, 1625);
    ctx.fillStyle = "#fff"; textoAjustado(ctx, d.produtos[0].produto, 820, 44, 900); ctx.fillText(d.produtos[0].produto, 540, 1685);
  }
  const site = (d.sites || [])[0];
  if (site) { ctx.fillStyle = "#fff"; ctx.font = "800 36px Inter, system-ui, sans-serif"; ctx.fillText(site, 540, 1840); }
  const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  entregarArquivo(new File([blob], `semana-${new Date().toLocaleDateString("sv-SE")}.png`, { type: "image/png" }), "Card da semana pronto");
}
$("h-card").addEventListener("click", () => cardDaSemana().catch(() => {}));

// ---------- Número no ícone do app ----------
async function numeroNoIcone() {
  if (!navigator.setAppBadge) return;
  const r = await fetch("/api/eventos", { cache: "no-store" }).catch(() => null);
  if (!r || !r.ok) return;
  const d = await r.json().catch(() => ({}));
  const n = d.hoje ? d.hoje.cliques : null;
  if (n == null) return;
  n ? navigator.setAppBadge(n).catch(() => {}) : navigator.clearAppBadge?.().catch(() => {});
}
numeroNoIcone(); setInterval(numeroNoIcone, 5 * 60000);

// ---------- Vendas confirmadas automáticas (nível 2) ----------
const VA_PASSOS = {
  hotmart: "Na Hotmart: menu Ferramentas > Webhook > Cadastrar. Cole o endereço, versão 2.0.0, e marque Compra aprovada, Compra reembolsada e Chargeback. Opcional: cole abaixo o Hottok da sua conta para o painel conferir cada aviso.",
  kiwify: "Na Kiwify: Apps > Webhooks > Criar Webhook. Cole o endereço, escolha o produto (ou todos) e marque Compra aprovada, Reembolso e Chargeback. Depois use \"Testar Webhook\" lá mesmo.",
  eduzz: "No Console Eduzz: Configurações > Webhook > + Nova configuração. Cole o endereço em \"URL para envio dos dados\" e marque Fatura paga, Fatura reembolsada e Chargeback.",
  shopify: "Na Shopify: Configurações > Notificações > Webhooks > Criar webhook. Evento \"Pagamento do pedido\", formato JSON, cole o endereço. Opcional: cole abaixo a chave que aparece em \"Seus webhooks serão assinados com…\".",
  woocommerce: "No WordPress: WooCommerce > Configurações > Avançado > Webhooks > Adicionar. Status Ativo, tópico \"Pedido atualizado\", cole o endereço em URL de entrega. Opcional: invente um Segredo lá e cole o mesmo abaixo.",
  nuvemshop: "A Nuvemshop só avisa vendas para um aplicativo: crie um no portal de Parceiros Nuvemshop, instale na sua loja, cole abaixo o Access token e o número da loja e cadastre o webhook order/paid com este endereço.",
  mercadopago: "No Mercado Pago: Suas integrações > sua aplicação > Webhooks > Configurar notificações. Cole o endereço em Modo produção e marque Pagamentos. Cole abaixo o Access Token de produção (em Credenciais de produção).",
  stripe: "No Stripe: Workbench > Webhooks > Criar destino. Eventos checkout.session.completed e checkout.session.async_payment_succeeded, payload Snapshot, cole o endereço. Opcional: cole abaixo o segredo de assinatura (whsec_…). Para ver o nome do produto, coloque metadata \"produto\" no link de pagamento.",
  mercadolivre: "Para quem VENDE no Mercado Livre: em developers.mercadolivre.com.br crie um aplicativo (Meus aplicativos > Criar). Em \"URI de redirect\" cole o endereço de retorno abaixo; em \"Notificações\" cole este endereço e marque Orders. Cole o App ID e a Secret Key, toque em Salvar e depois em Conectar.",
  outra: "Para Make, Zapier, n8n ou o seu sistema: envie um POST com JSON { \"pedido\": \"123\", \"produto\": \"Nome\", \"valor\": 97, \"comissao\": 30, \"cidade\": \"Recife\", \"uf\": \"PE\", \"status\": \"pago\" }. Para reembolso, o mesmo pedido com \"status\": \"estorno\".",
};
const VA_CAMPOS = {
  hotmart: [["hottok", "Hottok (opcional)"]], shopify: [["shopify", "Chave de assinatura (opcional)"]], woocommerce: [["woocommerce", "Segredo (opcional)"]],
  stripe: [["stripe", "Segredo de assinatura whsec_… (opcional)"]], mercadopago: [["mpToken", "Access Token de produção"]],
  nuvemshop: [["nuvemToken", "Access token"], ["nuvemLoja", "Número da loja (store_id)", true]],
  mercadolivre: [["mlApp", "App ID", true], ["mlSegredo", "Secret Key"]],
};
let va = null;
async function carregarVendasAuto() {
  const r = await fetch("/api/integracoes", { cache: "no-store" });
  if (!r.ok) return;
  va = await r.json();
  const sel = $("va-plat");
  if (!sel.options.length) {
    for (const [k, n] of Object.entries(va.nomes)) sel.append(new Option(n, k));
    sel.value = localStorage.getItem("va-plat") || "kiwify";
  }
  mostrarPlataforma();
  const ul = $("va-avisos"); ul.textContent = "";
  if (!va.avisos.length) ul.append(el("li", null, "Nenhum aviso ainda."));
  for (const a of va.avisos) ul.append(el("li", /erro|recusado/.test(a.resultado) ? "erro" : /registrada/.test(a.resultado) ? "ok" : "", `${new Date(a.ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · ${a.nome}: ${a.resultado}`));
  const q = new URLSearchParams(location.search).get("ml");
  if (q) $("va-msg").textContent = q === "ok" ? "Mercado Livre conectado ✓" : "Não deu para conectar o Mercado Livre. Confira o App ID, a Secret Key e o endereço de retorno.";
}
function mostrarPlataforma() {
  const p = $("va-plat").value;
  localStorage.setItem("va-plat", p);
  $("va-url").value = va.enderecos[p];
  $("va-passos").textContent = VA_PASSOS[p];
  const caixa = $("va-campos"); caixa.textContent = "";
  for (const [k, rotulo, aberto] of VA_CAMPOS[p] || []) {
    const lab = el("label", null, rotulo), inp = el("input"); inp.id = "va-c-" + k; inp.autocomplete = "off";
    if (aberto) inp.value = va.salvos[k] || "";
    else { inp.type = "password"; inp.placeholder = va.salvos[k] ? "•••••• salvo (deixe vazio para manter)" : "cole aqui"; }
    lab.append(inp); caixa.append(lab);
  }
  $("va-ml").hidden = p !== "mercadolivre";
  $("va-ml-volta").value = va.mlVolta;
  $("va-ml-conectar").textContent = va.mlConectado ? "Conectado ✓ (conectar de novo)" : "Conectar Mercado Livre";
  $("va-salvar").hidden = !VA_CAMPOS[p];
}
$("va-plat").addEventListener("change", () => { $("va-msg").textContent = ""; mostrarPlataforma(); });
$("va-copiar").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("va-url").value); $("va-msg").textContent = "Endereço copiado ✓"; } catch { $("va-url").select(); } });
$("va-salvar").addEventListener("click", async () => {
  const corpo = {};
  for (const [k, , aberto] of VA_CAMPOS[$("va-plat").value] || []) { const v = $("va-c-" + k).value.trim(); if (v || aberto) corpo[k] = v; }
  const r = await fetch("/api/integracoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
  $("va-msg").textContent = r.ok ? "Salvo ✓" : "Não deu para salvar.";
  carregarVendasAuto().catch(() => {});
});
$("va-testar").addEventListener("click", async () => {
  const r = await fetch("/api/integracoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ testar: $("va-plat").value }) });
  const d = await r.json().catch(() => ({}));
  if (!d.evento) { $("va-msg").textContent = "Não deu para testar."; return; }
  $("va-msg").textContent = `Teste (não grava nada): ${d.evento.produto} · ${d.evento.cidade}, ${d.evento.uf}. Feche o histórico para ver no globo.`;
  fila.push(d.evento); proximo();
});
$("va-ml-conectar").addEventListener("click", () => { location.href = "/api/ml/conectar"; });
$("va-trocar").addEventListener("click", async () => {
  if (!confirm("Trocar a chave secreta? Você vai precisar colar o endereço novo em todas as plataformas.")) return;
  await fetch("/api/integracoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ novaChave: true }) });
  carregarVendasAuto().catch(() => {});
});

// ---------- Aparência: tema do globo, cor da marca, nome e logo (iguais em todos os aparelhos) ----------
function aplicarAparencia(a) {
  const chave = JSON.stringify(a);
  if (chave === aparenciaAtual) return;
  aparenciaAtual = chave;
  temaU.value = TEMAS[a.tema] ?? 0;
  nuvens.visible = temaU.value === 0 || temaU.value === 2;
  const cor = a.cor || "#2bff88";
  document.documentElement.style.setProperty("--g", cor);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#07101c");
  corMarcaU.value.set(cor); COR.venda.set(cor);
  linhas.forEach((m, i) => m.color.set(i < linhas.length / 2 ? cor : new THREE.Color(cor).lerp(new THREE.Color(0xffffff), 0.7)));
  document.querySelector(".marca img").src = a.logoV ? `/api/logo?v=${a.logoV}` : "/logo.png";
  if ($("ap-tema")) {
    $("ap-tema").value = a.tema || "real";
    $("ap-cor").value = cor;
  }
}
// cidades para o ajuste "Minha cidade": capitais e algumas grandes do interior
const CIDADES_DONO = [["São Paulo, SP",-23.55,-46.63],["Rio de Janeiro, RJ",-22.91,-43.17],["Belo Horizonte, MG",-19.92,-43.94],["Brasília, DF",-15.79,-47.88],["Salvador, BA",-12.97,-38.5],["Fortaleza, CE",-3.72,-38.54],["Recife, PE",-8.05,-34.88],["Curitiba, PR",-25.43,-49.27],["Porto Alegre, RS",-30.03,-51.23],["Manaus, AM",-3.12,-60.02],["Belém, PA",-1.46,-48.5],["Goiânia, GO",-16.69,-49.26],["Florianópolis, SC",-27.6,-48.55],["Vitória, ES",-20.32,-40.34],["Natal, RN",-5.79,-35.21],["João Pessoa, PB",-7.12,-34.86],["Maceió, AL",-9.67,-35.74],["Aracaju, SE",-10.91,-37.07],["Teresina, PI",-5.09,-42.8],["São Luís, MA",-2.53,-44.3],["Campo Grande, MS",-20.47,-54.62],["Cuiabá, MT",-15.6,-56.1],["Porto Velho, RO",-8.76,-63.9],["Macapá, AP",0.03,-51.07],["Boa Vista, RR",2.82,-60.67],["Rio Branco, AC",-9.97,-67.81],["Palmas, TO",-10.18,-48.33],["Campinas, SP",-22.91,-47.06],["Ribeirão Preto, SP",-21.18,-47.81],["Uberlândia, MG",-18.92,-48.28],["Londrina, PR",-23.31,-51.16],["Joinville, SC",-26.3,-48.85]];
$("ap-form")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const corpo = { tema: $("ap-tema").value, cor: $("ap-cor").value === "#2bff88" ? "" : $("ap-cor").value, nomeLoja: $("ap-nome").value };
  if ($("ap-cidade")) { const c = CIDADES_DONO[+$("ap-cidade").value]; corpo.cidadeDono = $("ap-cidade").value !== "" && c ? { nome: c[0], lat: c[1], lon: c[2] } : null; }
  if (logoNovo !== null) corpo.logo = logoNovo;
  const r = await fetch("/api/ajustes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  $("ap-msg").textContent = r.ok ? "Salvo ✓" : d.erro || "Não deu para salvar.";
  if (r.ok) { logoNovo = null; aparenciaAtual = ""; aplicarAparencia({ tema: d.tema, cor: d.cor, logoV: d.logoV }); if (d.nomeLoja) $("nome").textContent = d.nomeLoja; }
});
$("ap-logo")?.addEventListener("change", async () => {
  const f = $("ap-logo").files[0]; if (!f) return;
  const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
  const lado = 256, esc = Math.min(1, lado / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * esc); c.height = Math.round(img.height * esc);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  logoNovo = c.toDataURL("image/png");
  document.querySelector(".marca img").src = logoNovo;
  $("ap-msg").textContent = "Logo pronto. Toque em Salvar aparência.";
});
$("ap-tirar-logo")?.addEventListener("click", () => { logoNovo = ""; document.querySelector(".marca img").src = "/logo.png"; $("ap-msg").textContent = "Toque em Salvar aparência para tirar o logo."; });
$("ap-cor-padrao")?.addEventListener("click", () => { $("ap-cor").value = "#2bff88"; });

// sons (escolha deste aparelho)
for (const tipo of ["clique", "venda"]) {
  const sel = $("som-" + tipo); if (!sel) continue;
  for (const [k, [nome]] of Object.entries(PACOTE)) sel.append(new Option(nome, k));
  sel.value = PACOTE[localStorage.getItem("som-" + tipo)] ? localStorage.getItem("som-" + tipo) : (tipo === "clique" ? "brilho" : "conquista");
  SONS[tipo] = audioDe(sel.value, tipo);
  sel.addEventListener("change", () => { localStorage.setItem("som-" + tipo, sel.value); SONS[tipo] = audioDe(sel.value, tipo); SONS[tipo].play().catch(() => {}); });
  $("ouvir-" + tipo).addEventListener("click", () => { SONS[tipo].currentTime = 0; SONS[tipo].play().catch(() => {}); });
}
