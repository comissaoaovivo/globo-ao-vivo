// Sala de controle: globo de pontinhos, números de hoje e atividade ao vivo.
// Usa os mesmos dados do painel (/api/eventos e /api/historico). Clique não é venda:
// o número grande mostra a comissão POSSÍVEL dos cliques; venda confirmada aparece em verde.
import * as THREE from "../lib/three.module.min.js";
import { EffectComposer } from "../lib/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "../lib/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "../lib/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "../lib/addons/postprocessing/OutputPass.js";

const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180;
const REDUZIR = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const eOut = (k) => 1 - Math.pow(1 - k, 3);
const eIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const dinheiro = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const inteiro = (n) => Math.round(n).toLocaleString("pt-BR");
const hora = (ts) => new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
// modo vídeo (padrão): tela limpa como no reel de referência; modo completo: todos os painéis
document.body.classList.add("modo-video"); localStorage.removeItem("sala-modo"); // só o modo Sala de controle (o modo completo antigo foi tirado)
const VIDEO = () => document.body.classList.contains("modo-video");
// ?demo=1: selo "DEMONSTRAÇÃO" para gravar aulas, posts e a página de vendas com vendas de teste
if (new URLSearchParams(location.search).has("demo")) document.getElementById("selo-demo").hidden = false;
// "Cidade, UF" no Brasil; "Cidade, PT" (sigla do país) quando o clique ou a venda vem de fora, como "Warsaw, PL" no reel
const onde = (e) => `${e.cidade || "Local aprox."}${e.pais && e.pais !== "BR" ? ", " + e.pais : e.uf ? ", " + e.uf : ""}`;
// bandeira do país de onde veio o clique ou a venda (imagem do flagcdn.com: o Windows não desenha bandeira em emoji)
function bandeira(pais) {
  if (!pais || !/^[A-Za-z]{2}$/.test(pais)) return null;
  const c = pais.toLowerCase(), img = document.createElement("img");
  img.className = "bandeira"; img.alt = pais.toUpperCase(); img.width = 20; img.height = 15; img.loading = "lazy"; img.decoding = "async";
  img.src = `https://flagcdn.com/w40/${c}.png`; img.srcset = `https://flagcdn.com/w80/${c}.png 2x`;
  img.onerror = () => img.remove();
  return img;
}
// moeda 3D verde com o símbolo do dinheiro do país (R$, $, €, £, ¥...): o mesmo desenho de moeda.svg, gerado aqui
const MOEDA_DO_PAIS = {
  // América Latina
  BR: "BRL", MX: "MXN", AR: "ARS", CL: "CLP", CO: "COP", PE: "PEN", UY: "UYU", PY: "PYG", BO: "BOB",
  // América do Norte
  US: "USD", CA: "CAD",
  // Europa
  GB: "GBP", SE: "SEK", PL: "PLN", CH: "CHF", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", PT: "EUR", IE: "EUR", AT: "EUR", FI: "EUR", GR: "EUR", LU: "EUR",
  // Oriente Médio, África e Índia
  AE: "AED", SA: "SAR", EG: "EGP", IN: "INR", IL: "ILS", TR: "TRY", ZA: "ZAR",
  // Ásia e Oceania
  JP: "JPY", SG: "SGD", AU: "AUD", NZ: "NZD", MY: "MYR", ID: "IDR", TH: "THB", PH: "PHP", VN: "VND", TW: "TWD", CN: "CNY", KR: "KRW", RU: "RUB" };
// cor de cada moeda (no ícone 3D e no valor); o dourado fica só para os cliques, como manda a marca
const COR_MOEDA = {
  BRL: "#2bff88", USD: "#a6e05a", CAD: "#ff8a8a", MXN: "#ff6fd1", ARS: "#5ccfff", CLP: "#7aa2ff", COP: "#ffb070", PEN: "#ff8fa3", UYU: "#6ec6ff", PYG: "#9db4ff", BOB: "#4cd4a0",
  EUR: "#4d8dff", GBP: "#b27cff", SEK: "#3fa9ff", PLN: "#ff7fa6", CHF: "#ff8a8a",
  AED: "#3dd6a0", SAR: "#1fc77a", EGP: "#e0b088", INR: "#ff9a3d", ILS: "#6aa8ff", TRY: "#ff8a8a", ZAR: "#ffa24c",
  JPY: "#ff7a59", SGD: "#ff9db0", AUD: "#ff9a3d", NZD: "#3dd6c6", MYR: "#5b8cff", IDR: "#ff6f6f", THB: "#a78bfa", PHP: "#38bdf8", VND: "#f472b6", TWD: "#60e0ff", CNY: "#ff6f6f", KRW: "#5fb3ff", RUB: "#8fa8ff" };
const codMoeda = (pais) => MOEDA_DO_PAIS[(pais || "BR").toUpperCase()] || "BRL";
const corMoeda = (pais) => COR_MOEDA[codMoeda(pais)] || "#3dd6c6";
const misturar = (a, b, t) => "#" + [1, 3, 5].map((k) => Math.round(parseInt(a.substr(k, 2), 16) * (1 - t) + parseInt(b.substr(k, 2), 16) * t).toString(16).padStart(2, "0")).join("");
// câmbio do dia (open.er-api.com, grátis): a comissão é em reais e aparece convertida na moeda do país, como no reel
let cambio = null;
async function carregarCambio() {
  try {
    const r = await fetch("https://open.er-api.com/v6/latest/BRL", { cache: "no-store", signal: AbortSignal.timeout(4000) });
    const d = await r.json(); if (d && d.result === "success" && d.rates) cambio = d.rates;
  } catch (e) {}
}
// símbolo local de cada moeda (o navegador mostra só o código para algumas, como "PEN")
const SIMBOLO = { PEN: "S/", AED: "\u2068د.إ\u2069", SAR: "\u2068ر.س\u2069", CHF: "Fr", BOB: "Bs", PYG: "₲", UYU: "$U", ZAR: "R", RUB: "₽", TRY: "₺", ILS: "₪", EGP: "E£", TWD: "NT$" };
function simbolo(cod) {
  if (SIMBOLO[cod]) return SIMBOLO[cod];
  try { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: cod, currencyDisplay: "narrowSymbol" }).formatToParts(1).find((p) => p.type === "currency").value; } catch (e) { return cod; }
}
function fmtMoeda(cod, v, opc = {}) {
  try {
    const partes = new Intl.NumberFormat("pt-BR", { style: "currency", currency: cod, currencyDisplay: "narrowSymbol", ...opc }).formatToParts(v);
    return partes.map((p) => (p.type === "currency" ? simbolo(cod) : p.value)).join("");
  } catch (e) { return cod + " " + v.toFixed(2); }
}
// cotação AO VIVO (AwesomeAPI, grátis, atualiza ao longo do dia útil); a diária acima fica como reserva
// MYR, IDR e VND não existem lá: essas seguem na cotação diária
const AO_VIVO = ["USD", "EUR", "GBP", "JPY", "CAD", "MXN", "ARS", "CLP", "COP", "AUD", "CHF", "SEK", "PLN", "AED", "SAR", "EGP", "INR", "SGD", "THB", "PHP", "TWD", "CNY", "KRW", "NZD", "PEN", "ZAR"];
let variacao = {}, horaCambio = null;
async function carregarAoVivo() {
  try {
    const r = await fetch("https://economia.awesomeapi.com.br/json/last/" + AO_VIVO.map((c) => c + "-BRL").join(","), { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const d = await r.json(); cambio = cambio || {};
    for (const v of Object.values(d)) {
      const bid = parseFloat(v.bid); if (!(bid > 0)) continue;
      cambio[v.code] = 1 / bid; variacao[v.code] = parseFloat(v.pctChange) || 0;
    }
    horaCambio = new Date(); return true;
  } catch (e) { return false; }
}
function valorLocal(e, c) {
  // venda que veio com a moeda original (ex.: US$ 5): mostra o valor exato que o programa pagou
  if (e.moeda && e.moeda !== "BRL" && e.comissaoOrig != null) return fmtMoeda(e.moeda, e.comissaoOrig);
  const cod = codMoeda(e.pais);
  if (cod === "BRL" || !cambio || !cambio[cod]) return dinheiro(c);
  return fmtMoeda(cod, c * cambio[cod]);
}
// programa de afiliado de onde veio a comissão (vem no campo "site" da venda: amazon, shopee, awin-yesstyle...)
const PROGRAMAS = { mercadolivre: "Mercado Livre", mercadolibre: "Mercado Libre", amazon: "Amazon", shopee: "Shopee", tiktok: "TikTok Shop",
  awin: "Awin", rakuten: "Rakuten", impact: "Impact", admitad: "Admitad", flexoffers: "FlexOffers", sovrn: "Sovrn",
  boticario: "O Boticário", epoca: "Época Cosméticos", jequiti: "Jequiti", belezanaweb: "Beleza na Web", sephora: "Sephora", avon: "Avon",
  magalu: "Magalu", aliexpress: "AliExpress", natura: "Natura", yesstyle: "YesStyle", stylevana: "Stylevana", buybeautykorea: "BuyBeautyKorea",
  iherb: "iHerb", cultbeauty: "Cult Beauty", lookfantastic: "Lookfantastic", dermstore: "Dermstore", skinseoul: "Skin Seoul",
  pureseoul: "PureSeoul", yepoda: "Yepoda", atelierdeglow: "Atelier De Glow", notino: "Notino", oliveyoung: "Olive Young" };
function programa(e) {
  const k = String(e.site || "").toLowerCase().replace(/^www\./, "").replace(/[^a-z]/g, "");
  if (!k || e.tipo !== "venda") return "";
  // a loja vale mais que a rede: "awin-boticario" mostra "O Boticário"
  const redes = ["awin", "rakuten", "impact", "admitad", "flexoffers", "sovrn"];
  let rede = "";
  for (const [chave, nome] of Object.entries(PROGRAMAS)) if (k.includes(chave)) { if (redes.includes(chave)) rede = rede || nome; else return nome; }
  return rede;
}
const nomePais = (() => { let dn = null; try { dn = new Intl.DisplayNames(["pt-BR"], { type: "region" }); } catch (e) {} return (cc) => { try { return (dn && dn.of(cc)) || cc; } catch (e) { return cc; } }; })();
// vendas sem programa identificado
const programaOuPadrao = (site) => programa({ site, tipo: "venda" }) || "Outros";
// fuso da cidade da venda (país com vários fusos: escolhe pela longitude)
const FUSOS = { AR: "America/Argentina/Buenos_Aires", CL: "America/Santiago", CO: "America/Bogota", PE: "America/Lima", UY: "America/Montevideo", PY: "America/Asuncion", BO: "America/La_Paz",
  GB: "Europe/London", IE: "Europe/Dublin", PT: "Europe/Lisbon", ES: "Europe/Madrid", FR: "Europe/Paris", DE: "Europe/Berlin", IT: "Europe/Rome", NL: "Europe/Amsterdam", BE: "Europe/Brussels",
  SE: "Europe/Stockholm", PL: "Europe/Warsaw", CH: "Europe/Zurich", AT: "Europe/Vienna", FI: "Europe/Helsinki", GR: "Europe/Athens", LU: "Europe/Luxembourg", TR: "Europe/Istanbul",
  AE: "Asia/Dubai", SA: "Asia/Riyadh", EG: "Africa/Cairo", IL: "Asia/Jerusalem", ZA: "Africa/Johannesburg", IN: "Asia/Kolkata", JP: "Asia/Tokyo", KR: "Asia/Seoul", CN: "Asia/Shanghai",
  TW: "Asia/Taipei", SG: "Asia/Singapore", MY: "Asia/Kuala_Lumpur", TH: "Asia/Bangkok", VN: "Asia/Ho_Chi_Minh", PH: "Asia/Manila", NZ: "Pacific/Auckland" };
function fusoDe(pais, lon) {
  const p = (pais || "BR").toUpperCase(), x = lon ?? 0;
  if (FUSOS[p]) return FUSOS[p];
  if (p === "US") return x < -140 ? "Pacific/Honolulu" : x < -115 ? "America/Los_Angeles" : x < -102 ? "America/Denver" : x < -87 ? "America/Chicago" : "America/New_York";
  if (p === "CA") return x < -115 ? "America/Vancouver" : x < -102 ? "America/Edmonton" : x < -90 ? "America/Winnipeg" : x < -64 ? "America/Toronto" : "America/Halifax";
  if (p === "MX") return x < -106 ? "America/Tijuana" : "America/Mexico_City";
  if (p === "AU") return x < 129 ? "Australia/Perth" : x < 141 ? "Australia/Adelaide" : "Australia/Sydney";
  if (p === "ID") return x < 115 ? "Asia/Jakarta" : x < 125 ? "Asia/Makassar" : "Asia/Jayapura";
  if (p === "BR") return x < -60 ? "America/Manaus" : "America/Sao_Paulo";
  return null;
}
function horaLocal(e) {
  const fz = fusoDe(e.pais, e.lon); if (!fz) return "";
  try {
    const h = +new Intl.DateTimeFormat("en-US", { timeZone: fz, hour: "numeric", hourCycle: "h23" }).format(new Date(e.ts || Date.now()));
    const hm = new Intl.DateTimeFormat("pt-BR", { timeZone: fz, hour: "2-digit", minute: "2-digit" }).format(new Date(e.ts || Date.now()));
    return `${hm} ${h < 6 ? "da madrugada" : h < 12 ? "da manhã" : h < 18 ? "da tarde" : "da noite"} lá`;
  } catch (x) { return ""; }
}
// filtro por programa ou país (clique no selo, na bandeira ou no ranking)
let filtro = null;
const combina = (e) => !filtro || (filtro.tipo === "pais" ? (e.pais || "BR").toUpperCase() === filtro.valor : e.tipo === "venda" && programaOuPadrao(e.site) === filtro.valor);
function filtrar(tipo, valor) {
  filtro = filtro && filtro.tipo === tipo && filtro.valor === valor ? null : { tipo, valor };
  const ch = $("filtro");
  if (ch) {
    ch.hidden = !filtro; ch.innerHTML = "";
    if (filtro) {
      if (filtro.tipo === "pais") { const bd = bandeira(filtro.valor); if (bd) ch.append(bd); ch.append(nomePais(filtro.valor)); } else ch.append(filtro.valor);
      const x = document.createElement("span"); x.className = "x"; x.textContent = "✕"; ch.append(x);
    }
  }
  for (const li of $("lista").children) li.hidden = !!filtro && !combina(li._e || {});
  pintarRanks();
  if (filtro && VIDEO()) { const ps = [...document.querySelectorAll("#rodizio > .rz")].filter((p) => !p.hidden), i = ps.indexOf($("ranks")); if (i >= 0) { rzI = i; rodar(0); } } // filtro ligado: mostra os rankings e segura o rodízio
}
const moedas = {};
function moedaURL(pais) {
  const cod = codMoeda(pais);
  if (moedas[cod]) return moedas[cod];
  let sim = "$";
  sim = simbolo(cod);
  const base = COR_MOEDA[cod] || "#3dd6c6", claro = misturar(base, "#ffffff", 0.7), medio = base, escuro = misturar(base, "#000000", 0.38), fundo = misturar(base, "#000000", 0.55), borda = misturar(base, "#000000", 0.75);
  const tam = sim.length <= 1 ? 29 : sim.length === 2 ? 21 : 15, y = sim.length <= 1 ? 39 : sim.length === 2 ? 37.5 : 36;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><radialGradient id="f" cx="34%" cy="28%" r="78%"><stop offset="0" stop-color="${claro}"/><stop offset=".38" stop-color="${medio}"/><stop offset=".8" stop-color="${escuro}"/><stop offset="1" stop-color="${fundo}"/></radialGradient><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${escuro}"/><stop offset="1" stop-color="${borda}"/></linearGradient><radialGradient id="s" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><ellipse cx="32" cy="58" rx="22" ry="4" fill="url(#s)"/><circle cx="32" cy="34" r="26" fill="url(#b)"/><circle cx="32" cy="30" r="26" fill="url(#f)"/><circle cx="32" cy="30" r="20.5" fill="none" stroke="${fundo}" stroke-opacity=".55" stroke-width="2"/><circle cx="32" cy="31" r="20.5" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1.2"/><text x="32" y="${y + 1.5}" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="${tam}" fill="${borda}" opacity=".55">${sim}</text><text x="32" y="${y}" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="${tam}" fill="#fff">${sim}</text><ellipse cx="23" cy="16" rx="10" ry="4.5" fill="#fff" fill-opacity=".5" transform="rotate(-28 23 16)"/></svg>`;
  return (moedas[cod] = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
}
const COR = { clique: new THREE.Color(0xffc83d), venda: new THREE.Color(0x2bff88) };

// ---------- Cena ----------
const canvas = $("cena");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const scene = new THREE.Scene();
// fundo: azul-marinho com o centro um pouco mais claro, como no vídeo de referência
scene.background = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const x = c.getContext("2d"); let g = x.createRadialGradient(540, 512, 0, 512, 512, 760);
  g.addColorStop(0, "#0c2350"); g.addColorStop(0.5, "#061331"); g.addColorStop(1, "#02050d");
  x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
  // nebulosa: manchas azuis bem suaves espalhadas pelo fundo
  for (const [cx, cy, r, cor] of [[250, 290, 430, "rgba(40,95,210,.24)"], [830, 770, 400, "rgba(70,65,190,.18)"], [770, 210, 300, "rgba(20,125,200,.17)"], [170, 830, 330, "rgba(30,75,170,.17)"]]) {
    g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, cor); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
  }
  for (let i = 0; i < 1100; i++) { x.fillStyle = `rgba(200,222,255,${(Math.random() * 0.55).toFixed(2)})`; const s = Math.random() < 0.92 ? 1 : 2; x.fillRect(Math.random() * 1024, Math.random() * 1024, s, s); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const FUNDO_NEB = scene.background;
// modo vídeo: céu quase preto, só estrelas pequenas e bem espalhadas
const FUNDO_CEU = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const x = c.getContext("2d"), g = x.createRadialGradient(560, 520, 0, 512, 512, 780);
  g.addColorStop(0, "#071431"); g.addColorStop(0.45, "#030916"); g.addColorStop(1, "#010205");
  x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(220,232,255,${(0.08 + Math.random() * 0.5).toFixed(2)})`; x.fillRect(Math.random() * 1024, Math.random() * 1024, 1, 1); }
  for (let i = 0; i < 40; i++) { x.fillStyle = "rgba(235,242,255,.85)"; x.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
camera.position.set(0, 0, 4.1);
const base = new THREE.Group(); base.rotation.z = 0.16; scene.add(base); // leve inclinação, como no vídeo
const globo = new THREE.Group();
globo.rotation.order = "XYZ";
base.add(globo);
// lat/lon → ponto na esfera (lat 0, lon 0 fica de frente para a câmera)
const ll = (lat, lon, r = 1) => new THREE.Vector3(
  r * Math.cos(lat * D2R) * Math.sin(lon * D2R), r * Math.sin(lat * D2R), r * Math.cos(lat * D2R) * Math.cos(lon * D2R));

// esfera escura por baixo dos pontos, com borda azul
const esferaU = { vid: { value: 0 } };
globo.add(new THREE.Mesh(new THREE.SphereGeometry(0.995, 96, 96), new THREE.ShaderMaterial({
  uniforms: esferaU,
  vertexShader: "varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }",
  fragmentShader: "uniform float vid; varying vec3 vN; varying vec3 vV; void main(){ float d = max(dot(vN, vV), 0.0); float f = pow(1.0 - d, 3.5); vec3 escuro = mix(vec3(0.012,0.035,0.10), vec3(0.10,0.30,0.85), f); vec3 azul = mix(vec3(0.07,0.26,0.86), vec3(0.42,0.70,1.0), pow(1.0 - d, 2.0)); gl_FragColor = vec4(pow(mix(escuro, azul, vid), vec3(2.2)), 1.0); }",
})));
// brilho da atmosfera em volta
const atmosU = { vid: { value: 0 } };
base.add(new THREE.Mesh(new THREE.SphereGeometry(1.16, 96, 96), new THREE.ShaderMaterial({
  uniforms: atmosU, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: "varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }",
  fragmentShader: "uniform float vid; varying vec3 vN; varying vec3 vV; void main(){ float d = dot(vN, vV); float f = pow(clamp(d + mix(0.42, 0.40, vid), 0.0, 1.0), mix(3.2, 7.0, vid)); gl_FragColor = vec4(pow(mix(vec3(0.20,0.48,1.0), vec3(0.45,0.72,1.0), vid), vec3(2.2)), f*mix(0.55, 0.95, vid)); }",
})));

// estrelas piscando
{
  const n = 3200, pos = new Float32Array(n * 3), fase = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(30 + Math.random() * 20);
    pos.set([v.x, v.y, v.z], i * 3); fase[i] = Math.random() * 6.28;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("fase", new THREE.BufferAttribute(fase, 1));
  var estrelasU = { t: { value: 0 }, px: { value: 1 }, vid: { value: 0 } };
  scene.add(new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: estrelasU, transparent: true, depthWrite: false,
    vertexShader: "attribute float fase; uniform float t; uniform float px; uniform float vid; varying float a; void main(){ a = mix(0.35 + 0.65*abs(sin(t*0.7 + fase)), 0.25 + 0.75*pow(0.5 + 0.5*sin(t*0.35 + fase*3.0), 2.0), vid); gl_PointSize = (1.0 + mod(fase, 1.4)) * px; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: "varying float a; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(pow(vec3(0.75,0.85,1.0), vec3(2.2)), a*a*(1.0 - d*2.0)); }",
  })));
}

// continentes feitos de pontinhos: só onde o mapa é terra
const pontosU = { px: { value: 1 }, t: { value: 0 }, sol: { value: new THREE.Vector3(1, 0, 0) }, ondas: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 1, -99)) }, vid: { value: 0 } };
let ondaI = 0;
function onda(lat, lon, t) { const v = ll(lat, lon).normalize(); pontosU.ondas.value[ondaI++ % 4].set(v.x, v.y, v.z, t); } // onda de luz que corre pela malha a partir da cidade
function solAgora() { // onde o sol está agora: o lado da noite fica mais escuro
  const d = new Date(), doy = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  pontosU.sol.value.copy(ll(decl, -15 * (h - 12))).normalize();
}
solAgora(); setInterval(solAgora, 60000);
await new Promise((ok) => {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = 720; c.height = 360;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0, 720, 360);
    const px = x.getImageData(0, 0, 720, 360).data;
    const terra = (lat, lon) => px[(Math.floor((90 - lat) / 180 * 359) * 720 + Math.floor((lon + 180) / 360 * 719)) * 4] < 128;
    const N = 70000, pos = [], brilho = [], ouro = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2, lat = Math.asin(y) / D2R, lon = ((((i * ouro) / D2R) % 360) + 360) % 360 - 180;
      if (!terra(lat, lon)) continue;
      const v = ll(lat, lon, 1.002); pos.push(v.x, v.y, v.z); brilho.push(0.55 + Math.random() * 0.45);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("brilho", new THREE.Float32BufferAttribute(brilho, 1));
    globo.add(new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: pontosU, transparent: true, depthWrite: false,
      vertexShader: "attribute float brilho; uniform float px; uniform float t; uniform vec3 sol; uniform vec4 ondas[4]; uniform float vid; varying float b; varying float lado; varying float dia; varying float varre; varying float on; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vec3 n = normalize(normalMatrix*position); lado = dot(n, normalize(-mv.xyz)); b = brilho; vec3 pn = normalize(position); dia = dot(pn, sol); float ang = atan(pn.x, pn.z); float sw = mod(t*0.35, 6.2832) - 3.1416; float dif = mod(sw - ang + 12.5664, 6.2832); varre = dif < 1.6 ? exp(-dif*3.0) : 0.0; on = 0.0; for (int i = 0; i < 4; i++) { vec4 o = ondas[i]; float idade = t - o.w; if (idade > 0.0 && idade < 2.6) { float d = acos(clamp(dot(pn, o.xyz), -1.0, 1.0)); on += exp(-pow((d - idade*0.42)/0.03, 2.0)) * (1.0 - idade/2.6); } } gl_PointSize = mix(3.2, 2.4, vid)*px; gl_Position = projectionMatrix*mv; }",
      fragmentShader: "uniform float vid; varying float b; varying float lado; varying float dia; varying float varre; varying float on; void main(){ if (lado < 0.0) discard; vec2 q = abs(gl_PointCoord - 0.5); if (vid > 0.5) { if (length(q) > 0.5) discard; } else if (max(q.x*0.866 + q.y*0.5, q.y) > 0.36) discard; float borda = smoothstep(0.0, 0.35, lado); float luz = smoothstep(-0.12, 0.18, dia); vec3 c = pow(vec3(0.40,0.72,1.0)*b*(0.5+0.5*borda)*(0.42+0.58*luz), vec3(2.2))*1.25; c += vec3(0.3,0.75,1.0)*varre*0.6; c += vec3(1.0,0.82,0.35)*min(on, 1.5)*1.3; c = mix(c, pow(vec3(0.80,0.90,1.0)*b*(0.65+0.35*borda)*(0.6+0.4*luz), vec3(2.2))*1.75, vid); gl_FragColor = vec4(c, 1.0); }",
    })));
    ok();
  };
  img.onerror = ok;
  img.src = "../tex/earth-water.png";
});

// brilhos (pontos acesos), anéis e etiquetas
const GLOW = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.2, "rgba(255,255,255,.75)"); g.addColorStop(0.5, "rgba(255,255,255,.15)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
const acesos = [], aneis = [], mes = new THREE.Group(); globo.add(mes);
function acender(lat, lon, cor, nasce, tam = 0.05, suave = false) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: cor, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  s.position.copy(ll(lat, lon, 1.006)); globo.add(s); acesos.push({ s, nasce, tam, suave });
  while (acesos.length > 900) { const a = acesos.shift(); globo.remove(a.s); a.s.material.dispose(); }
}
const ringGeo = new THREE.RingGeometry(0.86, 1, 96), ringFino = new THREE.RingGeometry(0.955, 1, 96);
function anel(lat, lon, cor, t0, dur, max, fino, forca = 0.9) {
  const m = new THREE.Mesh(fino ? ringFino : ringGeo, new THREE.MeshBasicMaterial({ color: cor, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  const p = ll(lat, lon, 1.004); m.position.copy(p); m.lookAt(p.clone().multiplyScalar(2)); m.visible = false;
  globo.add(m); aneis.push({ m, t0, dur, max, forca });
}
let mesCache = [];
function montarMes(cidades) {
  mesCache = cidades; // cidades com cliques nos últimos 30 dias: brilho azul-claro fraco
  for (const c of [...mes.children]) { mes.remove(c); c.material.dispose(); }
  if (VIDEO()) { // modo vídeo: cada venda do mês fica como um pontinho aceso, como "November orders" no reel
    for (const [la, lo] of (mesInfo ? mesInfo.pontos : [])) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0x2bff88, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.55 }));
      s.position.copy(ll(la + (Math.random() - 0.5) * 0.6, lo + (Math.random() - 0.5) * 0.6, 1.004)); s.userData.k = 0.35; mes.add(s);
    }
    return;
  }
  const max = Math.max(1, ...cidades.map((c) => c.n));
  for (const c of cidades) {
    const k = Math.sqrt(c.n / max);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: VIDEO() ? 0xffc83d : 0x9fd4ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: (VIDEO() ? 0.3 : 0.35) + 0.5 * k }));
    s.position.copy(ll(c.lat, c.lon, 1.004)); s.userData.k = k; mes.add(s);
  }
}
const caixaRot = $("rotulos"), etiquetas = [];
function etiqueta(e, lat, lon, t0) {
  const d = document.createElement("div"); d.className = "etq" + (e.tipo === "venda" ? " venda" : ""); d.style.opacity = "0";
  const c = e.tipo === "venda" ? (e.comissao ?? comissaoDe(e) ?? e.valor) : comissaoDe(e);
  const b = document.createElement("b"), bd = bandeira(e.pais); if (bd) b.append(bd); b.append(onde(e)); d.append(b);
  if (c != null) { const em = document.createElement("em"); em.textContent = (VIDEO() ? "" : "+") + valorLocal(e, c); if (VIDEO()) em.style.color = corMoeda(e.pais); d.append(em); }
  const prog = programa(e); if (prog) { const pg = document.createElement("small"); pg.className = "prog"; pg.textContent = prog; d.append(pg); }
  if (VIDEO() && e.tipo === "venda" && (e.pais || "BR").toUpperCase() !== "BR") { const hl = horaLocal(e); if (hl) { const sm = document.createElement("small"); sm.className = "hl"; sm.textContent = "🕒 " + hl; d.append(sm); } }
  if (VIDEO()) for (const x of etiquetas) x.t0 = Math.min(x.t0, t0 - 4.05); // a anterior sai antes: nunca duas etiquetas juntas
  caixaRot.append(d); etiquetas.push({ d, p: ll(lat, lon, 1.006), t0, lat, lon });
}

// arcos de luz: cada evento "voa" de São Paulo até a cidade de quem clicou
const ORIGEM = { lat: -23.55, lon: -46.63 }, arcos = [];
// cidade do dono (⚙ Ajustes > Minha cidade): o cometa de cada venda chega nela, marcada com um brilho fixo
let casa = null;
function cidadeDoDono(c) {
  const ok = c && isFinite(c.lat) && isFinite(c.lon);
  Object.assign(ORIGEM, ok ? { lat: +c.lat, lon: +c.lon } : { lat: -23.55, lon: -46.63 });
  if (!ok) { if (casa) casa.visible = false; return; }
  if (!casa) { casa = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xdff3ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.85 })); casa.scale.set(0.05, 0.05, 1); globo.add(casa); }
  casa.visible = true; casa.position.copy(ll(ORIGEM.lat, ORIGEM.lon, 1.004));
}
function arco(lat, lon, cor, t0, dur, volta = false) {
  const cometa = VIDEO(); // venda: um cometa sai da cidade e voa até o dono, sem deixar risco parado no globo
  if (cometa && !volta) return;
  let a = ll(ORIGEM.lat, ORIGEM.lon).normalize(), b = ll(lat, lon).normalize(); if (volta) [a, b] = [b, a]; // volta: da cidade até o Brasil
  const ang = a.angleTo(b);
  if (ang < 0.015 || dur < 0.2) return;
  const alt = cometa ? 0.11 + 0.3 * (ang / Math.PI) : 0.04 + 0.32 * (ang / Math.PI), pts = [];
  if (cometa) dur = Math.min(dur, 1.5 + ang * 0.45); // perto: voo mais curto
  for (let i = 0; i <= 48; i++) { const u = i / 48; pts.push(a.clone().lerp(b, u).normalize().multiplyScalar(1.004 + alt * Math.sin(Math.PI * u))); }
  const curva = new THREE.CatmullRomCurve3(pts);
  const frag = cometa
    // cometa: só a cauda perto da cabeça aparece, afinando e sumindo atrás dela
    ? "uniform vec3 cor; uniform float p; uniform float f; varying float u; void main(){ if (u > p) discard; float c = smoothstep(p - 0.36, p, u); c = c*c; gl_FragColor = vec4(mix(cor, vec3(1.0), c*0.75)*(1.0 + 1.6*c), c*f); }"
    : "uniform vec3 cor; uniform float p; uniform float f; varying float u; void main(){ if (u > p) discard; float cauda = smoothstep(p - 0.28, p, u); gl_FragColor = vec4(cor*(1.0 + 2.2*cauda), (0.22 + 0.78*cauda)*f); }";
  const m = new THREE.Mesh(new THREE.TubeGeometry(curva, 128, cometa ? 0.0075 : 0.0032, 8), new THREE.ShaderMaterial({
    uniforms: { cor: { value: cor.clone() }, p: { value: 0 }, f: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: "varying float u; void main(){ u = uv.x; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: frag,
  }));
  const cabeca = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: cometa ? 0xffffff : cor, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  cabeca.scale.set(cometa ? 0.11 : 0.065, cometa ? 0.11 : 0.065, 1);
  let halo = null;
  if (cometa) { halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: cor, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.7 })); halo.scale.set(0.26, 0.26, 1); globo.add(halo); }
  globo.add(m, cabeca); arcos.push({ m, cabeca, halo, curva, t0, dur, cometa, cor: cor.clone(), chegou: false });
}
// fogos: faíscas subindo da cidade numa venda grande
const faiscas = [];
function fogos(lat, lon, t0) {
  if (REDUZIR) return;
  const n = 110, pos = new Float32Array(n * 3), cores = new Float32Array(n * 3), vel = [], p0 = ll(lat, lon, 1.01), nrm = p0.clone().normalize();
  for (let i = 0; i < n; i++) {
    pos.set([p0.x, p0.y, p0.z], i * 3);
    vel.push(nrm.clone().multiplyScalar(0.3 + Math.random() * 0.4).add(new THREE.Vector3().randomDirection().multiplyScalar(0.2)));
    const c = Math.random() < 0.6 ? COR.venda : COR.clique; cores.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(cores, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.024, map: GLOW, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  globo.add(m); faiscas.push({ m, vel, nrm, t0 });
}
// colunas de luz: uma por cidade, mais alta quanto mais comissão (ou cliques) a cidade fez hoje
const colGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true); colGeo.translate(0, 0.5, 0);
const colunas = new Map(), CIMA = new THREE.Vector3(0, 1, 0);
function colunaPor(cidade, uf, lat, lon) {
  const k = cidade ? `${cidade}|${uf || ""}` : `${lat.toFixed(1)}|${lon.toFixed(1)}`;
  let c = colunas.get(k);
  if (!c) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { cor: { value: COR.clique.clone() } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: "varying float y; void main(){ y = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "uniform vec3 cor; varying float y; void main(){ gl_FragColor = vec4(cor*1.5, pow(1.0 - y, 1.5)*0.85); }",
    });
    const m = new THREE.Mesh(colGeo, mat), p = ll(lat, lon, 1.003);
    m.position.copy(p); m.quaternion.setFromUnitVectors(CIMA, p.clone().normalize()); m.scale.set(0.0055, 1e-4, 0.0055); m.visible = false;
    globo.add(m);
    c = { m, cidade, uf, n: 0, c: 0, vn: 0, vc: 0, sn: 0, sc: 0, r: 0, h: 0 }; colunas.set(k, c);
  }
  return c;
}
const pontosDe = (venda, c) => (nums.temPct ? (c || 0) : venda ? 3 : 1);
const pontosCol = (c) => (replay ? c.r : nums.temPct ? c.c + c.vc : c.n + c.vn * 3);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.45, 0.32);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let W = 1, H = 1, largo = true, alvoZ = 4.05, mergulho = null, INTRO0 = 1e9;
function ajustar() {
  W = innerWidth; H = innerHeight; largo = W > 900;
  const pr = Math.min(devicePixelRatio || 1, 1.5); // mais leve: anima sem travar
  renderer.setPixelRatio(pr); renderer.setSize(W, H, false);
  composer.setPixelRatio(pr); composer.setSize(W, H);
  camera.aspect = W / H; camera.updateProjectionMatrix();
  // globo maior em telas grandes, um pouco mais longe no celular
  const cabe = 2.45 / (2 * Math.tan(16 * D2R) * camera.aspect); // no celular, o globo cabe na largura
  alvoZ = largo ? (VIDEO() ? 3.4 : 4.05) : VIDEO() ? Math.max(3.7, cabe * 0.84) : Math.max(4.3, cabe * 0.95); camera.position.z = alvoZ;
  pontosU.px.value = pr * (largo ? Math.min(1.25, H / 760) : 0.9); estrelasU.px.value = pr;
  scene.background = VIDEO() ? FUNDO_CEU : FUNDO_NEB; bloom.strength = VIDEO() ? 0.32 : 0.55; bloom.threshold = VIDEO() ? 0.4 : 0.32;
}
addEventListener("resize", ajustar); ajustar();

// ---------- Movimento: gira devagar perto do Brasil; a cada evento, vira suave até a cidade ----------
const CASA = { lat: -14, lon: -52 }, OLHAR = 13, GIRO = 6; // GIRO: graus por segundo no modo vídeo (uma volta por minuto)
// a cidade está de frente para a câmera (e vai continuar visível por alguns segundos)?
const deFrente = (lon) => { const d = ((lon - vista.lon + 540) % 360) - 180; return d > -62 && d < 18; };
let vista = { ...CASA }, giro = null, quieto = 0;
function virarPara(lat, lon, dur) {
  let dl = lon - vista.lon; dl = ((dl + 540) % 360) - 180;
  giro = { de: { ...vista }, para: { lat: clamp(lat, -50, 50), lon: vista.lon + dl }, t0: performance.now() / 1000, dur: REDUZIR ? 0.01 : dur };
}

// ---------- Som: um "cha-ching" por venda e um toque leve por clique ----------
function paraWav(dados, ganho) {
  const sr = 44100, n = dados.length; let pico = 0; for (const v of dados) pico = Math.max(pico, Math.abs(v)); pico = pico || 1;
  const buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf), txt = (o, s) => [...s].forEach((c, k) => d.setUint8(o + k, c.charCodeAt(0)));
  txt(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); txt(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); txt(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.round((dados[i] / pico) * ganho * 32767), true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
function chaChing(grande) {
  const sr = 44100, n = Math.floor(sr * (grande ? 2.2 : 1.5)), x = new Float32Array(n);
  const sino = (t0, parc, amp, dec) => { const i0 = Math.floor(t0 * sr);
    for (let i = i0; i < n; i++) { const t = (i - i0) / sr, env = Math.min(1, t / 0.002) * Math.exp(-t * dec);
      for (const [f, a] of parc) x[i] += amp * a * env * Math.sin(2 * Math.PI * f * t); } };
  const ruido = (t0, dur, amp) => { const i0 = Math.floor(t0 * sr); let lp = 0;
    for (let i = i0; i < Math.min(n, i0 + dur * sr); i++) { const t = (i - i0) / sr; lp += 0.5 * ((Math.random() * 2 - 1) - lp); x[i] += amp * ((Math.random() * 2 - 1) - lp) * Math.exp(-t * 60); } };
  ruido(0, 0.06, 0.5);                                              // "cha": a gaveta batendo
  sino(0, [[1850, 0.5], [2730, 0.35], [4120, 0.2]], 0.45, 22);
  ruido(0.11, 0.05, 0.35);
  sino(0.11, [[2637, 1], [3951, 0.55], [5274, 0.35], [7040, 0.15]], 0.8, 3.2); // "ching": o sininho
  if (grande) { // venda maior: mais dois brilhos subindo
    sino(0.3, [[3136, 1], [4699, 0.4], [6272, 0.2]], 0.55, 3);
    sino(0.46, [[3951, 1], [5920, 0.35], [7902, 0.15]], 0.5, 2.6);
  }
  return paraWav(x, 0.9);
}
function toque() {
  const sr = 44100, n = Math.floor(sr * 0.5), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / sr; x[i] = Math.min(1, t / 0.003) * Math.exp(-t * 9) * (Math.sin(2 * Math.PI * 1568 * t) + 0.3 * Math.sin(2 * Math.PI * 3136 * t)); }
  return paraWav(x, 0.35);
}
// plim de moeda quando o cometa chega: curto e baixinho, gerado aqui (nenhum arquivo de som)
function plim() {
  const sr = 44100, n = Math.floor(sr * 0.5), x = new Float32Array(n);
  const nota = (t0, f, amp) => { const i0 = Math.floor(t0 * sr);
    for (let i = i0; i < n; i++) { const t = (i - i0) / sr, env = Math.min(1, t / 0.0015) * Math.exp(-t * 9);
      x[i] += amp * env * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 14)); } };
  nota(0, 2637, 0.7); nota(0.065, 3520, 1);
  return paraWav(x, 0.5);
}
function fanfarra() { // meta batida: quatro notas subindo
  const sr = 44100, n = Math.floor(sr * 2.4), x = new Float32Array(n);
  [[523.25, 0], [659.25, 0.14], [783.99, 0.28], [1046.5, 0.42], [1318.5, 0.42]].forEach(([f, t0]) => {
    const i0 = Math.floor(t0 * sr);
    for (let i = i0; i < n; i++) { const t = (i - i0) / sr, env = Math.min(1, t / 0.006) * Math.exp(-t * (t0 > 0.4 ? 2 : 5));
      x[i] += env * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2 * t) + 0.15 * Math.sin(2 * Math.PI * f * 3 * t)); }
  });
  return paraWav(x, 0.85);
}
// sons de clique e de venda: o pacote de 5 sons gerados aqui mesmo (bônus)
const SONS = { venda: new Audio(), vendaGrande: new Audio(), sinos: new Audio(chaChing(true)), clique: new Audio(), festa: new Audio(fanfarra()) };
// bônus: pacote com 5 sons (o mesmo do ⚙ Ajustes > Sons deste aparelho). "sala" = os sons padrão da Sala
function wavPacote(notas, dur) {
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
  const txt = (o, x) => [...x].forEach((c, k) => d.setUint8(o + k, c.charCodeAt(0)));
  txt(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); txt(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true);
  d.setUint16(22, 1, true); d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  txt(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.round((dados[i] / pico) * 0.92 * 32767), true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
const PACOTE = {
  brilho: [[[1318.5, 0, 1], [1975.5, 0.12, 0.9]], 1.1],
  conquista: [[[1046.5, 0, 0.8], [1318.5, 0.1, 0.85], [1568, 0.2, 0.9], [2093, 0.32, 1]], 1.5],
  sino: [[[880, 0, 1], [1318.5, 0.02, 0.45], [1760, 0.04, 0.3]], 2.2],
  moedas: [[[2637, 0, 1], [3136, 0.07, 0.8], [2637, 0.14, 0.7], [3520, 0.21, 0.95]], 1.0],
  caixa: [[[1568, 0, 0.55], [2093, 0.05, 0.65], [4186, 0.19, 1], [3136, 0.27, 0.8], [4186, 0.35, 0.6]], 1.4],
};
function aplicarSonsEscolhidos() {
  const esc = (tipo, padrao) => { const k = localStorage.getItem("som-" + tipo); return new Audio(wavPacote(...PACOTE[PACOTE[k] ? k : padrao])); };
  SONS.clique = esc("clique", "brilho"); SONS.clique.volume = 0.45;
  SONS.venda = esc("venda", "conquista"); SONS.vendaGrande = esc("venda", "conquista");
}
aplicarSonsEscolhidos();
SONS.moeda = new Audio(plim()); SONS.moeda.volume = 0.3; // bem abaixo do ka-ching
addEventListener("storage", (ev) => { if (ev.key === "som-clique" || ev.key === "som-venda") { aplicarSonsEscolhidos(); liberado = false; liberar(false); } });
let somLigado = localStorage.getItem("sala-som") === "1", liberado = false;
function pintarSom() { $("b-som").innerHTML = somLigado ? (liberado ? '<span class="longo">🔊 Som</span><span class="curto">🔊</span>' : '<span class="longo">🔊 Toque para ativar</span><span class="curto">🔊</span>') : '<span class="longo">🔇 Som</span><span class="curto">🔇</span>'; $("b-som").classList.toggle("on", somLigado && liberado); }
async function liberar(teste) {
  try {
    for (const a of Object.values(SONS)) { if (teste && a === SONS.venda) continue; a.muted = true; await a.play(); a.pause(); a.currentTime = 0; a.muted = false; }
    if (teste) { SONS.venda.currentTime = 0; await SONS.venda.play(); }
    liberado = true;
  } catch (e) { liberado = false; }
  pintarSom();
}
$("b-som").addEventListener("click", () => {
  if (somLigado && liberado) { somLigado = false; localStorage.setItem("sala-som", "0"); pintarSom(); return; }
  somLigado = true; localStorage.setItem("sala-som", "1"); liberar(true);
});
document.addEventListener("pointerdown", () => { if (somLigado && !liberado) liberar(false); });
pintarSom();
// trilha ambiente: desligada neste modelo (sem música licenciada)
const trilha = new Audio(); trilha.loop = true; trilha.preload = "none";
const volT = () => (VIDEO() ? 0.5 : 0.16); trilha.volume = volT();
let trilhaOn = false;
const pintarTrilha = () => { $("b-trilha").classList.toggle("on", !trilha.paused); $("b-trilha").setAttribute("aria-pressed", String(!trilha.paused)); };
trilha.addEventListener("play", pintarTrilha); trilha.addEventListener("pause", pintarTrilha);
$("b-trilha").addEventListener("click", () => {
  trilhaOn = trilha.paused; localStorage.setItem("sala-trilha", trilhaOn ? "1" : "0");
  if (trilhaOn) trilha.play().catch(() => {}); else trilha.pause();
});
document.addEventListener("pointerdown", (ev) => { if (trilhaOn && trilha.paused && !ev.target.closest("#b-trilha")) trilha.play().catch(() => {}); });
// voz de locutor (voz do próprio navegador, em português)
// a voz do locutor foi removida a pedido; falar() ficou vazia para não quebrar quem chama
function falar() {}
if ("speechSynthesis" in window) speechSynthesis.cancel(); localStorage.removeItem("sala-voz");
let tocar = function (k) { if (!somLigado || !liberado || !SONS[k]) return; const a = SONS[k]; a.currentTime = 0; a.play().catch(() => {}); }
// venda grande: o mesmo ka-ching e, logo depois, sininhos a mais
const tocarBase = tocar;
tocar = (k) => { if (!trilha.paused && k !== "clique") { trilha.volume = volT() * 0.35; setTimeout(() => (trilha.volume = volT()), 1800); } tocarBase(k); if (k === "vendaGrande") setTimeout(() => { SONS.sinos.volume = 0.6; tocarBase("sinos"); }, 380); };

// ---------- Números ----------
let pctComissao = 0, pctCategorias = {}, meta = 0;
const comissaoDe = (e) => { const p = (e.categoria && pctCategorias[e.categoria]) || pctComissao; return p && e.valor != null ? Math.round(e.valor * p) / 100 : null; };
const nums = { temPct: false, comissao: 0, comVendas: 0, cliques: 0, vendas: 0, valor: 0, porHora: Array(24).fill(0), porData: [], ontem: null, produtos: new Map(), porHoraAntes: null };
const simulado = { comissao: 0, cliques: 0, valor: 0, porHora: Array(24).fill(0), produtos: new Map() };
let replay = null; // "Simular clique" não grava: soma só nesta tela
const barras = [];
for (let i = 0; i < 30; i++) { const b = document.createElement("i"); b.style.transitionDelay = `${i * 22}ms`; $("barras").append(b); barras.push(b); }
const diaDe = (i) => new Date(Date.now() - (29 - i) * 86400000).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
$("eixo-ini").textContent = diaDe(0);

// número que gira: cada algarismo é uma fita de 0 a 9 que rola até o valor novo
let formaAtual = "";
function odometro(texto) {
  const el = $("num"), forma = texto.replace(/\d/g, "0");
  el.setAttribute("aria-label", texto);
  if (forma !== formaAtual) { // mudou o formato (ex.: ganhou uma casa): monta de novo, começando do zero
    formaAtual = forma; el.textContent = "";
    for (const ch of texto) {
      if (/\d/.test(ch)) {
        const d = document.createElement("span"), f = document.createElement("span");
        d.className = "dig"; f.className = "fita";
        for (let k = 0; k <= 9; k++) { const n = document.createElement("span"); n.textContent = k; f.append(n); }
        d.append(f); el.append(d);
      } else { const x = document.createElement("span"); x.className = "fixo"; x.textContent = ch === " " ? " " : ch; el.append(x); }
    }
    void el.offsetWidth;
  }
  const fitas = el.querySelectorAll(".fita"), digs = texto.replace(/\D/g, "");
  fitas.forEach((f, i) => { f.style.transitionDelay = `${(fitas.length - 1 - i) * 60}ms`; f.style.transform = `translateY(${-Number(digs[i])}em)`; });
}
// modo vídeo: o número conta suave até o valor novo, sem fitas rolando
let mostrado = 0, contaAnim = null;
function contar(alvo, txt) {
  const el = $("num"); formaAtual = ""; el.setAttribute("aria-label", txt(alvo));
  if (REDUZIR) { mostrado = alvo; el.textContent = txt(alvo); return; }
  const de = mostrado, t0 = performance.now(), dur = Math.abs(alvo - de) > 0 ? 1100 : 0;
  cancelAnimationFrame(contaAnim);
  const passo = (agora) => {
    const k = dur ? Math.min(1, (agora - t0) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
    mostrado = de + (alvo - de) * e; el.textContent = txt(mostrado);
    if (k < 1) contaAnim = requestAnimationFrame(passo); else mostrado = alvo;
  };
  contaAnim = requestAnimationFrame(passo);
}
// o total do dia = comissão possível dos cliques + comissão de cada venda confirmada
const totalDia = () => Math.round((nums.comissao + nums.comVendas) * 100) / 100;
// modo vídeo, como no reel: o número grande é o total do mês (até ontem, do servidor, + o que chega hoje ao vivo)
let mesInfo = null;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMes = (desloca = 0) => MESES[(new Date().getMonth() + 12 + desloca) % 12];
const totalMes = () => Math.round(((mesInfo ? mesInfo.antesHoje.comissao : 0) + totalDia()) * 100) / 100;
// modo vídeo separa o dinheiro de verdade (vendas confirmadas) da estimativa (comissão possível dos cliques em Comprar)
const r2 = (v) => Math.round(v * 100) / 100;
const confDia = () => r2(nums.comVendas), possDia = () => r2(nums.comissao);
const confMes = () => r2((mesInfo ? mesInfo.antesHoje.comVendas || 0 : 0) + nums.comVendas);
const possMes = () => r2((mesInfo ? mesInfo.antesHoje.comCliques || 0 : 0) + nums.comissao);
function pintarMes() {
  if (!VIDEO()) return;
  $("num-g").textContent = `${Math.floor((confMes() / metaMes) * 100)}%`;
  $("rot-total").textContent = document.body.classList.contains("gravando") ? `META DE ${nomeMes().toUpperCase()} · ATINGIDA` : nums.temPct ? `COMISSÃO CONFIRMADA · ${nomeMes().toUpperCase()}${moedaTotal !== "BRL" ? " · EM " + (moedaTotal === "USD" ? "US$" : "€") : ""}` : `CLIQUES EM COMPRAR · ${nomeMes().toUpperCase()}`;
  const vs = $("vs"), ant = mesInfo && mesInfo.anterior.comVendas;
  vs.hidden = !ant || !nums.temPct;
  if (ant && nums.temPct) { const d = Math.round((confMes() / ant - 1) * 100); vs.textContent = `${d >= 0 ? "↑" : "↓"} ${Math.abs(d)}% vs o mesmo período de ${nomeMes(-1)}`; vs.className = d >= 0 ? "sobe" : "desce"; }
  const nV = (mesInfo ? mesInfo.antesHoje.vendas : 0) + nums.vendas, cV = (mesInfo ? mesInfo.antesHoje.comVendas : 0) + nums.comVendas;
  $("c-vmes").textContent = inteiro(nV); $("c-cmv").textContent = nV ? dinheiro(cV / nV) : "—";
  $("r-vmes").textContent = `VENDAS · ${nomeMes().toUpperCase()}`;
  $("ontem").innerHTML = nums.temPct ? `Hoje: <b>${dinheiro(confDia())}</b> confirmados${nums.ontem ? ` · ontem <b>${dinheiro(nums.ontem.comissaoVendas || 0)}</b>` : ""}` : `Hoje: <b>${inteiro(nums.cliques)} cliques</b>`;
  const ps = $("possivel"), pm = possMes();
  ps.hidden = !nums.temPct || !(pm > 0);
  if (!ps.hidden) ps.innerHTML = `⏳ + <b>${dinheiro(pm)}</b> possíveis dos cliques <span>· estimativa</span>`;
}
// rankings do mês por programa e por país: o servidor manda até a última leitura; o que chega depois soma aqui
let rankExtra = [];
// vendas de hoje por produto (campeão do dia) e países de hoje (fechamento): o servidor manda; o que chega ao vivo soma aqui
let campeoes = new Map(), paisesHoje = new Set();
function hojeDoServidor(vd) {
  campeoes = new Map(); paisesHoje = new Set();
  for (const v of vd) {
    const c = v.comissao ?? comissaoDe(v) ?? v.valor ?? 0, x = campeoes.get(v.produto || "Produto") || { n: 0, c: 0 };
    x.n++; x.c += c; campeoes.set(v.produto || "Produto", x); paisesHoje.add((v.pais || "BR").toUpperCase());
  }
  pintarCampeao();
}
const UFS = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais",
  PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };
function rankAoVivo(e, c) {
  if (e.tipo !== "venda") return;
  const x = campeoes.get(e.produto || "Produto") || { n: 0, c: 0 }; x.n++; x.c += c || 0; campeoes.set(e.produto || "Produto", x);
  paisesHoje.add((e.pais || "BR").toUpperCase()); pintarCampeao();
  if (!c) return; rankExtra.push([e.site || "", (e.pais || "BR").toUpperCase(), c, e.origem || "", (e.uf || "").toUpperCase()]); pintarRanks();
}
function pintarCampeao() {
  const el = $("campeao"); if (!el) return;
  const top = [...campeoes.entries()].sort((a, b) => b[1].c - a[1].c)[0];
  el.hidden = !top; if (!top) return;
  const [prod, x] = top;
  if (el.dataset.p !== prod) {
    el.dataset.p = prod; const f = $("cp-foto"); f.innerHTML = ""; const img = fotoEl(prod, "🏆"); if (img) f.append(img); else f.textContent = "🏆";
    $("cp-nome").textContent = prod;
  }
  $("cp-n").textContent = `${x.n} ${x.n === 1 ? "venda" : "vendas"} · ${dinheiro(Math.round(x.c * 100) / 100)}`;
}
// top canais: de onde vieram as vendas do mês (Instagram, TikTok...) + horário de pico
function pintarCanais() {
  const el = $("rz-canais"); if (!el || !VIDEO()) return;
  const m = new Map(), soma = (k, c) => m.set(k, (m.get(k) || 0) + c);
  if (mesInfo && mesInfo.porOrigem) for (const [o, c] of Object.entries(mesInfo.porOrigem)) soma(o, c);
  for (const [, , c, o] of rankExtra) soma(o || "", c);
  const top = [...m.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).slice(0, 5), max = top.length ? top[0][1] : 1;
  el.hidden = !top.length; $("rz-mes").textContent = nomeMes().toUpperCase(); const ol = $("rk-canal"); ol.innerHTML = "";
  for (const [o, c] of top) {
    const li = document.createElement("li"), nm = document.createElement("span"); nm.className = "nm";
    const ic = iconeRede(o); if (ic) nm.append(ic); nm.append(ICONES[o] ? ICONES[o][0] : o ? o[0].toUpperCase() + o.slice(1) : "Direto / outros");
    const vl = document.createElement("b"); vl.textContent = dinheiro(Math.round(c * 100) / 100);
    const br = document.createElement("i"); br.style.width = Math.max(4, (c / max) * 100) + "%";
    const cv = mesInfo && mesInfo.convOrigem && mesInfo.convOrigem[o], cx = document.createElement("small"); cx.className = "cv";
    if (cv && cv[0] >= 10 && cv[1] <= cv[0]) { cx.textContent = pctTxt(cv[1] / cv[0]) + " conv."; cx.title = `${cv[1]} ${cv[1] === 1 ? "venda" : "vendas"} em ${inteiro(cv[0])} cliques em Comprar`; }
    li.append(nm, cx, vl, br); ol.append(li);
  }
  const pc = mesInfo && mesInfo.pico, pe = $("pico");
  if (pc && pc.n >= 5) {
    let best = 0, h0 = 0; for (let h = 0; h < 24; h++) { const v = pc.horas[h] + pc.horas[(h + 1) % 24]; if (v > best) { best = v; h0 = h; } }
    pe.innerHTML = `⏰ Suas vendas acontecem mais entre <b>${h0}h e ${(h0 + 2) % 24}h</b>`; pe.hidden = false;
  } else pe.hidden = true;
}
const pctTxt = (x) => (x * 100).toLocaleString("pt-BR", { maximumFractionDigits: x < 0.1 ? 1 : 0 }) + "%";
// situação das comissões do mês: paga, aprovada, pendente, cancelada (vem dos relatórios importados)
const SIT = [["paga", "💰 Paga", "#2bff88"], ["aprovada", "✓ Aprovada", "#4da3ff"], ["pendente", "⏳ Pendente", "#b9c6dc"], ["cancelada", "✕ Cancelada", "#ff9a8a"]];
function pintarSituacao() {
  const el = $("rz-sit"); if (!el) return;
  const st = (mesInfo && mesInfo.situacao) || {}, tem = SIT.some(([k]) => st[k]);
  el.hidden = !tem; if (!tem) return;
  $("sit-mes").textContent = nomeMes().toUpperCase();
  const total = SIT.reduce((a, [k]) => a + (st[k] ? st[k][1] : 0), 0) || 1, ul = $("sit-l"), barra = $("sit-b");
  ul.innerHTML = ""; barra.innerHTML = "";
  for (const [k, nome, cor] of SIT) {
    if (!st[k]) continue;
    const li = document.createElement("li"); li.className = "s-" + k;
    li.innerHTML = `<span>${nome} <small>${st[k][0]}</small></span><b>${dinheiro(st[k][1])}</b>`; ul.append(li);
    const p = document.createElement("i"); p.style.flex = String(st[k][1] / total); p.style.background = cor; p.title = `${nome}: ${dinheiro(st[k][1])}`; barra.append(p);
  }
  const ar = mesInfo.aReceber || [0, 0];
  $("sit-rec").innerHTML = ar[1] > 0 ? `A receber, de qualquer mês: <b>${dinheiro(ar[1])}</b> em ${ar[0]} ${ar[0] === 1 ? "venda" : "vendas"}` : "";
  const pv = previsaoPagamentos().slice(0, 3), agora = Date.now();
  $("sit-prev").innerHTML = pv.length ? `<div class="rot">PRÓXIMOS PAGAMENTOS · ESTIMATIVA</div>` + pv.map((x) => `<span title="${x.n} ${x.n === 1 ? "venda" : "vendas"} · prazo aproximado: confira no painel do programa">📅 ${x.prog} · ${x.quando < agora ? "já deveria ter caído" : "~" + mesAno(x.quando)}<b>${dinheiro(r2(x.c))}</b></span>`).join("") : "";
}
// previsão de pagamento (estimativa): Amazon paga ~60 dias depois do fim do mês da venda; os outros, ~60 dias depois da venda
const PRAZO_PAGAMENTO = { Amazon: (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + 3, 0).getTime(); } };
const prazoPadrao = (t) => t + 60 * 86400000;
function previsaoPagamentos() {
  const g = new Map();
  for (const [si, t, c] of (mesInfo && mesInfo.receber) || []) {
    const prog = programaOuPadrao(si), quando = (PRAZO_PAGAMENTO[prog] || prazoPadrao)(t), d = new Date(quando), k = `${prog}|${d.getFullYear()}-${d.getMonth()}`;
    const x = g.get(k) || { prog, quando, c: 0, n: 0 }; x.c += c || 0; x.n++; x.quando = Math.max(x.quando, quando); g.set(k, x);
  }
  return [...g.values()].sort((a, b) => a.quando - b.quando);
}
const mesAno = (t) => new Date(t).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(".", "").replace(" de ", "/");
// mês atual × mês passado, acumulado dia a dia
function pintarComparativo() {
  const el = $("rz-comp"); if (!el || !mesInfo) return;
  const dias = mesInfo.dias || {}, hj = new Date(), ini = new Date(hj.getFullYear(), hj.getMonth() - 1, 1), nAnt = new Date(hj.getFullYear(), hj.getMonth(), 0).getDate(), nAt = diasNoMes();
  const chave = (d) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const ant = [], at = []; let a = 0, b = 0;
  for (let d = 1; d <= nAnt; d++) { a += dias[chave(new Date(ini.getFullYear(), ini.getMonth(), d))] || 0; ant.push(a); }
  for (let d = 1; d <= hj.getDate(); d++) { b += d === hj.getDate() ? confDia() : dias[chave(new Date(hj.getFullYear(), hj.getMonth(), d))] || 0; at.push(b); }
  el.hidden = !(a > 0); if (el.hidden) return;
  const W = 260, H = 96, n = Math.max(nAnt, nAt), max = Math.max(a, b, 1), x = (i) => 4 + (i / (n - 1)) * (W - 8), y = (v) => H - 4 - (v / max) * (H - 12);
  const linha = (arr) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const iH = hj.getDate() - 1, antHoje = ant[Math.min(iH, ant.length - 1)], dif = antHoje > 0 ? Math.round((b / antHoje - 1) * 100) : null;
  $("cmp-t").textContent = `${nomeMes().toUpperCase()} × ${nomeMes(-1).toUpperCase()} · ACUMULADO`;
  $("cmp-svg").innerHTML = `<path d="${linha(ant)}" fill="none" stroke="rgba(200,215,240,.45)" stroke-width="2" stroke-linejoin="round"/>
    <line x1="${x(iH)}" x2="${x(iH)}" y1="6" y2="${H - 4}" stroke="rgba(255,255,255,.18)" stroke-dasharray="2 3"/>
    <path d="${linha(at)}" fill="none" stroke="#2bff88" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(iH)}" cy="${y(b)}" r="3.5" fill="#2bff88" stroke="#07101c" stroke-width="2"><title>Hoje: ${dinheiro(r2(b))}</title></circle>
    <circle cx="${x(iH)}" cy="${y(antHoje)}" r="3" fill="rgba(200,215,240,.8)" stroke="#07101c" stroke-width="2"><title>${nomeMes(-1)} até o dia ${hj.getDate()}: ${dinheiro(r2(antHoje))}</title></circle>`;
  $("cmp-leg").innerHTML = `<span class="l-at">${nomeMes()} até hoje <b>${dinheiro(r2(b))}</b></span><span class="l-ant">${nomeMes(-1)} até o dia ${hj.getDate()} <b>${dinheiro(r2(antHoje))}</b></span>` +
    (dif != null ? `<span class="${dif >= 0 ? "sobe" : "desce"}">${dif >= 0 ? "↑" : "↓"} ${Math.abs(dif)}% no mesmo ponto do mês</span>` : "");
}
// modo gravação: esconde os valores em reais (para gravar o painel para o Instagram); mostra só porcentagens
function alternarGravacao(silencio) {
  const on = document.body.classList.toggle("gravando");
  $("b-grav").setAttribute("aria-pressed", String(on)); pintarMes();
  if (silencio === true) return;
  avisoTela(on ? "🎥 Modo gravação: valores escondidos. Aperte G para voltar." : "🎥 Modo gravação desligado: valores à mostra.");
}
// roteiro automático (~1 minuto) para gravar a tela da aula: tela cheia, valores escondidos, passeia por todos os painéis
let roteiro = null;
function pararRoteiro() {
  if (!roteiro) return;
  roteiro.ts.forEach(clearTimeout);
  if (!roteiro.gravava && document.body.classList.contains("gravando")) alternarGravacao(true);
  if (filtro && roteiro.filtrou) filtrar(filtro.tipo, filtro.valor);
  rzPausa = false; $("b-rot").setAttribute("aria-pressed", "false"); roteiro = null;
}
async function rodarRoteiro() {
  if (!VIDEO()) return;
  if (roteiro) { pararRoteiro(); return; }
  roteiro = { ts: [], gravava: document.body.classList.contains("gravando"), filtrou: false, eraTV: document.body.classList.contains("tv") };
  $("b-rot").setAttribute("aria-pressed", "true");
  if (!roteiro.gravava) alternarGravacao(true);
  if (filtro) filtrar(filtro.tipo, filtro.valor);
  try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); } catch (e) {}
  document.body.classList.add("tv", "semcursor"); ajustar(); manterAcesa();
  rzPausa = true;
  const ps = [...document.querySelectorAll("#rodizio > .rz")].filter((p) => !p.hidden);
  let t = 6000; // 6 s só com o globo, o número e as metas
  const vai = (ms, fn) => roteiro.ts.push(setTimeout(fn, ms));
  ps.forEach((p, i) => { vai(t, () => { rzI = i; rodar(0); }); t += 7000; });
  const temBR = mesInfo && mesInfo.porUF && Object.keys(mesInfo.porUF).length;
  if (temBR) { // Brasil por estado
    vai(t, () => { const i = ps.indexOf($("ranks")); if (i >= 0) { rzI = i; rodar(0); } roteiro.filtrou = true; filtrar("pais", "BR"); });
    t += 7000; vai(t, () => { if (filtro) filtrar(filtro.tipo, filtro.valor); roteiro.filtrou = false; });
  }
  vai(t + 4000, () => {
    const eraTV = roteiro && roteiro.eraTV; pararRoteiro();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (!eraTV) { document.body.classList.remove("tv", "semcursor"); soltarTela(); ajustar(); }
  });
}
// ⚙ Ajustes: as ferramentas do painel (importar vendas, avisos no celular, metas, links) numa gaveta, sem sair da Sala
let cfgMudou = false;
function abrirAjustes(ir) {
  const q = $("cfg-quadro");
  if (!q.src || ir) q.src = "/painel/?embed=1" + (ir ? "&ir=" + ir : "");
  $("cfg").hidden = $("cfg-fundo").hidden = false; $("cfg-fechar").focus();
}
function fecharAjustes() {
  if ($("cfg").hidden) return;
  $("cfg").hidden = $("cfg-fundo").hidden = true; $("b-cfg").focus();
  if (cfgMudou) { cfgMudou = false; buscar(); carregarNumeros(); }
}
$("b-cfg").addEventListener("click", () => abrirAjustes());
$("cfg-fechar").addEventListener("click", fecharAjustes);
$("cfg-fundo").addEventListener("click", fecharAjustes);
addEventListener("message", (ev) => {
  if (ev.origin !== location.origin || !ev.data || !ev.data.sala) return;
  cfgMudou = true;
  if (ev.data.sala === "vendas") avisoTela("✓ Vendas importadas. A Sala atualiza quando você fechar os ajustes.");
});
// rodízio da coluna da esquerda: número e metas ficam fixos; o resto alterna a cada 10 s
let rzI = 0, rzPausa = false;
function rodar(passo = 1) {
  const ps = [...document.querySelectorAll("#rodizio > .rz")].filter((p) => !p.hidden);
  const pts = $("rz-pontos"); if (!ps.length) { pts.innerHTML = ""; return; }
  rzI = (rzI + passo + ps.length) % ps.length;
  for (const p of document.querySelectorAll("#rodizio > .rz")) p.classList.remove("ativo");
  ps[rzI].classList.add("ativo");
  pts.innerHTML = ""; ps.forEach((p, i) => { const b = document.createElement("button"); b.type = "button"; b.className = i === rzI ? "on" : ""; b.title = p.dataset.nome || ""; b.addEventListener("click", () => { rzI = i; rodar(0); }); pts.append(b); });
}
function pintarRanks() {
  if (!VIDEO() || !$("ranks")) return;
  const progs = new Map(), paises = new Map();
  const soma = (m, k, c) => m.set(k, (m.get(k) || 0) + c);
  if (mesInfo && mesInfo.porSite) for (const [si, c] of Object.entries(mesInfo.porSite)) soma(progs, programaOuPadrao(si), c);
  if (mesInfo && mesInfo.porPais) for (const [pa, c] of Object.entries(mesInfo.porPais)) soma(paises, pa, c);
  for (const [si, pa, c] of rankExtra) { soma(progs, programaOuPadrao(si), c); soma(paises, pa, c); }
  $("globais").hidden = !paises.size; $("ranks").hidden = !paises.size;
  $("globais").innerHTML = `🌎 <b>${paises.size} ${paises.size === 1 ? "país" : "países"}</b> · <b>${progs.size} ${progs.size === 1 ? "programa" : "programas"}</b> este mês`;
  const lista = (el, m, tipo) => {
    const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), max = top.length ? top[0][1] : 1;
    el.innerHTML = "";
    for (const [k, c] of top) {
      const li = document.createElement("li"); li.className = filtro && filtro.tipo === tipo && filtro.valor === k ? "on" : "";
      const nm = document.createElement("span"); nm.className = "nm";
      if (tipo === "pais") { const bd = bandeira(k); if (bd) nm.append(bd); nm.append(nomePais(k)); } else nm.append(k);
      const vl = document.createElement("b"); vl.textContent = dinheiro(Math.round(c * 100) / 100);
      const br = document.createElement("i"); br.style.width = Math.max(4, (c / max) * 100) + "%";
      if (tipo === "pais") br.style.background = corMoeda(k);
      li.append(nm, vl, br); li.title = "Mostrar só " + (tipo === "pais" ? nomePais(k) : k);
      if (tipo === "pais" && k === "BR") li.title = "Ver o Brasil por estado";
      li.addEventListener("click", () => filtrar(tipo, k)); el.append(li);
    }
  };
  lista($("rk-prog"), progs, "prog");
  const tit = $("rk-pais").previousElementSibling;
  if (filtro && filtro.tipo === "pais" && filtro.valor === "BR") { // clicou em Brasil: a coluna mostra os estados
    const ufs = new Map();
    if (mesInfo && mesInfo.porUF) for (const [u, c] of Object.entries(mesInfo.porUF)) soma(ufs, u, c);
    for (const [, pa, c, , u] of rankExtra) if (pa === "BR" && u) soma(ufs, u, c);
    tit.textContent = "BRASIL POR ESTADO";
    const top = [...ufs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), max = top.length ? top[0][1] : 1, ol = $("rk-pais");
    ol.innerHTML = top.length ? "" : '<li class="vazio">Sem estado nas vendas</li>';
    for (const [u, c] of top) {
      const li = document.createElement("li"), nm = document.createElement("span"); nm.className = "nm"; nm.textContent = UFS[u] || u; nm.title = UFS[u] || u;
      const vl = document.createElement("b"); vl.textContent = dinheiro(Math.round(c * 100) / 100);
      const br = document.createElement("i"); br.style.width = Math.max(4, (c / max) * 100) + "%"; br.style.background = corMoeda("BR");
      li.append(nm, vl, br); ol.append(li);
    }
  } else { tit.textContent = "TOP PAÍSES"; lista($("rk-pais"), paises, "pais"); }
  pintarCanais(); pintarSituacao(); pintarComparativo(); if (!document.querySelector("#rodizio > .rz.ativo:not([hidden])")) rodar(0);
}
// faixa de câmbio no rodapé, como em painel de bolsa
const FAIXA = [["US", "USD", 1], ["EU", "EUR", 1], ["GB", "GBP", 1], ["JP", "JPY", 100], ["CA", "CAD", 1], ["MX", "MXN", 1], ["AR", "ARS", 100], ["CL", "CLP", 100], ["CO", "COP", 1000],
  ["AU", "AUD", 1], ["CH", "CHF", 1], ["SE", "SEK", 1], ["PL", "PLN", 1], ["AE", "AED", 1], ["SA", "SAR", 1], ["EG", "EGP", 1], ["IN", "INR", 1], ["SG", "SGD", 1], ["MY", "MYR", 1],
  ["ID", "IDR", 1000], ["TH", "THB", 1], ["PH", "PHP", 1], ["VN", "VND", 1000], ["TW", "TWD", 1], ["CN", "CNY", 1], ["KR", "KRW", 1000]];
function pintarFaixa() {
  const el = $("faixa"); if (!el || !VIDEO()) return;
  if (!cambio) { el.hidden = true; return; }
  const valorDe = (cod, qt) => dinheiro(Math.round((qt / cambio[cod]) * (qt >= 100 ? 100 : 10000)) / (qt >= 100 ? 100 : 10000));
  if (!el.querySelector(".fx-fita")) {
    const parte = document.createElement("div"); parte.className = "fx-p";
    const tit = document.createElement("span"); tit.className = "fx-tit"; tit.innerHTML = '<i></i>CÂMBIO AO VIVO <em class="fx-h"></em>'; parte.append(tit);
    for (const [cc, cod, qt] of FAIXA) {
      if (!cambio[cod]) continue;
      const it = document.createElement("span"), bd = bandeira(cc); if (bd) it.append(bd);
      let um = qt + " " + cod;
      um = fmtMoeda(cod, qt, { maximumFractionDigits: 0 });
      it.append(`${um} = `); const v = document.createElement("b"); v.dataset.c = cod; v.dataset.q = qt; it.append(v);
      const vr = document.createElement("small"); vr.dataset.v = cod; it.append(vr); parte.append(it);
    }
    const fita = document.createElement("div"); fita.className = "fx-fita"; fita.append(parte, parte.cloneNode(true));
    el.innerHTML = ""; el.append(fita);
  }
  for (const b of el.querySelectorAll("b[data-c]")) {
    const novo = valorDe(b.dataset.c, +b.dataset.q);
    if (b.textContent && b.textContent !== novo) { b.classList.remove("pisca"); void b.offsetWidth; b.classList.add("pisca"); }
    b.textContent = novo;
  }
  for (const sm of el.querySelectorAll("small[data-v]")) {
    const p = variacao[sm.dataset.v];
    if (p == null) { sm.textContent = ""; continue; }
    sm.textContent = `${p > 0 ? "▲" : p < 0 ? "▼" : "•"} ${Math.abs(p).toFixed(2).replace(".", ",")}%`; sm.className = p > 0 ? "sobe" : p < 0 ? "desce" : "";
  }
  for (const h of el.querySelectorAll(".fx-h")) h.textContent = horaCambio ? "· " + hora(+horaCambio) : "";
  el.hidden = false;
}
// meta do mês (padrão R$ 1.000; clique na barra para mudar)
let metaMes = 30000, metaDiaS = 1000; // vêm do servidor (valem em todas as telas)
const chaveMes = () => { const d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1); };
const chaveDia = () => { const d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }; // dia local, não UTC
// meta do dia (padrão: a meta do mês dividida pelos dias do mês; clique na barra para mudar)
const diasNoMes = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };
const metaDia = () => metaDiaS;
async function salvarMeta(campo, n) {
  try {
    const r = await fetch("/api/ajustes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ [campo]: n }) });
    if (!r.ok) { alert(r.status === 403 ? "Só o dono do painel pode mudar as metas." : "Não consegui salvar a meta. Tente de novo."); return false; }
    return true;
  } catch (e) { alert("Sem internet: a meta não foi salva."); return false; }
}
const curto = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }); // metas sem centavos, para caber
function pintarMetaDia() {
  const el = $("meta-dia"); if (!el || !VIDEO() || !nums.temPct) { if (el) el.hidden = true; return; }
  const tot = confDia(), m = metaDia(), pct = Math.min(100, (tot / m) * 100); // meta conta só comissão confirmada
  el.hidden = false;
  $("md-t").textContent = `META DE HOJE · ${Math.floor((tot / m) * 100)}%`;
  $("md-v").textContent = tot >= m * 0.8 && tot < m ? `Faltam ${dinheiro(Math.round((m - tot) * 100) / 100)}` : `${curto(tot)} de ${curto(m)}`;
  $("md-v").classList.toggle("perto", tot >= m * 0.8 && tot < m);
  $("md-i").style.width = pct + "%"; el.classList.toggle("batida", tot >= m);
  if (tot >= m && mesInfo && localStorage.getItem("sala-meta-dia-batida") !== chaveDia()) {
    localStorage.setItem("sala-meta-dia-batida", chaveDia());
    setTimeout(() => { avisoTela(`🎯 Meta de hoje batida: <b>${dinheiro(m)}</b>!`); fogosNoGlobo(5); tocar("festa"); }, 1000);
  }
}
function pintarMetaMes() {
  pintarMetaDia();
  const el = $("meta-mes"); if (!el || !VIDEO() || !nums.temPct) { if (el) el.hidden = true; return; }
  const tot = confMes(), pct = Math.min(100, (tot / metaMes) * 100);
  el.hidden = false;
  $("mm-t").textContent = `META DE ${nomeMes().toUpperCase()} · ${Math.floor((tot / metaMes) * 100)}%`;
  $("mm-v").textContent = tot >= metaMes * 0.8 && tot < metaMes ? `Faltam ${dinheiro(Math.round((metaMes - tot) * 100) / 100)}` : `${curto(tot)} de ${curto(metaMes)}`;
  $("mm-v").classList.toggle("perto", tot >= metaMes * 0.8 && tot < metaMes);
  pintarExtras(tot);
  $("mm-i").style.width = pct + "%"; el.classList.toggle("batida", tot >= metaMes);
  if (tot >= metaMes && mesInfo && localStorage.getItem("sala-meta-batida") !== chaveMes()) {
    localStorage.setItem("sala-meta-batida", chaveMes());
    setTimeout(() => { avisoTela(`🏆 Meta de ${nomeMes()} batida: <b>${dinheiro(metaMes)}</b>!`); fogosNoGlobo(9); tocar("festa"); }, 1400);
  }
}
// linha de apoio embaixo das metas: ritmo do mês, sequência de dias batendo a meta e ganho de câmbio
function pintarExtras(tot) {
  const el = $("metas-extra"); if (!el || !mesInfo) return;
  const partes = [];
  // 2) ritmo: média por dia até agora × dias do mês
  const passados = Math.max(1, (Date.now() - mesInfo.inicio) / 86400000);
  if (tot > 0) {
    const proj = Math.round((tot / passados) * diasNoMes() * 100) / 100;
    partes.push(`<span title="Média por dia até agora × ${diasNoMes()} dias">📈 No ritmo atual, ${nomeMes()} fecha em <b>${dinheiro(proj)}</b>${proj >= metaMes ? " ✓" : ""}</span>`);
  }
  // 4) sequência: dias seguidos (até hoje) batendo a meta do dia
  const m = metaDia(), dias = mesInfo.dias || {}, chave = (d) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  let seq = 0; const d = new Date(); d.setDate(d.getDate() - 1);
  while ((dias[chave(d)] || 0) >= m && seq < 60) { seq++; d.setDate(d.getDate() - 1); }
  if (confDia() >= m) seq++;
  if (seq >= 2) partes.push(`<span>🔥 <b>${seq} dias seguidos</b> batendo a meta</span>`);
  // 3) câmbio: quanto as comissões em moeda estrangeira do mês valem hoje × quanto valiam no dia da venda
  const fx = mesInfo.estrangeiras || [];
  if (fx.length && cambio) {
    let agora = 0, entrou = 0;
    for (const [moeda, orig, brl] of fx) { if (!cambio[moeda]) continue; agora += orig / cambio[moeda]; entrou += brl; }
    const dif = Math.round((agora - entrou) * 100) / 100;
    if (entrou > 0) partes.push(`<span title="Comissões em moeda estrangeira deste mês: valor hoje × valor no dia de cada venda">💱 Câmbio desde as vendas: <b class="${dif >= 0 ? "sobe" : "desce"}">${dif >= 0 ? "+" : "−"}${dinheiro(Math.abs(dif))}</b></span>`);
  }
  // últimos 7 dias (comissão confirmada), com a linha da meta do dia
  const sete = []; let maior = m;
  for (let i = 6; i >= 0; i--) {
    const dd = new Date(); dd.setDate(dd.getDate() - i);
    const v = i === 0 ? confDia() : dias[chave(dd)] || 0; maior = Math.max(maior, v);
    sete.push([dd, v, i === 0]);
  }
  const sem = ["D", "S", "T", "Q", "Q", "S", "S"];
  const barras7 = sete.map(([dd, v, hj]) => `<span class="b7${v >= m ? " ok" : ""}${hj ? " hj" : ""}" title="${hj ? "Hoje" : dd.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })} · ${dinheiro(v)}${v >= m ? " · meta batida" : ""}"><i style="height:${Math.max(2, (v / maior) * 100)}%"></i><small>${hj ? "hoje" : sem[dd.getDay()]}</small></span>`).join("");
  partes.unshift(`<div class="sete"><div class="rot">ÚLTIMOS 7 DIAS · CONFIRMADA</div><div class="g7"><em style="bottom:${16 + (m / maior) * 70}px" title="Meta do dia: ${dinheiro(m)}">meta</em>${barras7}</div></div>`);
  el.innerHTML = partes.join(""); el.hidden = !partes.length;
}
// recorde: hoje passou o melhor dia do mês
function verRecorde() {
  if (!VIDEO() || !nums.temPct || !mesInfo || !mesInfo.melhorDia || !(mesInfo.melhorDia.valor > 0)) return;
  if (confDia() > mesInfo.melhorDia.valor && localStorage.getItem("sala-recorde") !== chaveDia()) {
    localStorage.setItem("sala-recorde", chaveDia());
    setTimeout(() => { avisoTela(`🏆 Novo recorde: <b>melhor dia de ${nomeMes()}</b>!`); fogosNoGlobo(6); tocar("festa"); }, 2600);
  }
}
// moeda do número grande: clique alterna R$ → US$ → €
const MOEDAS_TOTAL = ["BRL", "USD", "EUR"];
let moedaTotal = localStorage.getItem("sala-moeda-total") || "BRL";
const conv = (v) => (moedaTotal === "BRL" || !cambio || !cambio[moedaTotal] ? v : v * cambio[moedaTotal]);
const fmtTotal = (v) => (moedaTotal === "BRL" || !cambio || !cambio[moedaTotal] ? dinheiro(Math.round(v * 100) / 100) : fmtMoeda(moedaTotal, Math.round(v * 100) / 100).replace(/^\$/, moedaTotal === "USD" ? "US$" : "$"));
function trocarMoedaTotal() {
  if (!VIDEO() || !nums.temPct) return;
  moedaTotal = MOEDAS_TOTAL[(MOEDAS_TOTAL.indexOf(moedaTotal) + 1) % MOEDAS_TOTAL.length];
  if (moedaTotal !== "BRL" && (!cambio || !cambio[moedaTotal])) moedaTotal = "BRL";
  localStorage.setItem("sala-moeda-total", moedaTotal);
  mostrado = conv(confMes()); pintarNumero(); // troca na hora, sem contar de um número para outro
}
const pintarNumero = () => VIDEO()
  ? (pintarMes(), pintarMetaMes(), verRecorde(), contar(nums.temPct ? conv(confMes()) : nums.cliques + (mesInfo ? mesInfo.cliquesAntes : 0), nums.temPct ? fmtTotal : (v) => inteiro(Math.round(v))))
  : odometro(nums.temPct ? dinheiro(totalDia()) : inteiro(nums.cliques));

function pintarMeta(antes) {
  if (VIDEO()) { $("meta").hidden = true; return; } // no modo vídeo valem as metas em reais (dia e mês)
  $("meta").hidden = !meta;
  if (!meta) return;
  const k = Math.min(1, nums.cliques / meta), batida = nums.cliques >= meta;
  $("meta-n").textContent = batida ? `${inteiro(nums.cliques)} de ${inteiro(meta)} · batida ✓` : `${inteiro(nums.cliques)} de ${inteiro(meta)} · faltam ${inteiro(meta - nums.cliques)}`;
  $("meta-i").style.width = `${k * 100}%`;
  $("meta").classList.toggle("batida", batida);
  if (antes != null && antes < meta && batida) comemorar();
}
function comemorar() {
  const chave = "sala-meta-" + new Date().toDateString();
  if (localStorage.getItem(chave)) return; // comemora uma vez por dia
  localStorage.setItem(chave, "1");
  $("festa-n").textContent = `${inteiro(nums.cliques)} cliques em Comprar hoje`;
  $("festa").hidden = false; setTimeout(() => ($("festa").hidden = true), 4600);
  tocar("festa"); setTimeout(() => falar("Meta do dia batida!"), 900);
  const t = performance.now() / 1000;
  [0, 0.3, 0.6, 0.9].forEach((d) => anel(vista.lat, vista.lon, COR.venda, t + d, 2.2, 0.9));
  if (REDUZIR) return;
  for (let i = 0; i < 70; i++) {
    const c = document.createElement("i"); c.className = "confete";
    c.style.left = Math.random() * 100 + "vw"; c.style.background = ["#2bff88", "#ffc83d", "#4da3ff", "#ffffff"][i % 4];
    c.style.animationDuration = 2.2 + Math.random() * 2 + "s"; c.style.animationDelay = Math.random() * 0.8 + "s";
    document.body.append(c); setTimeout(() => c.remove(), 5200);
  }
}

function pintarTudo() {
  $("rot-total").textContent = nums.temPct ? "COMISSÃO DE HOJE · CLIQUES + VENDAS" : "CLIQUES EM COMPRAR · HOJE"; pintarMes();
  $("c-cliques").textContent = inteiro(nums.cliques);
  $("c-vendas").textContent = inteiro(nums.vendas);
  $("c-medio").textContent = nums.cliques ? dinheiro(Math.round(nums.valor / nums.cliques)).replace(/,00$/, "") : "—";
  const max = Math.max(...nums.porHora); $("c-hora").textContent = max ? `${nums.porHora.indexOf(max)}h` : "—";
  const alta = [...nums.produtos.entries()].sort((a, b) => b[1] - a[1])[0];
  $("c-alta").textContent = alta ? alta[0] : "—"; $("c-alta-n").textContent = alta ? `${inteiro(alta[1])} cliques hoje` : "";
  if (nums.ontem && !VIDEO()) $("ontem").innerHTML = nums.temPct && nums.ontem.comissao != null
    ? `Ontem, o dia todo: <b>${dinheiro(nums.ontem.comissao + (nums.ontem.comissaoVendas || 0))}</b>` : `Ontem, o dia todo: <b>${inteiro(nums.ontem.cliques)} cliques</b>`;
  const dados = nums.porData.length === 30 ? nums.porData : Array(30).fill(0), maxD = Math.max(1, ...dados);
  barras.forEach((b, i) => { b.style.height = `${Math.max(2, (dados[i] / maxD) * 100)}%`; b.classList.toggle("hoje", i === 29); });
  const media = dados.reduce((a, n) => a + n, 0) / 30;
  $("media").style.bottom = `${(media / maxD) * 100}%`; $("media").firstChild.textContent = `média ${inteiro(media)}/dia`;
  pintarMeta(); desenharLinha(); pintarRanking(); pintarFunil(); pintarAneis(); pintarRitmo();
  if (!tickerMontado) montarTicker();
}

// ---------- Velocímetro: cliques na última hora × média do dia ----------
function pintarRitmo() {
  const agora = Date.now(), ultimaHora = tsCliques.filter((x) => x > agora - 3600000).length;
  const horas = Math.max(1, (agora - inicioHoje()) / 3600000), media = nums.cliques / horas;
  const max = Math.max(5, media * 2.5, ultimaHora * 1.2), k = clamp(ultimaHora / max, 0, 1);
  $("rt-ponteiro").style.transform = `rotate(${-90 + 180 * k}deg)`;
  $("rt-arco").style.strokeDashoffset = String(1 - k);
  $("rt-n").textContent = inteiro(ultimaHora); $("rt-media").textContent = `média ${inteiro(media)}/h`;
  const ult = tsCliques.length ? Math.max(...tsCliques) : 0, seg = ult ? Math.round((agora - ult) / 1000) : null;
  $("rt-ult").textContent = seg == null ? "nenhum clique ainda hoje" : seg < 60 ? `último clique há ${seg} s` : seg < 3600 ? `último clique há ${Math.round(seg / 60)} min` : `último clique às ${hora(ult)}`;
}
setInterval(pintarRitmo, 1000);

// ---------- Funil: visitas → cliques em Comprar → vendas ----------
function pintarFunil() {
  const v = extra.visitas, c = nums.cliques, vd = nums.vendas, pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  $("fn-v").textContent = v == null ? "—" : inteiro(v); $("fn-c").textContent = inteiro(c); $("fn-vd").textContent = inteiro(vd);
  $("fn-c-p").textContent = v ? `${pct(c, v)} das visitas` : ""; $("fn-vd-p").textContent = c ? `${pct(vd, c)} dos cliques` : "";
  const topo = Math.max(1, v || 0, c);
  $("fn-v-b").style.width = `${((v || 0) / topo) * 100}%`; $("fn-c-b").style.width = `${(c / topo) * 100}%`; $("fn-vd-b").style.width = `${Math.max(vd ? 2 : 0, (vd / topo) * 100)}%`;
}

// ---------- Anéis de metas: dia, semana e mês (a meta do dia × 7 e × 30) ----------
function pintarAneis() {
  $("an-sem").hidden = !!meta; $("an-tem").hidden = !meta;
  if (!meta) return;
  const L = [[nums.cliques, meta, "an-d", "Dia"], [extra.semana, meta * 7, "an-s", "Semana"], [extra.mes, meta * 30, "an-m", "Mês"]];
  for (const [n, alvo, id, nome] of L) {
    $(id).style.strokeDashoffset = String(1 - clamp(n / alvo, 0, 1));
    $(id + "-t").textContent = `${nome} ${inteiro(n)}/${inteiro(alvo)}`;
  }
}

// ---------- Faixa de notícias rolando na base ----------
let tickerMontado = false, tickerHora = 0;
function montarTicker() {
  const itens = [];
  for (const e of recentes.slice(0, 10)) {
    const venda = e.tipo === "venda", c = venda ? (e.comissao ?? comissaoDe(e) ?? e.valor) : (e.comissao ?? comissaoDe(e));
    itens.push([venda ? "v" : "c", `${venda ? "VENDA" : "CLIQUE"} · ${onde(e)} · ${e.produto || "Produto"}${c != null ? " · +" + dinheiro(c) : ""}`]);
  }
  const alta = [...nums.produtos.entries()].sort((a, b) => b[1] - a[1])[0];
  if (alta) itens.splice(2, 0, ["a", `🔥 EM ALTA HOJE · ${alta[0]} · ${inteiro(alta[1])} cliques`]);
  if (meta) itens.splice(4, 0, ["m", nums.cliques >= meta ? `🎯 META DO DIA BATIDA ✓ · ${inteiro(nums.cliques)} cliques` : `🎯 META DO DIA · ${inteiro(nums.cliques)} de ${inteiro(meta)}`]);
  if (!itens.length) return;
  const tk = $("tk"); tk.textContent = "";
  for (let vez = 0; vez < 2; vez++) for (const [tipo, txt] of itens) { const sp = document.createElement("span"); sp.className = "tk-" + tipo; sp.textContent = txt; tk.append(sp); }
  tk.style.animation = "none"; void tk.offsetWidth;
  tk.style.animation = `rola ${Math.max(30, tk.scrollWidth / 2 / 70)}s linear infinite`;
  tickerMontado = true; tickerHora = Date.now();
}
setInterval(() => { if (Date.now() - tickerHora > 45000) montarTicker(); }, 5000);

// ---------- Telemetria do HUD ----------
setInterval(() => {
  const d = new Date();
  $("tm-hora").textContent = d.toLocaleTimeString("pt-BR") + " BRT";
  if (ultimo && ultimo.lat != null) $("tm-coord").textContent = `ÚLT. EVENTO ${ultimo.lat.toFixed(2)}° ${ultimo.lon.toFixed(2)}° · ${(ultimo.cidade || "LOCAL APROX.").toUpperCase()}`;
  $("tm-ritmo").textContent = `${tsCliques.filter((x) => x > Date.now() - 600000).length} CLIQUES / 10 MIN`;
}, 1000);

// gráfico "hoje × ontem": cliques acumulados hora a hora; a linha de ontem fica tracejada por trás
const GX = (h) => (h / 24) * 300;
let linhaDados = null;
function desenharLinha() {
  const acum = (a) => a.reduce((s, n, i) => (s.push((s[i - 1] || 0) + n), s), []);
  const d = new Date(), agora = d.getHours(), frac = d.getMinutes() / 60;
  const H = acum(nums.porHora), O = nums.porHoraAntes ? acum(nums.porHoraAntes) : null;
  const oAgora = O ? (O[agora - 1] || 0) + nums.porHoraAntes[agora] * frac : null;
  const max = Math.max(1, H[agora], O ? O[23] : 0), Y = (v) => (84 - (v / max) * 76).toFixed(1);
  const hoje = ["M0,84", ...H.slice(0, agora).map((v, i) => `L${GX(i + 1).toFixed(1)},${Y(v)}`), `L${GX(agora + frac).toFixed(1)},${Y(H[agora])}`].join(" ");
  $("l-hoje").setAttribute("d", hoje); $("l-area").setAttribute("d", `${hoje} L${GX(agora + frac).toFixed(1)},84 Z`);
  $("l-ontem").setAttribute("d", O ? ["M0,84", ...O.map((v, i) => `L${GX(i + 1).toFixed(1)},${Y(v)}`)].join(" ") : "");
  const r = $("g-resumo"); r.textContent = ""; r.className = "";
  if (O) {
    const dif = oAgora ? Math.round(((H[agora] - oAgora) / oAgora) * 100) : null;
    r.textContent = dif == null ? "" : `${dif >= 0 ? "+" : ""}${dif}% vs ontem`; r.className = dif == null ? "" : dif >= 0 ? "sobe" : "desce";
  }
  linhaDados = { H, O, agora };
  if (VIDEO()) return pintarMes();
  const vs = $("vs"), dif = O && oAgora ? Math.round(((H[agora] - oAgora) / oAgora) * 100) : null;
  vs.hidden = dif == null; if (dif != null) { vs.textContent = `${dif >= 0 ? "↑" : "↓"} ${Math.abs(dif)}% de cliques vs ontem nesta hora`; vs.className = dif >= 0 ? "sobe" : "desce"; }
}
$("linha").addEventListener("pointermove", (ev) => {
  if (!linhaDados) return;
  const { H, O, agora } = linhaDados, r = $("linha").getBoundingClientRect(), h = clamp(Math.floor(((ev.clientX - r.left) / r.width) * 24), 0, 23);
  $("l-cursor").setAttribute("x1", GX(h + 1)); $("l-cursor").setAttribute("x2", GX(h + 1)); $("l-cursor").style.opacity = "1";
  const dica = $("dica-l"); dica.hidden = false; dica.style.left = `${((h + 1) / 24) * 100}%`;
  dica.textContent = `até ${h + 1}h · hoje ${h <= agora ? inteiro(H[h]) : "—"}${O ? ` · ontem ${inteiro(O[h])}` : ""}`;
});
$("linha").addEventListener("pointerleave", () => { $("dica-l").hidden = true; $("l-cursor").style.opacity = "0"; });
for (const b of document.querySelectorAll("#graf .abas button")) b.addEventListener("click", () => mostrarGraf(b.dataset.g));
function mostrarGraf(g) {
  localStorage.setItem("sala-graf", g);
  for (const b of document.querySelectorAll("#graf .abas button")) { b.classList.toggle("on", b.dataset.g === g); b.setAttribute("aria-selected", String(b.dataset.g === g)); }
  $("g-hoje").hidden = g !== "hoje"; $("g-mes").hidden = g !== "mes"; $("g-resumo").hidden = g !== "hoje";
}
mostrarGraf(localStorage.getItem("sala-graf") || "hoje");

// ranking: cidades (ou estados) com mais cliques hoje
let rankModo = "cidade";
for (const b of document.querySelectorAll("#rank .abas button")) b.addEventListener("click", () => {
  rankModo = b.dataset.r; for (const x of document.querySelectorAll("#rank .abas button")) { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", String(x === b)); }
  pintarRanking();
});
function pintarRanking() {
  let linhas = [...colunas.values()].map((c) => ({ nome: c.cidade ? `${c.cidade}${c.uf ? ", " + c.uf : ""}` : "Local aprox.", uf: c.uf, n: c.n + c.vn, c: c.c + c.vc }));
  if (rankModo === "estado") {
    const m = new Map();
    for (const l of linhas) { if (!l.uf) continue; const x = m.get(l.uf) || { nome: l.uf, n: 0, c: 0 }; x.n += l.n; x.c += l.c; m.set(l.uf, x); }
    linhas = [...m.values()];
  }
  linhas = linhas.filter((l) => l.n > 0).sort((a, b) => b.n - a.n || b.c - a.c).slice(0, 5);
  const ol = $("rank-l"), max = Math.max(1, ...linhas.map((l) => l.n)); ol.textContent = "";
  $("rank").hidden = !linhas.length;
  linhas.forEach((l, i) => {
    const li = document.createElement("li"), pos = document.createElement("span"), meio = document.createElement("div"), b = document.createElement("b"), barra = document.createElement("i"), em = document.createElement("em");
    pos.textContent = i + 1; b.textContent = l.nome; barra.style.width = `${(l.n / max) * 100}%`;
    em.textContent = inteiro(l.n); if (nums.temPct) em.title = "Comissão possível: " + dinheiro(l.c);
    meio.append(b, barra); li.append(pos, meio, em); ol.append(li);
  });
}

// fotos dos produtos (o botão do site manda a imagem de cada produto)
let fotos = {};
async function carregarFotos() { try { const r = await fetch("/api/fotos", { cache: "no-store" }); if (r.ok) fotos = (await r.json()).fotos || {}; } catch (e) {} }
function fotoEl(produto, reserva) {
  const url = fotos[produto]; if (!url) return null;
  const img = new Image(); img.alt = ""; img.decoding = "async"; img.referrerPolicy = "no-referrer"; img.src = url;
  img.onerror = () => { const p = img.parentElement; if (p) { p.classList.remove("tem-foto"); img.replaceWith(reserva); } };
  return img;
}

// aviso de venda: um cartão desliza na parte de baixo e some sozinho
let avisoT = 0;
function aviso(e, c) {
  const f = $("av-foto"), img = fotoEl(e.produto, "✓"); f.textContent = ""; f.classList.toggle("tem-foto", !!img); f.append(img || "✓");
  $("av-prod").textContent = e.produto || "Produto";
  const rede = ICONES[e.origem] ? " · veio do " + ICONES[e.origem][0] : "";
  $("av-onde").textContent = `${onde(e)}${rede}`;
  $("av-c").textContent = c != null ? "+" + dinheiro(c) : "";
  const a = $("aviso"); a.hidden = false; a.classList.remove("sai", "entra"); void a.offsetWidth; a.classList.add("entra");
  clearTimeout(avisoT); avisoT = setTimeout(() => { a.classList.add("sai"); avisoT = setTimeout(() => (a.hidden = true), 450); }, 5200);
}
function flutuar(texto, venda) {
  if (!texto || REDUZIR) return;
  if (VIDEO() && !venda) { const ps = $("possivel"); if (ps) { ps.classList.remove("pisca"); void ps.offsetWidth; ps.classList.add("pisca"); } return; }
  if (VIDEO()) { $("total").querySelectorAll(".mais").forEach((x) => x.remove()); texto = texto.replace(" venda", ""); }
  const s = document.createElement("span"); s.className = "mais" + (venda ? " venda" : ""); s.textContent = texto;
  $("total").append(s); if (!VIDEO()) setTimeout(() => s.remove(), 2300); // no modo vídeo fica ao lado do total até o próximo, como no reel
}
function somarColuna(e, c) {
  if (e.lat == null || e.lon == null) return;
  const col = colunaPor(e.cidade, e.uf, e.lat, e.lon);
  if (e.tipo === "venda") { col.vn++; col.vc += c || 0; } else { col.n++; col.c += c || 0; if (e.teste) { col.sn++; col.sc += c || 0; } }
}
function somarEvento(e) {
  if (e.tipo === "venda") { nums.vendas++; const c = e.comissao ?? comissaoDe(e) ?? e.valor; if (c) nums.comVendas += c; flutuar(c != null ? "+" + dinheiro(c) + " venda" : "", true); pintarTudo(); pintarNumero(); return; }
  const h = new Date(e.ts).getHours(), c = comissaoDe(e), antes = nums.cliques;
  for (const alvo of e.teste ? [nums, simulado] : [nums]) {
    alvo.cliques++; alvo.valor += e.valor || 0; alvo.porHora[h]++; if (c) alvo.comissao += c;
    if (e.produto) alvo.produtos.set(e.produto, (alvo.produtos.get(e.produto) || 0) + 1);
  }
  if (nums.porData.length === 30) nums.porData[29]++;
  flutuar(nums.temPct ? (c ? "+" + dinheiro(c) : "") : "+1", false);
  pintarTudo(); pintarNumero(); pintarMeta(antes);
}

// ---------- Lista ao vivo ----------
// ícone da rede de onde veio o clique (o painel guarda a origem de cada um)
// ícones das redes: Icons8, estilo iOS (contorno)
const ICONES = {
  instagram: ["Instagram", "M 16 3 C 8.8324839 3 3 8.8324839 3 16 L 3 34 C 3 41.167516 8.8324839 47 16 47 L 34 47 C 41.167516 47 47 41.167516 47 34 L 47 16 C 47 8.8324839 41.167516 3 34 3 L 16 3 z M 16 5 L 34 5 C 40.086484 5 45 9.9135161 45 16 L 45 34 C 45 40.086484 40.086484 45 34 45 L 16 45 C 9.9135161 45 5 40.086484 5 34 L 5 16 C 5 9.9135161 9.9135161 5 16 5 z M 37 11 A 2 2 0 0 0 35 13 A 2 2 0 0 0 37 15 A 2 2 0 0 0 39 13 A 2 2 0 0 0 37 11 z M 25 14 C 18.936712 14 14 18.936712 14 25 C 14 31.063288 18.936712 36 25 36 C 31.063288 36 36 31.063288 36 25 C 36 18.936712 31.063288 14 25 14 z M 25 16 C 29.982407 16 34 20.017593 34 25 C 34 29.982407 29.982407 34 25 34 C 20.017593 34 16 29.982407 16 25 C 16 20.017593 20.017593 16 25 16 z"],
  tiktok: ["TikTok", "M 9 4 C 6.2495759 4 4 6.2495759 4 9 L 4 41 C 4 43.750424 6.2495759 46 9 46 L 41 46 C 43.750424 46 46 43.750424 46 41 L 46 9 C 46 6.2495759 43.750424 4 41 4 L 9 4 z M 9 6 L 41 6 C 42.671576 6 44 7.3284241 44 9 L 44 41 C 44 42.671576 42.671576 44 41 44 L 9 44 C 7.3284241 44 6 42.671576 6 41 L 6 9 C 6 7.3284241 7.3284241 6 9 6 z M 26.042969 10 A 1.0001 1.0001 0 0 0 25.042969 10.998047 C 25.042969 10.998047 25.031984 15.873262 25.021484 20.759766 C 25.016184 23.203017 25.009799 25.64879 25.005859 27.490234 C 25.001922 29.331679 25 30.496833 25 30.59375 C 25 32.409009 23.351421 33.892578 21.472656 33.892578 C 19.608867 33.892578 18.121094 32.402853 18.121094 30.539062 C 18.121094 28.675273 19.608867 27.1875 21.472656 27.1875 C 21.535796 27.1875 21.663054 27.208245 21.880859 27.234375 A 1.0001 1.0001 0 0 0 23 26.240234 L 23 22.039062 A 1.0001 1.0001 0 0 0 22.0625 21.041016 C 21.906673 21.031216 21.710581 21.011719 21.472656 21.011719 C 16.223131 21.011719 11.945313 25.289537 11.945312 30.539062 C 11.945312 35.788589 16.223131 40.066406 21.472656 40.066406 C 26.72204 40.066409 31 35.788588 31 30.539062 L 31 21.490234 C 32.454611 22.653646 34.267517 23.390625 36.269531 23.390625 C 36.542588 23.390625 36.802305 23.374442 37.050781 23.351562 A 1.0001 1.0001 0 0 0 37.958984 22.355469 L 37.958984 17.685547 A 1.0001 1.0001 0 0 0 37.03125 16.6875 C 33.886609 16.461891 31.379838 14.012216 31.052734 10.896484 A 1.0001 1.0001 0 0 0 30.058594 10 L 26.042969 10 z M 27.041016 12 L 29.322266 12 C 30.049047 15.2987 32.626734 17.814404 35.958984 18.445312 L 35.958984 21.310547 C 33.820114 21.201935 31.941489 20.134948 30.835938 18.453125 A 1.0001 1.0001 0 0 0 29 19.003906 L 29 30.539062 C 29 34.707538 25.641273 38.066406 21.472656 38.066406 C 17.304181 38.066406 13.945312 34.707538 13.945312 30.539062 C 13.945312 26.538539 17.066083 23.363182 21 23.107422 L 21 25.283203 C 18.286416 25.535721 16.121094 27.762246 16.121094 30.539062 C 16.121094 33.483274 18.528445 35.892578 21.472656 35.892578 C 24.401892 35.892578 27 33.586491 27 30.59375 C 27 30.64267 27.001859 29.335571 27.005859 27.494141 C 27.009759 25.65271 27.016224 23.20692 27.021484 20.763672 C 27.030884 16.376775 27.039186 12.849206 27.041016 12 z"],
  whatsapp: ["WhatsApp", "M 25 2 C 12.3 2 2 12.3 2 25 C 2 29.1 3.1 32.899219 5 36.199219 L 2 46.699219 C 1.9 46.999219 1.9992187 47.399219 2.1992188 47.699219 C 2.4992187 47.999219 2.8992187 48 3.1992188 48 L 14.199219 45.300781 C 17.399219 47.000781 21.1 48 25 48 C 37.7 48 48 37.7 48 25 C 48 12.3 37.7 2 25 2 z M 25 4 C 36.6 4 46 13.4 46 25 C 46 36.6 36.6 46 25 46 C 21.3 46 17.800781 45.000781 14.800781 43.300781 C 14.600781 43.200781 14.299609 43.099219 14.099609 43.199219 L 4.5 45.599609 L 7 36.400391 C 7.1 36.100391 7.0003906 35.899609 6.9003906 35.599609 C 5.1003906 32.499609 4 28.9 4 25 C 4 13.4 13.4 4 25 4 z"],
  facebook: ["Facebook", "M 25 3 C 12.861562 3 3 12.861562 3 25 C 3 36.019135 11.127533 45.138355 21.712891 46.728516 L 22.861328 46.902344 L 22.861328 29.566406 L 17.664062 29.566406 L 17.664062 26.046875 L 22.861328 26.046875 L 22.861328 21.373047 C 22.861328 18.494965 23.551973 16.599417 24.695312 15.410156 C 25.838652 14.220896 27.528004 13.621094 29.878906 13.621094 C 31.758714 13.621094 32.490022 13.734993 33.185547 13.820312 L 33.185547 16.701172 L 30.738281 16.701172 C 29.349697 16.701172 28.210449 17.475903 27.619141 18.507812 C 27.027832 19.539724 26.84375 20.771816 26.84375 22.027344 L 26.84375 26.044922 L 32.966797 26.044922 L 32.421875 29.564453 L 26.84375 29.564453 L 26.84375 46.929688 L 27.978516 46.775391 C 38.71434 45.319366 47 36.126845 47 25 C 47 12.861562 37.138438 3 25 3 z M 25 5 C 36.057562 5 45 13.942438 45 25 C 45 34.729791 38.035799 42.731796 28.84375 44.533203 L 28.84375 31.564453 L 34.136719 31.564453 L 35.298828 24.044922 L 28.84375 24.044922 L 28.84375 22.027344 C 28.84375 20.989871 29.033574 20.060293 29.353516 19.501953 C 29.673457 18.943614 29.981865 18.701172 30.738281 18.701172 L 35.185547 18.701172 L 35.185547 12.009766 L 34.318359 11.892578 C 33.718567 11.811418 32.349197 11.621094 29.878906 11.621094 C 27.175808 11.621094 24.855567 12.357448 23.253906 14.023438 C 21.652246 15.689426 20.861328 18.170128 20.861328 21.373047 L 20.861328 24.046875 L 15.664062 24.046875 L 15.664062 31.566406 L 20.861328 31.566406 L 20.861328 44.470703 C 11.816995 42.554813 5 34.624447 5 25 C 5 13.942438 13.942438 5 25 5 z"],
  google: ["Google", "M 26 2 C 13.308594 2 3 12.308594 3 25 C 3 37.691406 13.308594 48 26 48 C 35.917969 48 41.972656 43.4375 45.125 37.78125 C 48.277344 32.125 48.675781 25.480469 47.71875 20.9375 L 47.53125 20.15625 L 46.75 20.15625 L 26 20.125 L 25 20.125 L 25 30.53125 L 36.4375 30.53125 C 34.710938 34.53125 31.195313 37.28125 26 37.28125 C 19.210938 37.28125 13.71875 31.789063 13.71875 25 C 13.71875 18.210938 19.210938 12.71875 26 12.71875 C 29.050781 12.71875 31.820313 13.847656 33.96875 15.6875 L 34.6875 16.28125 L 41.53125 9.4375 L 42.25 8.6875 L 41.5 8 C 37.414063 4.277344 31.960938 2 26 2 Z M 26 4 C 31.074219 4 35.652344 5.855469 39.28125 8.84375 L 34.46875 13.65625 C 32.089844 11.878906 29.199219 10.71875 26 10.71875 C 18.128906 10.71875 11.71875 17.128906 11.71875 25 C 11.71875 32.871094 18.128906 39.28125 26 39.28125 C 32.550781 39.28125 37.261719 35.265625 38.9375 29.8125 L 39.34375 28.53125 L 27 28.53125 L 27 22.125 L 45.84375 22.15625 C 46.507813 26.191406 46.066406 31.984375 43.375 36.8125 C 40.515625 41.9375 35.320313 46 26 46 C 14.386719 46 5 36.609375 5 25 C 5 13.390625 14.386719 4 26 4 Z"],
  youtube: ["YouTube", "M 24.402344 9 C 17.800781 9 11.601563 9.5 8.300781 10.199219 C 6.101563 10.699219 4.199219 12.199219 3.800781 14.5 C 3.402344 16.898438 3 20.5 3 25 C 3 29.5 3.398438 33 3.898438 35.5 C 4.300781 37.699219 6.199219 39.300781 8.398438 39.800781 C 11.902344 40.5 17.898438 41 24.5 41 C 31.101563 41 37.097656 40.5 40.597656 39.800781 C 42.800781 39.300781 44.699219 37.800781 45.097656 35.5 C 45.5 33 46 29.402344 46.097656 24.902344 C 46.097656 20.402344 45.597656 16.800781 45.097656 14.300781 C 44.699219 12.101563 42.800781 10.5 40.597656 10 C 37.097656 9.5 31 9 24.402344 9 Z M 24.402344 11 C 31.601563 11 37.398438 11.597656 40.199219 12.097656 C 41.699219 12.5 42.898438 13.5 43.097656 14.800781 C 43.699219 18 44.097656 21.402344 44.097656 24.902344 C 44 29.199219 43.5 32.699219 43.097656 35.199219 C 42.800781 37.097656 40.800781 37.699219 40.199219 37.902344 C 36.597656 38.601563 30.597656 39.097656 24.597656 39.097656 C 18.597656 39.097656 12.5 38.699219 9 37.902344 C 7.5 37.5 6.300781 36.5 6.101563 35.199219 C 5.300781 32.398438 5 28.699219 5 25 C 5 20.398438 5.402344 17 5.800781 14.902344 C 6.101563 13 8.199219 12.398438 8.699219 12.199219 C 12 11.5 18.101563 11 24.402344 11 Z M 19 17 L 19 33 L 33 25 Z M 21 20.402344 L 29 25 L 21 29.597656 Z"],
};
function iconeRede(origem) {
  const ic = ICONES[origem]; if (!ic) return null;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 50 50"); svg.classList.add("cheio");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", ic[1]); svg.append(path);
  const t = document.createElementNS("http://www.w3.org/2000/svg", "title"); t.textContent = "Veio do " + ic[0]; svg.prepend(t);
  return svg;
}
function naLista(e, novo) {
  $("vazio").hidden = true;
  const li = document.createElement("li"); li.className = (e.tipo === "venda" ? "venda" : "") + (novo && !REDUZIR ? " novo" : "");
  const i = document.createElement("i"); i.style.setProperty("--moeda", moedaURL(e.pais));
  const img = fotoEl(e.produto, e.tipo === "venda" ? "✓" : "R$");
  if (img) { i.className = "tem-foto"; i.append(img); } else i.textContent = e.tipo === "venda" ? "✓" : "R$";
  const meio = document.createElement("div"), b = document.createElement("b"), sm = document.createElement("small"), em = document.createElement("em");
  const prog = programa(e);
  if (prog) { const pg = document.createElement("span"); pg.className = "prog"; pg.textContent = prog; b.append(pg); }
  b.append((e.produto || "Produto") + (e.teste ? " (teste)" : ""));
  const ic = iconeRede(e.origem); if (ic) sm.append(ic);
  const cid = document.createElement("span"), hr = document.createElement("span");
  cid.className = "cid"; const bdl = bandeira(e.pais); if (bdl) cid.append(bdl); cid.append(onde(e)); hr.className = "hr"; hr.textContent = ` · ${hora(e.ts)}`;
  sm.append(cid, hr);
  const c = e.tipo === "venda" ? (e.comissao ?? comissaoDe(e) ?? e.valor) : comissaoDe(e);
  em.textContent = c != null ? (e.tipo === "venda" ? "+" : "") + valorLocal(e, c) : "";
  if (e.tipo === "venda" || codMoeda(e.pais) !== "BRL") li.style.setProperty("--cor-moeda", corMoeda(e.pais)); if ((codMoeda(e.pais) !== "BRL" || (e.moeda && e.moeda !== "BRL")) && c != null) li.title = `${dinheiro(c)} de comissão (somado em reais)`;
  meio.append(b, sm); li.append(i, meio, em); li._e = e;
  const pgEl = b.querySelector(".prog"); if (pgEl) { pgEl.title = "Mostrar só " + pgEl.textContent; pgEl.addEventListener("click", (ev) => { ev.stopPropagation(); filtrar("prog", pgEl.textContent); }); }
  cid.title = "Mostrar só " + nomePais((e.pais || "BR").toUpperCase()); cid.addEventListener("click", (ev) => { ev.stopPropagation(); filtrar("pais", (e.pais || "BR").toUpperCase()); });
  if (filtro && !combina(e)) li.hidden = true;
  $("lista").prepend(li);
  if (novo) { li.classList.add("destaque"); setTimeout(() => li.classList.remove("destaque"), 2000); } // o mais novo fica em destaque por 2 s
  while ($("lista").children.length > 25) $("lista").lastChild.remove();
}
setInterval(() => ($("hora-agora").textContent = hora(Date.now())), 1000);

// ---------- Fila: um evento de cada vez ----------
const fila = []; let ocupado = false, mediaVenda = 0, nVendas = 0;
function proximo() {
  if (ocupado || !fila.length || replay) return;
  // modo vídeo: espera a cidade girar para a frente; aí ponto, som, lista e número acontecem juntos
  if (VIDEO() && !REDUZIR && fila[0].lon != null && combina(fila[0]) && !deFrente(fila[0].lon)) { clearTimeout(proximo.espera); proximo.espera = setTimeout(proximo, 250); return; }
  ocupado = true;
  const e = fila.shift(), rapido = fila.length > 2, temLugar = e.lat != null && e.lon != null, venda = e.tipo === "venda";
  // venda maior que a média das últimas: anéis maiores, brilho mais forte e som mais cheio
  let forca = 1;
  if (venda) {
    const c = e.comissao ?? comissaoDe(e) ?? e.valor ?? 0;
    if (nVendas) forca = clamp(c / mediaVenda, 0.8, 2.2);
    nVendas++; mediaVenda += (c - mediaVenda) / Math.min(nVendas, 20);
  }
  if (VIDEO()) { mostrarVideo(e, venda, forca, rapido); return; }
  const vira = REDUZIR ? 0 : rapido ? 0.9 : 1.6;
  if (temLugar && venda && !REDUZIR) mergulho = { t0: performance.now() / 1000, dur: vira + 3, forca: forca > 1.4 ? 0.34 : 0.26 };
  if (temLugar) { virarPara(e.lat, e.lon, vira); arco(e.lat, e.lon, venda ? COR.venda : COR.clique, performance.now() / 1000, vira); }
  setTimeout(() => {
    const t = performance.now() / 1000, cor = venda ? COR.venda : COR.clique;
    if (temLugar) {
      acender(e.lat, e.lon, cor, t, (venda ? 0.07 : 0.05) * Math.sqrt(forca));
      const voltas = forca > 1.4 ? [0, 0.3, 0.6, 0.9, 1.2] : [0, 0.35, 0.7];
      voltas.forEach((d) => anel(e.lat, e.lon, cor, t + d, 1.6 + 0.3 * (forca - 1), (venda ? 0.16 : 0.11) * forca));
      etiqueta(e, e.lat, e.lon, t); onda(e.lat, e.lon, t);
      if (venda && forca > 1.4) { fogos(e.lat, e.lon, t); setTimeout(() => fogos(e.lat, e.lon, performance.now() / 1000), 450); }
    }
    const cc = venda ? (e.comissao ?? comissaoDe(e) ?? e.valor) : comissaoDe(e);
    somarColuna(e, cc); if (venda) { aviso(e, cc); setTimeout(() => falar(`Nova venda${e.cidade ? " em " + e.cidade : ""}! ${cc != null ? "Mais " + dinheiro(cc) + "." : ""}`), 1100); }
    ultimo = e; if (!venda) tsCliques.push(e.ts || Date.now()); recentes.unshift(e); recentes.length = Math.min(recentes.length, 14); if (venda) montarTicker();
    naLista(e, true); somarEvento(e); tocar(venda ? (forca > 1.4 ? "vendaGrande" : "venda") : "clique");
    setTimeout(() => { ocupado = false; if (!fila.length) quieto = performance.now() / 1000; proximo(); }, rapido ? 1300 : 3200);
  }, vira * 1000);
}

// modo vídeo: o ponto acende onde o clique aconteceu, com anéis finos abrindo devagar; o globo não para de girar
let paisesVistos = null; // só comemora depois de saber quais países já venderam (vem do servidor)
function primeiraNoPais(e) {
  const p = (e.pais || "BR").toUpperCase();
  if (!paisesVistos || paisesVistos.has(p)) return false;
  paisesVistos.add(p); return true;
}
// avisos no topo (primeira venda no país, recorde, meta): um de cada vez, em fila, para nenhum apagar o outro
const filaAvisos = []; let avisoNaTela = false;
function avisoTela(html, bandeiraDe, nome) {
  filaAvisos.push({ html, bandeiraDe, nome }); if (!avisoNaTela) proximoAviso();
}
function proximoAviso() {
  const a = filaAvisos.shift(), b = $("estreia");
  if (!a) { avisoNaTela = false; b.hidden = true; return; }
  avisoNaTela = true; b.innerHTML = ""; const bd = a.bandeiraDe ? bandeira(a.bandeiraDe) : null; if (bd) b.append(bd);
  const tx = document.createElement("span"); tx.innerHTML = a.html; if (a.nome != null) tx.querySelector("b").textContent = a.nome; b.append(tx);
  b.hidden = false; b.classList.remove("mostra"); void b.offsetWidth; b.classList.add("mostra");
  setTimeout(proximoAviso, filaAvisos.length ? 3200 : 5200);
}
function fogosNoGlobo(n) { // fogos em vários pontos acesos do globo
  const ps = (mesInfo && mesInfo.pontos && mesInfo.pontos.length ? mesInfo.pontos : [[-23.55, -46.63]]).slice();
  for (let k = 0; k < n; k++) { const [la, lo] = ps[Math.floor(Math.random() * ps.length)]; setTimeout(() => fogos(la, lo, performance.now() / 1000), k * 260); }
}
function comemorarPais(e) {
  const p = (e.pais || "BR").toUpperCase(), t = performance.now() / 1000, cor = new THREE.Color(corMoeda(p));
  if (e.lat != null) {
    fogos(e.lat, e.lon, t); setTimeout(() => fogos(e.lat, e.lon, performance.now() / 1000), 500); setTimeout(() => fogos(e.lat, e.lon, performance.now() / 1000), 1100);
    for (let k = 0; k < 4; k++) anel(e.lat, e.lon, cor, t + k * 0.45, 2.6, 0.16 + k * 0.03, true, 0.6);
  }
  avisoTela("🎉 Primeira venda: <b></b>", p, nomePais(p));
  setTimeout(() => tocar("festa"), 250);
}
function mostrarVideo(e, venda, forca, rapido) {
  const t = performance.now() / 1000, cor = venda ? COR.venda : COR.clique, temLugar = e.lat != null && e.lon != null && combina(e);
  const estreia = venda && primeiraNoPais(e);
  if (estreia) comemorarPais(e);
  if (temLugar) {
    acender(e.lat, e.lon, cor, t, (venda ? 0.06 : 0.05) * Math.sqrt(forca), true);
    anel(e.lat, e.lon, new THREE.Color(0xe8f0ff), t, 2.4, 0.085 * Math.sqrt(forca), true, 0.55);
    anel(e.lat, e.lon, new THREE.Color(0xe8f0ff), t + 0.35, 2.4, 0.06 * Math.sqrt(forca), true, 0.4);
    anel(e.lat, e.lon, new THREE.Color(0xe8f0ff), t + 0.7, 2.4, 0.04 * Math.sqrt(forca), true, 0.3);
    if (venda && forca > 1.4) anel(e.lat, e.lon, cor, t + 1, 2.4, 0.12, true, 0.45);
    etiqueta(e, e.lat, e.lon, t);
    // rota do dinheiro: a comissão "viaja" da cidade da venda até você, na cor da moeda do país
    if (venda && !REDUZIR) arco(e.lat, e.lon, new THREE.Color(corMoeda(e.pais)), t + 0.5, 2.6, true);
  }
  const cc = venda ? (e.comissao ?? comissaoDe(e) ?? e.valor) : comissaoDe(e);
  somarColuna(e, cc);
  if (venda) setTimeout(() => falar(`Nova venda${e.cidade ? " em " + e.cidade : ""}! ${cc != null ? "Mais " + dinheiro(cc) + "." : ""}`), 1100);
  ultimo = e; if (!venda) tsCliques.push(e.ts || Date.now()); recentes.unshift(e); recentes.length = Math.min(recentes.length, 14);
  naLista(e, true); somarEvento(e); rankAoVivo(e, cc);
  if (combina(e)) { tocar(venda ? (forca > 1.4 ? "vendaGrande" : "venda") : "clique"); if (venda && (e.pais || "BR").toUpperCase() !== "BR") setTimeout(() => { SONS.sinos.volume = 0.45; tocarBase("sinos"); }, 170); }
  // intervalos irregulares, como vendas de verdade chegando
  setTimeout(() => { ocupado = false; if (!fila.length) quieto = performance.now() / 1000; proximo(); }, rapido ? 600 + Math.random() * 1500 : 1400 + Math.random() * 3600);
}

// ---------- Dados do servidor ----------
let ultimoId = 0, primeira = true, diaEventos = [], tsCliques = [], ultimo = null;
const recentes = [], extra = { visitas: null, semana: 0, mes: 0 };
const vendasHoje = [], inicioHoje = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return +d; };
const livre = () => !ocupado && !fila.length && !replay;
async function buscar() {
  try {
    const r = await fetch("/api/eventos" + (ultimoId ? `?desde=${ultimoId}` : ""), { cache: "no-store" });
    if (r.status === 401) { location.href = "/entrar"; return; }
    const d = await r.json();
    if (d.loja) $("nome").textContent = d.loja;
    cidadeDoDono(d.cidadeDono);
    if (typeof d.comissao === "number") pctComissao = d.comissao;
    if (d.categorias) pctCategorias = d.categorias;
    if (typeof d.meta === "number") meta = d.meta;
    if (typeof d.metaMesR === "number" && d.metaMesR > 0 && d.metaMesR !== metaMes) { metaMes = d.metaMesR; pintarMetaMes(); }
    if (typeof d.metaDiaR === "number" && d.metaDiaR > 0 && d.metaDiaR !== metaDiaS) { metaDiaS = d.metaDiaR; pintarMetaMes(); }
    if (d.vendasDia && livre()) hojeDoServidor(d.vendasDia);
    const novos = [];
    for (const e of d.eventos) {
      ultimoId = Math.max(ultimoId, e.id);
      if (primeira) { if (e.tipo === "venda" && e.ts >= inicioHoje()) { somarColuna(e, e.comissao ?? comissaoDe(e) ?? e.valor); vendasHoje.push(e); } naLista(e, false); if (e.lat != null) acender(e.lat, e.lon, e.tipo === "venda" ? COR.venda : COR.clique, -99); }
      else if (e.tipo === "venda" && e.ts < inicioHoje()) buscar.velhas = true; // relatório importado com venda de outro dia
      else novos.push(e);
    }
    if (buscar.velhas) { buscar.velhas = false; setTimeout(carregarNumeros, 1500); }
    if (!novos.length && livre()) { // só confia no total quando não há nada esperando animação
      nums.vendas = d.hoje.vendas;
      if (d.vendasDia && !buscar.vendasDia) { buscar.vendasDia = d.vendasDia; if (paisesVistos) for (const v of d.vendasDia) paisesVistos.add((v.pais || "BR").toUpperCase()); }
      if (d.vendasDia && !buscar.pontos) { buscar.pontos = true; for (const v of d.vendasDia) if (v.lat != null) acender(v.lat, v.lon, COR.venda, -99, 0.034); }
      if (d.vendasDia) { const cv = d.vendasDia.reduce((s, v) => s + (v.comissao ?? comissaoDe(v) ?? v.valor ?? 0), 0); if (Math.abs(cv - nums.comVendas) > 0.005) { nums.comVendas = cv; pintarNumero(); } }
    }
    primeira = false;
    for (const e of novos) if (e.tipo === "venda") vendasHoje.push(e);
    fila.push(...novos); proximo();
  } catch (err) {}
}
async function carregarNumeros() {
  if (!livre()) return;
  try {
    const [r1, r7, r30] = await Promise.all([1, 7, 30].map((d) => fetch(`/api/historico?dias=${d}`, { cache: "no-store" })));
    if (!r1.ok || !r7.ok || !r30.ok || !livre()) return;
    const [h1, h7, h30] = [await r1.json(), await r7.json(), await r30.json()];
    extra.visitas = h1.visitas ? h1.visitas.total : null; extra.semana = h7.total.cliques + simulado.cliques; extra.mes = h30.total.cliques + simulado.cliques;
    if (!livre()) return;
    const produtos = new Map((h1.produtos || []).map((x) => [x.produto, x.n]));
    for (const [k, n] of simulado.produtos) produtos.set(k, (produtos.get(k) || 0) + n);
    Object.assign(nums, {
      temPct: h1.total.comissao != null, comissao: (h1.total.comissao || 0) + simulado.comissao, cliques: h1.total.cliques + simulado.cliques,
      valor: h1.eventos.reduce((a, e) => a + (e.valor || 0), 0) + simulado.valor, produtos,
      porHora: h1.porHora.map((n, i) => n + simulado.porHora[i]), ontem: h1.anterior,
      porData: (h30.porData || Array(30).fill(0)).map((n, i) => (i === 29 ? n + simulado.cliques : n)),
    });
    if (h1.config && typeof h1.config.meta === "number") meta = h1.config.meta;
    nums.porHoraAntes = Array.isArray(h1.porHoraAntes) ? h1.porHoraAntes : null;
    diaEventos = h1.eventos || [];
    if (!carregarNumeros.pontos) { // todos os cliques de hoje ficam acesos no globo, como os pontinhos de pedidos do vídeo
      carregarNumeros.pontos = true;
      for (const e of diaEventos) if (e.lat != null && e.ts >= inicioHoje()) acender(e.lat, e.lon, COR.clique, -99, 0.03);
    }
    tsCliques = [...diaEventos.map((e) => e.ts), ...tsCliques.filter((x) => x > (diaEventos[0] ? diaEventos[0].ts : 0))];
    if (!ultimo && diaEventos[0]) ultimo = diaEventos[0];
    if (!recentes.length) recentes.push(...[...vendasHoje].reverse(), ...diaEventos.slice(0, 10));
    for (const c of colunas.values()) { c.n = c.sn; c.c = c.sc; }
    for (const x of h1.cidades || []) { const c = colunaPor(x.cidade, x.uf, x.lat, x.lon); c.n += x.n; c.c += x.comissao || 0; }
    montarMes(h30.cidades || []);
    try { const rm = await fetch("/api/mes", { cache: "no-store" }); if (rm.ok) { mesInfo = await rm.json(); rankExtra = []; if (!paisesVistos) { paisesVistos = new Set(mesInfo.paisesAntes || []); for (const v of buscar.vendasDia || []) paisesVistos.add((v.pais || "BR").toUpperCase()); } pintarRanks(); mesInfo.cliquesAntes = Math.max(0, mesInfo.cliques - h1.total.cliques); montarMes(mesCache); } } catch (e) {}
    requestAnimationFrame(() => requestAnimationFrame(() => { pintarTudo(); pintarNumero(); }));
    setTimeout(() => barras.forEach((b) => (b.style.transitionDelay = "0ms")), 1600);
  } catch (err) {}
}
odometro(nums.temPct ? dinheiro(0) : "0");
await carregarFotos(); setInterval(carregarFotos, 5 * 60000);
await carregarCambio(); await carregarAoVivo(); pintarFaixa();
setInterval(async () => { await carregarCambio(); await carregarAoVivo(); pintarFaixa(); }, 6 * 3600000);
setInterval(async () => { if (document.hidden) return; if (await carregarAoVivo()) pintarFaixa(); }, 60000); // cotação ao vivo a cada minuto
$("filtro").addEventListener("click", () => filtro && filtrar(filtro.tipo, filtro.valor));
// fechamento do dia: à meia-noite mostra o resumo do dia que terminou por 15 s
let retrato = null;
const tirarRetrato = () => { if (!VIDEO() || !nums.temPct) return; const d = new Date(); retrato = { data: chaveDia(), txt: d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }), total: confDia(), poss: possDia(), vendas: nums.vendas, paises: paisesHoje.size, meta: metaDia() }; };
function mostrarFechamento(r) {
  const el = $("fechamento"); if (!el || !r) return;
  $("fc-t").textContent = `Fechamento de ${r.txt}`;
  $("fc-v").textContent = dinheiro(Math.round(r.total * 100) / 100);
  $("fc-l").innerHTML = `${r.poss > 0 ? `<em>+ ${dinheiro(r.poss)} possíveis dos cliques (estimativa)</em>` : ""}<span><b>${inteiro(r.vendas)}</b> ${r.vendas === 1 ? "venda" : "vendas"}</span><span><b>${r.paises}</b> ${r.paises === 1 ? "país" : "países"}</span><span>${r.total >= r.meta ? "🎯 meta batida ✓" : `meta: ${Math.floor((r.total / r.meta) * 100)}%`}</span>`;
  el.hidden = false; el.classList.remove("mostra"); void el.offsetWidth; el.classList.add("mostra");
  if (r.total >= r.meta) { fogosNoGlobo(6); tocar("festa"); }
  clearTimeout(mostrarFechamento.t); mostrarFechamento.t = setTimeout(() => (el.hidden = true), 15000);
}
setInterval(() => { if (retrato && retrato.data !== chaveDia()) { const r = retrato; retrato = null; mostrarFechamento(r); setTimeout(tirarRetrato, 16000); } else tirarRetrato(); }, 15000);
if (new URLSearchParams(location.search).has("fechamento")) setTimeout(() => { tirarRetrato(); mostrarFechamento(retrato); }, 7000); // teste: ?fechamento=1
$("fechamento").addEventListener("click", () => ($("fechamento").hidden = true));
setInterval(() => { if (!document.hidden && !rzPausa && !filtro) rodar(); }, 10000);
$("rodizio").addEventListener("pointerenter", () => (rzPausa = true)); $("rodizio").addEventListener("pointerleave", () => (rzPausa = false));
$("total").addEventListener("click", trocarMoedaTotal);

// ---------- relatório do mês: página pronta para imprimir ou salvar em PDF ----------
function abrirRelatorio() {
  if (!mesInfo) { alert("Os números do mês ainda estão carregando. Tente de novo em alguns segundos."); return; }
  const w = window.open("", "_blank"); if (!w) { alert("O navegador bloqueou a janela do relatório. Libere pop-ups para este site."); return; }
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const R = (v) => dinheiro(r2(v)), agora = new Date(), mesN = nomeMes(), ano = agora.getFullYear();
  const soma = (m, k, c) => m.set(k, (m.get(k) || 0) + c);
  const progs = new Map(), paises = new Map(), ufs = new Map(), canais = new Map();
  for (const [si, c] of Object.entries(mesInfo.porSite || {})) soma(progs, programaOuPadrao(si), c);
  for (const [pa, c] of Object.entries(mesInfo.porPais || {})) soma(paises, pa, c);
  for (const [u, c] of Object.entries(mesInfo.porUF || {})) soma(ufs, u, c);
  for (const [o, c] of Object.entries(mesInfo.porOrigem || {})) soma(canais, o, c);
  for (const [si, pa, c, o, u] of rankExtra) { soma(progs, programaOuPadrao(si), c); soma(paises, pa, c); soma(canais, o || "", c); if (pa === "BR" && u) soma(ufs, u, c); }
  const prods = new Map(Object.entries(mesInfo.porProduto || {}).map(([p, [n, c]]) => [p, { n, c }]));
  const conf = confMes(), poss = possMes(), nV = (mesInfo.antesHoje.vendas || 0) + nums.vendas, md = metaDia();
  const chave = (d) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const dd = []; for (let d = 1; d <= agora.getDate(); d++) { const x = new Date(ano, agora.getMonth(), d); dd.push([d, d === agora.getDate() ? confDia() : (mesInfo.dias || {})[chave(x)] || 0]); }
  const melhor = dd.reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]), batidos = dd.filter(([, v]) => v >= md).length;
  const maxD = Math.max(md, ...dd.map(([, v]) => v)), bw = 640 / diasNoMes();
  const mx0 = Math.max(md, ...dd.map(([, v]) => v), ...(() => { const r = []; for (let d = 1; d <= new Date(ano, agora.getMonth(), 0).getDate() && d <= diasNoMes(); d++) r.push((mesInfo.dias || {})[chave(new Date(ano, agora.getMonth() - 1, d))] || 0); return r; })());
  const barras = dd.map(([d, v]) => `<g><title>${d}/${agora.getMonth() + 1} · ${R(v)}</title><rect x="${(d - 1) * bw + 2}" y="${150 - (v / mx0) * 130}" width="${bw - 4}" height="${Math.max(1, (v / mx0) * 130)}" rx="3" fill="${v >= md ? "#13a85a" : "#9fdcbc"}"/>${d % 5 === 0 || d === 1 ? `<text x="${(d - 0.5) * bw}" y="166" text-anchor="middle">${d}</text>` : ""}</g>`).join("");
  const iniA = new Date(ano, agora.getMonth() - 1, 1), antD = [];
  for (let d = 1; d <= new Date(ano, agora.getMonth(), 0).getDate() && d <= diasNoMes(); d++) antD.push((mesInfo.dias || {})[chave(new Date(iniA.getFullYear(), iniA.getMonth(), d))] || 0);
  const maxT = Math.max(maxD, ...antD), escala = (v) => 150 - (v / maxT) * 130;
  const linhaAnt = antD.some((v) => v > 0) ? `<polyline points="${antD.map((v, i) => `${(i + 0.5) * bw},${escala(v)}`).join(" ")}" fill="none" stroke="#9aa7b8" stroke-width="1.6" stroke-linejoin="round"/>` : "";
  const yMeta = escala(md);
  const tabela = (tit, m, nome, n = 8) => { const t = [...m.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).slice(0, n); const tot = t.reduce((a, [, c]) => a + c, 0) || 1;
    return `<section><h3>${tit}</h3>${t.length ? `<table>${t.map(([k, c]) => `<tr><td>${nome(k)}</td><td class="n">${R(c)}</td><td class="p">${Math.round((c / tot) * 100)}%</td></tr>`).join("")}</table>` : `<p class="vz">Sem dados neste mês.</p>`}</section>`; };
  const bd = (k) => (/^[A-Z]{2}$/.test(k) ? `<img src="https://flagcdn.com/w40/${k.toLowerCase()}.png" alt="" width="18" height="13"> ` : "");
  let fx = "";
  if ((mesInfo.estrangeiras || []).length && cambio) { let a = 0, e = 0; for (const [mo, o, b] of mesInfo.estrangeiras) { if (!cambio[mo]) continue; a += o / cambio[mo]; e += b; } const df = r2(a - e); fx = `<p class="nota">💱 Comissões em moeda estrangeira: entraram <b>${R(e)}</b>; hoje valem <b>${R(a)}</b> (${df >= 0 ? "+" : "−"}${R(Math.abs(df))} de câmbio).</p>`; }
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de ${mesN} de ${ano}</title><style>
  *{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#07101c;background:#eef2f6}
  .pg{max-width:820px;margin:24px auto;background:#fff;padding:40px 44px;border-radius:14px;box-shadow:0 6px 30px rgba(7,16,28,.08)}
  header{display:flex;align-items:center;gap:14px;border-bottom:3px solid #2bff88;padding-bottom:14px}header img{width:46px;height:46px;border-radius:50%}
  h1{margin:0;font-size:24px;letter-spacing:-.02em}h1+p{margin:2px 0 0;color:#5a6b80;font-size:13px}
  .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:22px 0}.k{border:1px solid #e1e7ee;border-radius:12px;padding:12px 14px}
  .k small{display:block;font-size:10.5px;letter-spacing:.08em;color:#5a6b80;font-weight:700;text-transform:uppercase}.k b{display:block;font-size:22px;margin-top:4px;letter-spacing:-.02em}.k span{font-size:12px;color:#5a6b80}
  .k.g{background:#07101c;color:#fff;border-color:#07101c}.k.g small,.k.g span{color:#9fb3cc}.k.g b{color:#2bff88;font-size:26px}
  .nota{background:#fff8e6;border:1px solid #f3dc9a;border-radius:10px;padding:10px 14px;font-size:13px;margin:10px 0}
  h3{font-size:13px;letter-spacing:.06em;text-transform:uppercase;margin:0 0 8px;color:#07101c}
  .grade{display:grid;grid-template-columns:1fr 1fr;gap:18px 28px;margin-top:18px}section{break-inside:avoid}
  table{width:100%;border-collapse:collapse;font-size:13px}td{padding:6px 0;border-bottom:1px solid #edf1f5}td.n{text-align:right;font-weight:700;white-space:nowrap}td.p{text-align:right;color:#5a6b80;width:44px}
  td img{vertical-align:-2px;border-radius:2px}.vz{color:#8a99ab;font-size:13px}
  svg{width:100%;height:auto;margin-top:6px}svg text{font-size:10px;fill:#5a6b80}
  .bt{position:fixed;right:20px;top:20px;background:#2bff88;color:#07101c;border:0;border-radius:999px;padding:11px 18px;font:700 14px Inter,system-ui,sans-serif;cursor:pointer}
  .leg{font-size:11.5px;color:#5a6b80;margin:4px 0 0;display:flex;align-items:center;gap:6px}.leg i{display:inline-block;width:14px;height:8px;border-radius:2px}.lg-v{background:#13a85a}.lg-c{height:2px!important;background:#9aa7b8;margin-left:10px}
  footer{margin-top:26px;font-size:11px;color:#8a99ab;text-align:center}
  @media print{body{background:#fff}.pg{box-shadow:none;margin:0;padding:0;max-width:none}.bt{display:none}.k.g{-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{margin:16mm}}
  </style></head><body><button class="bt" type="button">Imprimir ou salvar em PDF</button><div class="pg">
  <header><img src="${location.origin}/logo.png" alt=""><div><h1>Relatório de ${mesN} de ${ano}</h1><p>${esc($("nome").textContent)} · parcial até ${agora.toLocaleDateString("pt-BR")} às ${hora(agora)} (dia ${agora.getDate()} de ${diasNoMes()})</p></div></header>
  <div class="kpis">
    <div class="k g"><small>Comissão confirmada</small><b>${R(conf)}</b><span>${Math.floor((conf / metaMes) * 100)}% da meta de ${R(metaMes)}</span></div>
    <div class="k"><small>Vendas</small><b>${inteiro(nV)}</b><span>comissão média ${nV ? R(conf / nV) : "—"}</span></div>
    <div class="k"><small>Ritmo do mês</small><b>${R((conf / Math.max(1, (Date.now() - mesInfo.inicio) / 86400000)) * diasNoMes())}</b><span>se continuar assim</span></div>
    <div class="k"><small>Melhor dia</small><b>${melhor[1] > 0 ? R(melhor[1]) : "—"}</b><span>${melhor[1] > 0 ? `dia ${melhor[0]}` : ""}</span></div>
    <div class="k"><small>Dias batendo a meta</small><b>${batidos} de ${dd.length}</b><span>meta do dia ${R(md)}</span></div>
    <div class="k"><small>Países · programas</small><b>${paises.size} · ${progs.size}</b><span>com venda no mês</span></div>
  </div>
  ${poss > 0 ? `<p class="nota">⏳ Além disso, <b>${R(poss)}</b> de comissão <b>possível</b> dos cliques em Comprar. É só estimativa: entra na conta apenas quando a venda é confirmada.</p>` : ""}${fx}
  <section><h3>Comissão confirmada por dia</h3><svg viewBox="0 0 640 172" role="img" aria-label="Comissão confirmada por dia">${barras}${linhaAnt}<line x1="0" x2="640" y1="${yMeta}" y2="${yMeta}" stroke="#07101c" stroke-dasharray="4 4" stroke-width="1"/><text x="636" y="${yMeta - 4}" text-anchor="end">meta ${R(md)}</text></svg><p class="leg"><i class="lg-v"></i>${mesN} (comissão confirmada) ${linhaAnt ? `<i class="lg-c"></i>${nomeMes(-1)}, no mesmo dia` : ""}</p></section>
  <div class="grade">
    ${tabela("Programas", progs, esc)}${tabela("Países", paises, (k) => bd(k) + esc(nomePais(k)))}
    ${tabela("Brasil por estado", ufs, (k) => esc(UFS[k] || k))}${tabela("Canais", canais, (k) => { const cv = (mesInfo.convOrigem || {})[k]; return esc(ICONES[k] ? ICONES[k][0] : k ? k[0].toUpperCase() + k.slice(1) : "Direto / outros") + (cv && cv[0] >= 10 && cv[1] <= cv[0] ? ` <small style="color:#5a6b80">· ${pctTxt(cv[1] / cv[0])} conv.</small>` : ""); })}
  </div>
  ${(() => { const st = mesInfo.situacao || {}; if (!SIT.some(([k]) => st[k])) return ""; const ar = mesInfo.aReceber || [0, 0];
    return `<section style="margin-top:18px"><h3>Situação das comissões do mês</h3><table>${SIT.filter(([k]) => st[k]).map(([k, nome]) => `<tr><td>${nome}</td><td class="p">${st[k][0]}×</td><td class="n">${R(st[k][1])}</td></tr>`).join("")}</table>${ar[1] > 0 ? `<p class="vz">A receber, de qualquer mês: <b>${R(ar[1])}</b> em ${ar[0]} ${ar[0] === 1 ? "venda" : "vendas"}.</p>` : ""}${(() => { const pv = previsaoPagamentos(); return pv.length ? `<h3 style="margin-top:12px">Próximos pagamentos (estimativa)</h3><table>${pv.slice(0, 8).map((x) => `<tr><td>${esc(x.prog)}</td><td class="p">${x.quando < Date.now() ? "atrasado?" : mesAno(x.quando)}</td><td class="n">${R(x.c)}</td></tr>`).join("")}</table><p class="vz">Prazo aproximado (Amazon: cerca de 60 dias depois do fim do mês; demais: cerca de 60 dias depois da venda). Confira no painel de cada programa.</p>` : ""; })()}</section>`; })()}
  ${(() => { const cp = Object.entries(mesInfo.convProduto || {}).filter(([, [c, v]]) => c >= 5 && v <= c); if (!cp.length) return "";
    return `<section style="margin-top:18px"><h3>Conversão: cliques em Comprar que viraram venda</h3><table><tr><td><b>Produto</b></td><td class="n">Cliques</td><td class="n">Vendas</td><td class="n">Conversão</td></tr>${cp.map(([p, [c, v]]) => `<tr><td>${esc(p)}</td><td class="n">${inteiro(c)}</td><td class="n">${v}</td><td class="n">${pctTxt(v / c)}</td></tr>`).join("")}</table></section>`; })()}
  <section style="margin-top:18px"><h3>Produtos campeões</h3>${prods.size ? `<table>${[...prods.entries()].sort((a, b) => b[1].c - a[1].c).slice(0, 8).map(([p, x]) => `<tr><td>${esc(p)}</td><td class="p">${x.n}×</td><td class="n">${R(x.c)}</td></tr>`).join("")}</table>` : `<p class="vz">Sem dados neste mês.</p>`}</section>
  <footer>Valores em reais. Vendas em outra moeda foram convertidas pela cotação do dia de cada venda.</footer>
  </div></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  w.document.querySelector(".bt").addEventListener("click", () => w.print());
}
$("b-rel").addEventListener("click", abrirRelatorio);
$("b-grav").addEventListener("click", alternarGravacao);
$("b-rot").addEventListener("click", rodarRoteiro);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {}); // permite instalar a Sala como app no celular

// ---------- atalhos de teclado ----------
document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) || ev.target.isContentEditable) return;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (k === "Escape" && !$("cfg").hidden) { fecharAjustes(); return; }
  if (k === "s") $("b-som").click();
  else if (k === "a") abrirAjustes();
  else if (k === "t") $("b-tv").click();
  else if (k === "r") abrirRelatorio();
  else if (k === "g" && VIDEO()) alternarGravacao();
  else if (k === "v" && VIDEO()) rodarRoteiro();
  else if (k === "Escape" && roteiro) pararRoteiro();
  else if (k === "ArrowRight" && VIDEO()) rodar(1);
  else if (k === "ArrowLeft" && VIDEO()) rodar(-1);
  else if (k === "Escape" && filtro) filtrar(filtro.tipo, filtro.valor);
  else if (k === "?" || k === "h") avisoTela("⌨️ <b>S</b> som · <b>T</b> TV · <b>R</b> relatório · <b>G</b> gravação · <b>V</b> roteiro de vídeo · <b>A</b> ajustes · <b>← →</b> painéis · <b>Esc</b> tira o filtro");
  else return;
  ev.preventDefault();
}); $("total").title = "Clique para ver em R$, US$ ou €";
const lerReais = (v) => Number(String(v).replace(/[^\d,]/g, "").replace(",", "."));
$("meta-dia").addEventListener("click", async () => {
  const v = prompt("Meta de cada dia, em reais (vale em todas as telas):", String(metaDiaS)); if (v == null) return;
  const n = lerReais(v); if (!(n > 0)) return;
  if (await salvarMeta("metaDiaR", n)) { metaDiaS = n; pintarMetaMes(); }
});
$("meta-mes").addEventListener("click", async () => {
  const v = prompt(`Meta de ${nomeMes()} em reais (vale em todas as telas):`, String(metaMes)); if (v == null) return;
  const n = lerReais(v); if (!(n > 0)) return;
  if (await salvarMeta("metaMesR", n)) { metaMes = n; pintarMetaMes(); }
});
if (moedaTotal !== "BRL") { mostrado = conv(confMes()); pintarNumero(); }
await buscar();
carregarNumeros();
setInterval(buscar, 4000);
setInterval(() => { if (!document.hidden) carregarNumeros(); }, 60000);

// gráfico: passar o mouse mostra o dia e quantos cliques teve
$("barras").addEventListener("pointermove", (ev) => {
  const r = $("barras").getBoundingClientRect(), i = clamp(Math.floor(((ev.clientX - r.left) / r.width) * 30), 0, 29);
  const dados = nums.porData.length === 30 ? nums.porData : Array(30).fill(0);
  barras.forEach((b, k) => b.classList.toggle("sel", k === i));
  const dica = $("dica-g"); dica.hidden = false;
  dica.textContent = `${i === 29 ? "Hoje" : diaDe(i)} · ${inteiro(dados[i])} ${dados[i] === 1 ? "clique" : "cliques"}`;
  dica.style.left = `${((i + 0.5) / 30) * 100}%`;
});
$("barras").addEventListener("pointerleave", () => { $("dica-g").hidden = true; barras.forEach((b) => b.classList.remove("sel")); });

// modo TV: tela cheia, sem botões, mouse some quando fica parado e a tela não apaga sozinha
let tvMouse = 0, travaTela = null;
async function manterAcesa() { try { if ("wakeLock" in navigator && !travaTela) { travaTela = await navigator.wakeLock.request("screen"); travaTela.addEventListener("release", () => (travaTela = null)); } } catch (e) {} }
function soltarTela() { try { if (travaTela) travaTela.release(); } catch (e) {} travaTela = null; }
document.addEventListener("visibilitychange", () => { if (!document.hidden && document.body.classList.contains("tv")) manterAcesa(); });
$("b-tv").addEventListener("click", async () => {
  document.body.classList.add("tv"); ajustar(); manterAcesa();
  try { await document.documentElement.requestFullscreen(); } catch (e) {}
  $("dica-tv").hidden = false; setTimeout(() => ($("dica-tv").hidden = true), 3500);
});
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) { pararRoteiro(); document.body.classList.remove("tv", "semcursor"); soltarTela(); ajustar(); } });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && document.body.classList.contains("tv")) { document.body.classList.remove("tv", "semcursor"); ajustar(); } });
document.addEventListener("pointermove", () => {
  document.body.classList.remove("semcursor"); clearTimeout(tvMouse);
  if (document.body.classList.contains("tv")) tvMouse = setTimeout(() => document.body.classList.add("semcursor"), 2500);
});

// simulação: só desenha, não grava nada
const TESTE = [["Curitiba", "PR", -25.43, -49.27], ["São Paulo", "SP", -23.55, -46.63], ["Recife", "PE", -8.05, -34.9], ["Porto Alegre", "RS", -30.03, -51.23],
  ["Belo Horizonte", "MG", -19.92, -43.94], ["Manaus", "AM", -3.12, -60.02], ["Goiânia", "GO", -16.68, -49.25], ["Salvador", "BA", -12.97, -38.5], ["Fortaleza", "CE", -3.73, -38.52]];
$("b-sim").addEventListener("click", () => {
  const [cidade, uf, lat, lon] = TESTE[Math.floor(Math.random() * TESTE.length)];
  fila.push({ teste: true, tipo: "clique", ts: Date.now(), produto: "Produto de teste", valor: [89.9, 59.9, 129.9][Math.floor(Math.random() * 3)], cidade, uf, pais: "BR", lat, lon });
  proximo();
});

// ---------- Clique numa coluna do globo: cartão da cidade ----------
const vCol = new THREE.Vector3(), vCam = new THREE.Vector3();
function colunaPerto(x, y) {
  let melhor = null, dm = 30 * 30; globo.updateMatrixWorld();
  for (const c of colunas.values()) {
    if (!c.m.visible) continue;
    for (const f of [0.5, 1]) {
      vCol.copy(c.m.position).multiplyScalar(1 + c.h * f).applyMatrix4(globo.matrixWorld);
      if (vCol.clone().sub(base.position).normalize().dot(vCam.copy(camera.position).sub(vCol).normalize()) < 0.1) continue;
      vCol.project(camera);
      const dx = (vCol.x * 0.5 + 0.5) * W - x, dy = (-vCol.y * 0.5 + 0.5) * H - y, d = dx * dx + dy * dy;
      if (d < dm) { dm = d; melhor = c; }
    }
  }
  return melhor;
}
function abrirCidade(c, x, y) {
  const card = $("cidade-card");
  $("cc-nome").textContent = c.cidade ? `${c.cidade}${c.uf ? ", " + c.uf : ""}` : "Local aproximado";
  $("cc-cliques").textContent = inteiro(c.n); $("cc-vendas").textContent = inteiro(c.vn);
  $("cc-com").textContent = nums.temPct ? dinheiro(c.c + c.vc) : "—";
  const prods = new Map();
  for (const e of [...diaEventos, ...vendasHoje, ...recentes]) if (e.cidade === c.cidade && (e.uf || "") === (c.uf || "")) prods.set(e.produto, (prods.get(e.produto) || 0) + 1);
  const ol = $("cc-prod"); ol.textContent = "";
  for (const [nome, n] of [...prods.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    const li = document.createElement("li"), img = fotoEl(nome, ""), sp = document.createElement("span"), em = document.createElement("em");
    if (img) li.append(img); sp.textContent = nome || "Produto"; em.textContent = `${n}×`; li.append(sp, em); ol.append(li);
  }
  card.hidden = false;
  const w = card.offsetWidth, h = card.offsetHeight;
  card.style.left = `${clamp(x + 18, 12, W - w - 12)}px`; card.style.top = `${clamp(y - h / 2, 70, H - h - 50)}px`;
}
canvas.addEventListener("click", (ev) => { const c = colunaPerto(ev.clientX, ev.clientY); if (c) abrirCidade(c, ev.clientX, ev.clientY); else $("cidade-card").hidden = true; });
let pertoT = 0;
canvas.addEventListener("pointermove", (ev) => { if (performance.now() - pertoT < 90) return; pertoT = performance.now(); canvas.style.cursor = colunaPerto(ev.clientX, ev.clientY) ? "pointer" : ""; });
$("cc-x").addEventListener("click", () => ($("cidade-card").hidden = true));
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") $("cidade-card").hidden = true; });

$("b-modo").addEventListener("click", () => {
  const v = !VIDEO(); document.body.classList.toggle("modo-video", v); localStorage.setItem("sala-modo", v ? "video" : "completo");
  pintarModo(); montarMes(mesCache); ajustar(); pintarTudo(); formaAtual = ""; pintarNumero();
  const tocando = !trilha.paused; trilha.volume = volT(); if (tocando) trilha.play().catch(() => {});
});
function pintarModo() {
  const v = VIDEO(), sp = document.querySelectorAll("#legenda span");
  $("nome").nextElementSibling.textContent = v ? "Painel de vendas" : "Sala de controle";
  $("dir").querySelector(".rot span").textContent = v ? "Atividade ao vivo" : "ATIVIDADE AO VIVO";
  if (sp.length === 3) { sp[0].lastChild.textContent = v ? `Vendas de ${nomeMes()}` : "Cliques do mês"; sp[1].lastChild.textContent = v ? "Cliques de hoje" : "Clique em Comprar"; sp[2].lastChild.textContent = v ? "Ao vivo" : "Venda confirmada"; } $("b-modo").title = VIDEO() ? "Mostrar todos os painéis (modo completo)" : "Voltar à tela limpa (modo vídeo)"; $("b-modo").querySelector(".longo").textContent = VIDEO() ? "▦ Modo completo" : "▢ Modo vídeo"; }
pintarModo();
$("data-hoje").textContent = new Date().toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");

// ---------- Replay do dia: tudo o que aconteceu hoje em 20 segundos ----------
function iniciarReplay() {
  if (replay || ocupado) return;
  const evs = [...diaEventos, ...vendasHoje].filter((e) => e.ts >= inicioHoje() && e.lat != null).sort((a, b) => a.ts - b.ts);
  if (!evs.length) { $("b-replay").title = "Ainda não há cliques hoje para o replay"; return; }
  replay = { evs, i: 0, t0: inicioHoje() + 6 * 3600000, t1: Math.max(Date.now(), evs[evs.length - 1].ts), ini: performance.now() / 1000 + 1.2, dur: 20, com: 0, n: 0, mostrado: -1 };
  replay.t0 = Math.min(replay.t0, evs[0].ts);
  for (const c of colunas.values()) c.r = 0;
  document.body.classList.add("replaying"); $("replay").hidden = false; $("aviso").hidden = true;
  virarPara(CASA.lat, CASA.lon, 1.2); odometro(nums.temPct ? dinheiro(0) : "0");
}
function passoReplay(t) {
  const r = replay, k = clamp((t - r.ini) / r.dur, 0, 1), agora = r.t0 + (r.t1 - r.t0) * k;
  while (r.i < r.evs.length && r.evs[r.i].ts <= agora && t >= r.ini) {
    const e = r.evs[r.i++], venda = e.tipo === "venda", c = venda ? (e.comissao ?? comissaoDe(e) ?? e.valor) : (e.comissao ?? comissaoDe(e));
    acender(e.lat, e.lon, venda ? COR.venda : COR.clique, t, venda ? 0.06 : 0.04);
    anel(e.lat, e.lon, venda ? COR.venda : COR.clique, t, 1.1, venda ? 0.13 : 0.07);
    colunaPor(e.cidade, e.uf, e.lat, e.lon).r += pontosDe(venda, c); if (venda || r.i % 4 === 0) onda(e.lat, e.lon, t);
    r.n++; if (c) r.com += c; if (venda) tocar("venda");
  }
  $("rp-hora").textContent = hora(agora); $("rp-barra").style.width = `${k * 100}%`;
  $("rp-n").textContent = `${inteiro(r.n)} ${r.n === 1 ? "evento" : "eventos"}`;
  if (r.n !== r.mostrado) { r.mostrado = r.n; odometro(nums.temPct ? dinheiro(r.com) : inteiro(r.n)); }
  if (k >= 1 && t - r.ini > r.dur + 2) {
    replay = null; document.body.classList.remove("replaying"); $("replay").hidden = true;
    formaAtual = ""; pintarNumero(); quieto = t; proximo();
  }
}
$("b-replay").addEventListener("click", iniciarReplay);

// ---------- Zoom: roda do mouse, dois dedos no celular; dois cliques voltam ao normal ----------
let zoomU = 1;
const zoomPara = (f) => { zoomU = clamp(zoomU * f, 0.5, 1.8); agito = performance.now() / 1000; };
canvas.addEventListener("wheel", (ev) => { ev.preventDefault(); zoomPara(Math.exp(clamp(ev.deltaY, -120, 120) * 0.0015)); }, { passive: false });
canvas.addEventListener("dblclick", () => { zoomU = 1; agito = performance.now() / 1000; });
let pinca = 0;
const distDedos = (ev) => Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
canvas.addEventListener("touchstart", (ev) => { if (ev.touches.length === 2) { pinca = distDedos(ev); arrasto = null; } }, { passive: true });
canvas.addEventListener("touchmove", (ev) => { if (ev.touches.length !== 2 || !pinca) return; ev.preventDefault(); const d = distDedos(ev); zoomPara(pinca / d); pinca = d; }, { passive: false });
canvas.addEventListener("touchend", (ev) => { if (ev.touches.length < 2) pinca = 0; }, { passive: true });
// arrastar com o mouse ou um dedo: gira o globo; ele volta a girar sozinho 3 s depois de soltar
let arrasto = null, soltouEm = -99;
canvas.addEventListener("pointerdown", (ev) => { if (ev.button !== 0 || pinca) return; arrasto = { x: ev.clientX, y: ev.clientY, lat: vista.lat, lon: vista.lon, moveu: false, id: ev.pointerId }; });
addEventListener("pointermove", (ev) => {
  if (!arrasto || ev.pointerId !== arrasto.id) return;
  const dx = ev.clientX - arrasto.x, dy = ev.clientY - arrasto.y;
  if (!arrasto.moveu && Math.abs(dx) + Math.abs(dy) < 5) return;
  arrasto.moveu = true; agito = performance.now() / 1000;
  const k = 0.28 * zoomU;
  vista.lon = ((arrasto.lon - dx * k + 540) % 360) - 180; vista.lat = clamp(arrasto.lat + dy * k, -60, 60);
});
const soltar = () => { if (arrasto?.moveu) soltouEm = performance.now() / 1000; arrasto = null; };
addEventListener("pointerup", soltar); addEventListener("pointercancel", soltar);

// ---------- Desenho ----------
const vTmp = new THREE.Vector3();
// economia de bateria: com o globo calmo (sem venda, giro, mergulho ou etiqueta na tela), desenha menos quadros por segundo
let agito = 0, naBateria = false;
try { if (navigator.getBattery) navigator.getBattery().then((b) => { const f = () => (naBateria = !b.charging); f(); b.addEventListener("chargingchange", f); }); } catch (e) {}
document.addEventListener("pointermove", () => (agito = performance.now() / 1000), { passive: true });
function quadro() {
  const t = performance.now() / 1000;
  if (giro || mergulho || ocupado || fila.length || etiquetas.length || t - INTRO0 < 4) agito = t;
  const calmo = t - agito > 6;
  if (calmo !== quadro.calmo) { quadro.calmo = calmo; document.body.dataset.calmo = calmo ? (naBateria ? "12" : "24") : ""; }
  if (calmo && t - (quadro.ult || 0) < 1 / (naBateria ? 12 : 24) - 0.003) { requestAnimationFrame(quadro); return; }
  quadro.ult = t;
  if (giro) {
    const k = eIO(clamp((t - giro.t0) / giro.dur, 0, 1));
    vista = { lat: giro.de.lat + (giro.para.lat - giro.de.lat) * k, lon: giro.de.lon + (giro.para.lon - giro.de.lon) * k };
    if (k >= 1) giro = null;
  } else if (arrasto?.moveu || t - soltouEm < 3) { quadro.tGiro = t; quadro.v = 0; // a pessoa está girando o globo com o mouse ou o dedo
  } else if (VIDEO() && !REDUZIR) { // modo vídeo: o globo gira sem parar, sempre no mesmo sentido e na mesma velocidade
    const dtg = Math.min(0.1, t - (quadro.tGiro || t)); quadro.tGiro = t;
    // tem evento esperando e a cidade está do outro lado: acelera de leve até ela aparecer, depois volta ao ritmo normal
    const esperando = !ocupado && fila.length && fila[0].lon != null && !deFrente(fila[0].lon);
    // balão na tela: o globo freia e espera parado, para a etiqueta não escorregar pelo mapa
    const balao = etiquetas.find((x) => t - x.t0 >= 0 && t - x.t0 < 4.2), comBalao = !!balao;
    const alvoV = comBalao ? 0 : esperando ? 48 : GIRO;
    quadro.v = (quadro.v ?? GIRO) + (alvoV - (quadro.v ?? GIRO)) * Math.min(1, dtg * (comBalao ? 6 : 2.2));
    vista.lon = ((vista.lon - quadro.v * dtg + 540) % 360) - 180; vista.lat += (CASA.lat + 4 - vista.lat) * 0.01;
    // com balão: volta suave até a cidade ficar de frente e segura ali
    if (balao && balao.lon != null) { const dl = ((balao.lon - vista.lon + 540) % 360) - 180; vista.lon += dl * Math.min(1, dtg * 2.4); }
  } else if (livre() && !REDUZIR) { // parado: volta devagar para o Brasil e balança de leve
    const alvo = { lat: CASA.lat + Math.sin(t * 0.05) * 4, lon: CASA.lon + Math.sin(t * 0.08) * 28 };
    const f = t - quieto > 2 ? 0.006 : 0;
    vista.lat += (alvo.lat - vista.lat) * f; vista.lon += (alvo.lon - vista.lon) * f;
  }
  // abertura: o globo vem de longe girando; venda: a câmera mergulha até a cidade e volta
  const ki = REDUZIR ? 1 : eOut(clamp((t - INTRO0) / 2.8, 0, 1));
  let z = alvoZ + (15 - alvoZ) * (1 - ki);
  if (mergulho) {
    const k = (t - mergulho.t0) / mergulho.dur;
    if (k >= 1) mergulho = null; else z *= 1 - mergulho.forca * (k < 0.3 ? eIO(k / 0.3) : k < 0.7 ? 1 : 1 - eIO((k - 0.7) / 0.3));
  }
  camera.position.z = z * zoomU;
  globo.rotation.set((vista.lat + (VIDEO() ? 3 : OLHAR)) * D2R, -(vista.lon - 150 * (1 - ki)) * D2R, 0); // olha um pouco de cima: as colunas de luz aparecem em pé
  // em tela larga o globo fica no meio do espaço entre as duas colunas
  base.position.x = largo ? (VIDEO() ? 0.3 : 0.02) : 0; base.position.y = largo ? (VIDEO() ? -0.06 : 0.1) : 0.18;
  pontosU.vid.value = esferaU.vid.value = atmosU.vid.value = estrelasU.vid.value = VIDEO() ? 1 : 0;
  pontosU.t.value = t; estrelasU.t.value = t;
  if (replay) passoReplay(t);
  const dt = Math.min(0.05, t - (quadro.tAnt || t)); quadro.tAnt = t;
  for (let i = faiscas.length - 1; i >= 0; i--) {
    const f = faiscas[i], k = (t - f.t0) / 2.4;
    if (k >= 1) { globo.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); faiscas.splice(i, 1); continue; }
    const pos = f.m.geometry.attributes.position;
    f.vel.forEach((v, j) => { v.addScaledVector(f.nrm, -0.45 * dt); pos.setXYZ(j, pos.getX(j) + v.x * dt, pos.getY(j) + v.y * dt, pos.getZ(j) + v.z * dt); });
    pos.needsUpdate = true; f.m.material.opacity = 1 - k * k;
  }
  for (let i = arcos.length - 1; i >= 0; i--) {
    const a = arcos[i], k = (t - a.t0) / a.dur, p = eIO(clamp(k, 0, 1)), fim = clamp((t - a.t0 - a.dur) / 1.2, 0, 1);
    if (a.cometa) { // a cauda escorre para dentro do destino; ao chegar, o ponto do dono pisca
      if (k >= 1.3) { globo.remove(a.m, a.cabeca, a.halo); a.m.geometry.dispose(); a.m.material.dispose(); a.cabeca.material.dispose(); a.halo.material.dispose(); arcos.splice(i, 1); continue; }
      const pc = k < 0 ? 0 : k <= 1 ? p : 1 + (k - 1) * 0.85;
      a.m.material.uniforms.p.value = Math.max(0.001, pc); a.m.material.uniforms.f.value = k < 0 ? 0 : 1;
      const pos = a.curva.getPointAt(clamp(p, 0, 1)), vis = k < 0 ? 0 : k < 1 ? 1 : 0;
      a.cabeca.position.copy(pos); a.halo.position.copy(pos); a.cabeca.material.opacity = vis; a.halo.material.opacity = 0.7 * vis;
      if (k >= 1 && !a.chegou) { a.chegou = true; acender(ORIGEM.lat, ORIGEM.lon, a.cor, t, 0.07, true); anel(ORIGEM.lat, ORIGEM.lon, a.cor, t, 1.4, 0.09, true, 0.8); tocar("moeda"); }
      continue;
    }
    if (fim >= 1) { globo.remove(a.m, a.cabeca); a.m.geometry.dispose(); a.m.material.dispose(); a.cabeca.material.dispose(); arcos.splice(i, 1); continue; }
    a.m.material.uniforms.p.value = Math.max(0.001, p); a.m.material.uniforms.f.value = 1 - fim;
    a.cabeca.position.copy(a.curva.getPointAt(p)); a.cabeca.material.opacity = k < 1 ? 1 : 0;
  }
  let maxP = 0; for (const c of colunas.values()) maxP = Math.max(maxP, pontosCol(c));
  for (const c of colunas.values()) {
    const p = pontosCol(c), alvo = p > 0 ? 0.02 + 0.26 * Math.sqrt(p / Math.max(maxP, 1e-6)) : 0;
    c.h += (alvo - c.h) * (REDUZIR ? 1 : 0.06);
    c.m.visible = !VIDEO() && c.h > 0.003; c.m.scale.y = Math.max(1e-4, c.h);
    c.m.material.uniforms.cor.value.copy(c.vn > 0 && !replay ? COR.venda : COR.clique);
  }
  for (const a of acesos) {
    if (a.suave) { // modo vídeo: acende rápido, dá uma piscada e fica aceso, um pouco mais fraco
      const k = Math.max(0, t - a.nasce), fl = Math.exp(-k * 3.2);
      const s = a.tam * (0.75 + 0.9 * fl); a.s.scale.set(s, s, 1); a.s.material.opacity = clamp(k / 0.12, 0, 1) * (0.7 + 0.3 * fl); continue;
    }
    const k = a.nasce < 0 ? 1 : clamp((t - a.nasce) / 0.35, 0, 1), pop = a.nasce < 0 ? 1 : 1 + 2.2 * (1 - eOut(k));
    const s = a.tam * pop * (a.nasce < 0 ? 0.7 : 1); a.s.scale.set(s, s, 1); a.s.material.opacity = a.nasce < 0 ? 0.75 : k;
  }
  for (let i = aneis.length - 1; i >= 0; i--) {
    const r = aneis[i], k = (t - r.t0) / r.dur;
    if (k > 1) { globo.remove(r.m); r.m.material.dispose(); aneis.splice(i, 1); continue; }
    r.m.visible = k >= 0; if (k >= 0) { const s = Math.max(1e-4, r.max * eOut(k)); r.m.scale.set(s, s, s); r.m.material.opacity = Math.pow(1 - k, 1.4) * r.forca; }
  }
  for (const c of mes.children) { const s = (0.02 + 0.035 * c.userData.k) * (0.85 + 0.15 * Math.sin(t * 1.5 + c.userData.k * 10)); c.scale.set(s, s, 1); }
  globo.updateMatrixWorld();
  for (let i = etiquetas.length - 1; i >= 0; i--) {
    const e = etiquetas[i], idade = t - e.t0;
    if (idade > 4.2) { e.d.remove(); etiquetas.splice(i, 1); continue; }
    vTmp.copy(e.p).applyMatrix4(globo.matrixWorld);
    const frente = vTmp.clone().sub(base.position).normalize().dot(camera.position.clone().sub(vTmp).normalize()) > 0.15;
    vTmp.project(camera);
    let ex = (vTmp.x * 0.5 + 0.5) * W, ey = (-vTmp.y * 0.5 + 0.5) * H;
    if (W < 600 && VIDEO()) { // celular: o balão nunca cobre os números do topo nem sai da tela
      const mm = $("mm-v"), lim = mm ? mm.getBoundingClientRect().bottom + 14 : 0;
      ey = Math.max(ey, lim + 26 + e.d.offsetHeight);
      ex = Math.max(-14, Math.min(ex, W - 30 - e.d.offsetWidth));
    }
    e.d.style.transform = VIDEO() ? `translate(${ex + 22}px, ${ey - 26}px) translateY(-100%)` : `translate(${ex + 14}px, ${ey}px) translateY(-50%)`;
    e.d.style.opacity = frente ? String(clamp(idade / 0.3, 0, 1) * clamp((4.2 - idade) / 0.6, 0, 1)) : "0";
  }
  composer.render();
  requestAnimationFrame(quadro);
}
// abertura: o globo chega de longe e os painéis entram um a um
INTRO0 = performance.now() / 1000 + 0.15;
if (!REDUZIR) {
  const pecas = [$("topo"), ...$("esq").children, $("rank"), $("dir"), ...$("baixo").children, $("ticker"), $("telemetria")].filter(Boolean);
  pecas.forEach((el, i) => { el.classList.add("surge"); el.style.animationDelay = `${0.9 + i * 0.08}s`; });
  setTimeout(() => pecas.forEach((el) => { el.classList.remove("surge"); el.style.animationDelay = ""; }), 4200);
}
quadro();
