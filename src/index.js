// Globo ao Vivo: servidor do painel (Cloudflare Workers + D1)
//
// POST /api/clique   o site da loja avisa um clique em Comprar (código em /botao.js)
// GET  /entrar       página de login;  POST /entrar confere a senha
// GET  /painel/      o globo (só com login)
// GET  /api/eventos  os cliques novos para o globo (só com login)
// GET  /sair         encerra o login
//
// Privacidade: não guarda IP, nome, e-mail nem endereço. Só cidade, estado, país,
// horário, produto e valor. A "chave" é um resumo anônimo usado só para não contar
// o mesmo clique duas vezes.

import { notificarTodos } from "./push.js";
import { receberVenda, integracoes, conectarML } from "./vendas.js";

const COOKIE = "globo";
const DIAS_LOGIN = 30;
const JANELA_REPETIDO = 15_000; // ms: o mesmo visitante clicando no mesmo produto
const ROBOS = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|whatsapp/i;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(segredo, texto) {
  const key = await crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(texto)));
}
const sha256 = async (texto) => hex(await crypto.subtle.digest("SHA-256", enc.encode(texto)));

function json(dados, status = 200, extra = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

// ---------- CORS: quais sites podem enviar cliques ----------
function origemPermitida(req, env) {
  const origem = req.headers.get("origin") || "";
  const lista = (env.SITES_PERMITIDOS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  if (!lista.length) return origem || "*";
  return lista.includes(origem) ? origem : null;
}
function cabecalhosCors(origem) {
  return {
    "access-control-allow-origin": origem,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

// ---------- Login ----------
// "Sair de todos os aparelhos" troca a versão: todo login feito antes deixa de valer.
async function versaoLogin(env) {
  return (await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'login_v'").first().catch(() => null))?.valor || "";
}
const textoToken = (exp, papel, v) => `painel.${exp}.${papel}` + (v ? "." + v : "");
async function criarToken(env, papel = "dono") {
  const exp = Date.now() + DIAS_LOGIN * 86400_000;
  return `${exp}.${papel}.${await hmac(env.SEGREDO, textoToken(exp, papel, await versaoLogin(env)))}`;
}
async function autenticado(req, env) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const partes = m[1].split(".");
  const v = await versaoLogin(env);
  if (partes.length === 2) { // login antigo (antes da senha da equipe): dono
    const [exp, assinatura] = partes;
    return !v && Number(exp) > Date.now() && (await hmac(env.SEGREDO, "painel." + exp)) === assinatura ? "dono" : false;
  }
  const [exp, papel, assinatura] = partes;
  if (!exp || !assinatura || !["dono", "equipe"].includes(papel) || Number(exp) < Date.now()) return false;
  return (await hmac(env.SEGREDO, textoToken(exp, papel, v))) === assinatura ? papel : false;
}
const iguais = (a, b) => { let dif = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i); return dif === 0; };
async function senhaConfere(env, senha) {
  // compara resumos de mesmo tamanho, para não vazar informação pelo tempo de resposta
  const digitada = await hmac(env.SEGREDO, "s." + senha);
  if (iguais(digitada, await hmac(env.SEGREDO, "s." + env.SENHA_PAINEL))) return "dono";
  const eq = await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'senha_equipe'").first().catch(() => null);
  if (eq && eq.valor && iguais(digitada, eq.valor)) return "equipe";
  return false;
}
function seguro(req) {
  return new URL(req.url).protocol === "https:" ? "; Secure" : "";
}

// ---------- Horário local (início do dia no fuso da loja) ----------
function inicioDoDia(fuso) {
  const agora = new Date();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: fuso, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(agora).map((x) => [x.type, x.value])
  );
  return agora.getTime() - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000 - agora.getMilliseconds();
}

// ---------- Rotas ----------
async function registrarClique(req, env, ctx) {
  const origem = origemPermitida(req, env);
  if (origem === null) return new Response("Site não permitido", { status: 403 });
  const cors = cabecalhosCors(origem);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: cors });
  if (ROBOS.test(req.headers.get("user-agent") || "")) return new Response(null, { status: 204, headers: cors });

  const texto = await req.text();
  if (texto.length > 2000) return new Response(null, { status: 413, headers: cors });
  let dados = {};
  try { dados = JSON.parse(texto); } catch { return new Response(null, { status: 400, headers: cors }); }

  const produto = String(dados.produto || "").trim().slice(0, 120) || "Produto";
  const valorNum = Number(String(dados.valor ?? "").replace(",", "."));
  const valor = Number.isFinite(valorNum) && valorNum >= 0 && valorNum < 1e7 ? Math.round(valorNum * 100) / 100 : null;

  const limpa = (v, n) => String(v || "").toLowerCase().replace(/[^a-z0-9à-ú _\-.]/g, "").trim().slice(0, n) || null;
  const origemClique = limpa(dados.origem, 30);
  const campanha = limpa(dados.campanha, 60);
  const categoria = String(dados.categoria || "").trim().slice(0, 40) || null;
  const linkAfiliado = /^https:\/\/[^\s]{5,300}$/.test(String(dados.link || "")) ? String(dados.link) : null;
  if (dados.foto) ctx.waitUntil(guardarFoto(env, produto, dados.foto));

  const cf = req.cf || {};
  const ip = req.headers.get("cf-connecting-ip") || "";
  const agora = Date.now();
  const chave = await sha256([ip, produto, new Date(agora).toISOString().slice(0, 10), env.SEGREDO].join("|"));

  const repetido = await env.DB.prepare("SELECT 1 FROM eventos WHERE chave = ? AND ts > ? LIMIT 1")
    .bind(chave, agora - JANELA_REPETIDO).first();
  if (!repetido) {
    let site = "";
    try { site = new URL(req.headers.get("origin") || req.headers.get("referer") || "").host; } catch {}
    const num = (v) => (v === undefined || v === null || v === "" || isNaN(+v) ? null : +v);
    await env.DB.prepare(
      "INSERT INTO eventos (ts, tipo, produto, valor, cidade, uf, estado, pais, lat, lon, site, chave, origem, campanha, categoria) VALUES (?, 'clique', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(agora, produto, valor, cf.city || null, cf.regionCode || null, cf.region || null, cf.country || null,
      num(cf.latitude), num(cf.longitude), site.slice(0, 120), chave, origemClique, campanha, categoria).run();
    // avisa os celulares inscritos, sem atrasar a resposta para o site
    if (linkAfiliado) ctx.waitUntil(guardarLink(env, linkAfiliado, produto));
    const cfg = await lerConfig(env);
    const c = comissaoDe(cfg, valor, categoria);
    const hojeN = (await env.DB.prepare("SELECT COUNT(*) AS n FROM eventos WHERE ts >= ? AND tipo = 'clique'").bind(inicioDoDia(env.FUSO || "America/Sao_Paulo")).first()).n;
    const preco = c != null ? `: + ${brl(c)} possível` : "";
    const lugar = cf.city ? `${cf.city}${cf.regionCode ? ", " + cf.regionCode : ""} (aprox.)` : "local não identificado";
    const veio = origemClique && NOMES_ORIGEM[origemClique] && !["direto", "site", "outro"].includes(origemClique) ? ` · veio do ${NOMES_ORIGEM[origemClique]}` : "";
    if (!emSilencio(cfg, env)) ctx.waitUntil(notificarTodos(env, {
      titulo: "💲 Clique em Comprar" + preco,
      corpo: `${produto} · ${lugar}${veio}.${c != null ? " Vira comissão se a compra acontecer." : ""}`,
      tag: "clique-" + agora,
      hoje: hojeN,
    }, new URL(req.url).origin));
    if (cfg.alertaAlta !== false) ctx.waitUntil(alertaEmAlta(env, cfg, produto, agora, new URL(req.url).origin));
  }
  return new Response(null, { status: 204, headers: cors });
}

// comissão em moeda estrangeira: guarda o valor original e a cotação, e grava a comissão já em reais
let colunasMoeda = false;
async function garantirColunasMoeda(env) {
  if (colunasMoeda) return;
  for (const col of ["moeda TEXT", "comissao_orig REAL", "cotacao REAL", "status TEXT"]) { // status: pendente, aprovada, paga ou cancelada
    try { await env.DB.prepare(`ALTER TABLE vendas ADD COLUMN ${col}`).run(); } catch (e) { /* já existe */ }
  }
  try { await env.DB.prepare("CREATE INDEX IF NOT EXISTS eventos_chave ON eventos (chave)").run(); } catch (e) {}
  colunasMoeda = true;
}
// quantos reais vale 1 unidade da moeda agora (cotação ao vivo; se falhar, a diária)
const cotacoes = new Map();
async function cotacaoEmReais(moeda) {
  const m = String(moeda || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(m) || m === "BRL") return 1;
  const c = cotacoes.get(m); if (c && Date.now() - c.ts < 5 * 60000) return c.v;
  let v = null;
  try { const r = await fetch(`https://economia.awesomeapi.com.br/json/last/${m}-BRL`); if (r.ok) { const d = await r.json(); const x = Object.values(d)[0]; if (x && +x.bid > 0) v = +x.bid; } } catch (e) {}
  if (!v) { try { const r = await fetch("https://open.er-api.com/v6/latest/BRL"); if (r.ok) { const d = await r.json(); if (d.rates && d.rates[m] > 0) v = 1 / d.rates[m]; } } catch (e) {} }
  if (v) cotacoes.set(m, { v, ts: Date.now() });
  return v;
}

// venda cancelada pelo programa (devolução) some do painel e das somas
const SEM_CANCELADA = "NOT EXISTS (SELECT 1 FROM vendas c WHERE c.chave = eventos.chave AND eventos.tipo = 'venda' AND c.status = 'cancelada')";
async function listarEventos(req, env) {
  await garantirColunasMoeda(env);
  const desde = Math.max(0, parseInt(new URL(req.url).searchParams.get("desde") || "0", 10) || 0);
  const campos = "id, ts, tipo, produto, valor, cidade, uf, estado, pais, lat, lon, origem, categoria, site,"
    + " (SELECT comissao FROM vendas WHERE vendas.chave = eventos.chave AND eventos.tipo = 'venda') AS comissao,"
    + " (SELECT moeda FROM vendas WHERE vendas.chave = eventos.chave AND eventos.tipo = 'venda') AS moeda,"
    + " (SELECT comissao_orig FROM vendas WHERE vendas.chave = eventos.chave AND eventos.tipo = 'venda') AS comissaoOrig";
  const { results } = desde
    ? await env.DB.prepare(`SELECT ${campos} FROM eventos WHERE id > ? AND ${SEM_CANCELADA} ORDER BY id ASC LIMIT 50`).bind(desde).all()
    : await env.DB.prepare(`SELECT ${campos} FROM eventos WHERE ${SEM_CANCELADA} ORDER BY id DESC LIMIT 12`).all();
  const eventos = desde ? results : results.reverse();
  const inicio = inicioDoDia(env.FUSO || "America/Sao_Paulo");
  const { results: soma } = await env.DB.prepare(
    `SELECT tipo, COUNT(*) AS n, COALESCE(SUM(valor), 0) AS total FROM eventos WHERE ts >= ? AND ${SEM_CANCELADA} GROUP BY tipo`
  ).bind(inicio).all();
  const hoje = { cliques: 0, valorCliques: 0, vendas: 0, valorVendas: 0 };
  for (const s of soma) {
    if (s.tipo === "clique") { hoje.cliques = s.n; hoje.valorCliques = s.total; }
    if (s.tipo === "venda") { hoje.vendas = s.n; hoje.valorVendas = s.total; }
  }
  // vendas de hoje (para a Sala de controle somar a comissão de cada venda no total do dia)
  const { results: vendasDia } = await env.DB.prepare(
    "SELECT eventos.valor, eventos.categoria, eventos.lat, eventos.lon, eventos.site, eventos.pais, eventos.produto, eventos.origem, vendas.comissao FROM eventos LEFT JOIN vendas ON vendas.chave = eventos.chave WHERE eventos.tipo = 'venda' AND eventos.ts >= ? AND COALESCE(vendas.status, '') <> 'cancelada' LIMIT 1000"
  ).bind(inicio).all();
  const cfg = await lerConfig(env);
  return json({ eventos, hoje, vendasDia, comissao: cfg.comissao, categorias: cfg.categorias, meta: cfg.meta, metaDiaR: cfg.metaDiaR, metaMesR: cfg.metaMesR, loja: cfg.nomeLoja || env.NOME_LOJA || "",
    aparencia: { tema: cfg.tema || "real", cor: cfg.cor || "", logoV: cfg.logoV || 0 }, cidadeDono: cfg.cidadeDono || null, vapid: env.VAPID_PUBLICA || "", agora: Date.now() });
}

// ---------- Ajustes, comissão e histórico ----------
const NOMES_ORIGEM = { instagram: "Instagram", tiktok: "TikTok", whatsapp: "WhatsApp", facebook: "Facebook", google: "Google",
  youtube: "YouTube", pinterest: "Pinterest", kwai: "Kwai", direto: "acesso direto", site: "próprio site", outro: "outro site" };
const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const PADRAO = { comissao: 0, categorias: {}, meta: 0, metaDiaR: 1000, metaMesR: 30000, silencio: false, silencioDe: 23, silencioAte: 7, resumo: true, alertaAlta: true, alertaParado: 6, alertaVendasDias: 2, contador: false, contadorMinimo: 5 };

async function lerConfig(env) {
  const { results } = await env.DB.prepare("SELECT chave, valor FROM ajustes WHERE chave IN ('comissao', 'config')").all();
  const cfg = { ...PADRAO };
  for (const r of results) {
    if (r.chave === "comissao") cfg.comissao = Number(r.valor) || 0;
    if (r.chave === "config") { try { Object.assign(cfg, JSON.parse(r.valor)); } catch {} }
  }
  return cfg;
}
function comissaoDe(cfg, valor, categoria) {
  const pct = (categoria && Number(cfg.categorias?.[categoria])) || cfg.comissao;
  return pct && valor != null ? Math.round(valor * pct) / 100 : null;
}
function horaLocal(env, ts = Date.now()) {
  return +new Intl.DateTimeFormat("en-US", { timeZone: env.FUSO || "America/Sao_Paulo", hourCycle: "h23", hour: "2-digit" }).format(new Date(ts));
}
function emSilencio(cfg, env) {
  if (!cfg.silencio) return false;
  const h = horaLocal(env), de = +cfg.silencioDe, ate = +cfg.silencioAte;
  return de === ate ? false : de < ate ? h >= de && h < ate : h >= de || h < ate;
}

async function salvarAjustes(req, env) {
  let d = {};
  try { d = await req.json(); } catch { return json({ erro: "dados" }, 400); }
  const cfg = await lerConfig(env);
  const pct = (v) => { const n = Math.round(Number(String(v ?? "").replace(",", ".")) * 100) / 100; return Number.isFinite(n) && n > 0 && n <= 100 ? n : null; };
  if ("comissao" in d) {
    const n = pct(d.comissao);
    if (n == null) return json({ erro: "Use uma porcentagem entre 0,01 e 100." }, 400);
    cfg.comissao = n;
    await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('comissao', ?)").bind(String(n)).run();
  }
  if (d.categorias && typeof d.categorias === "object") {
    cfg.categorias = {};
    for (const [k, v] of Object.entries(d.categorias).slice(0, 40)) { const n = pct(v); if (n != null) cfg.categorias[String(k).slice(0, 40)] = n; }
  }
  if ("meta" in d) cfg.meta = Math.max(0, Math.min(100000, parseInt(d.meta, 10) || 0));
  // metas em reais da Sala de controle (valem em todas as telas)
  const reais = (v) => { const n = Math.round(Number(String(v ?? "").replace(",", ".")) * 100) / 100; return Number.isFinite(n) && n > 0 && n <= 100000000 ? n : null; };
  if ("metaDiaR" in d) { const n = reais(d.metaDiaR); if (n == null) return json({ erro: "Meta inválida." }, 400); cfg.metaDiaR = n; }
  if ("metaMesR" in d) { const n = reais(d.metaMesR); if (n == null) return json({ erro: "Meta inválida." }, 400); cfg.metaMesR = n; }
  if ("silencio" in d) cfg.silencio = !!d.silencio;
  if ("silencioDe" in d) cfg.silencioDe = Math.max(0, Math.min(23, parseInt(d.silencioDe, 10) || 0));
  if ("silencioAte" in d) cfg.silencioAte = Math.max(0, Math.min(23, parseInt(d.silencioAte, 10) || 0));
  if ("resumo" in d) cfg.resumo = !!d.resumo;
  if ("alertaAlta" in d) cfg.alertaAlta = !!d.alertaAlta;
  if ("alertaParado" in d) cfg.alertaParado = Math.max(0, Math.min(48, parseInt(d.alertaParado, 10) || 0));
  if ("alertaVendasDias" in d) cfg.alertaVendasDias = Math.max(0, Math.min(30, parseInt(d.alertaVendasDias, 10) || 0));
  if ("contador" in d) cfg.contador = !!d.contador;
  // aparência do painel: tema do globo, cor da marca, nome e logo
  if ("tema" in d && ["real", "noite", "dia", "neon"].includes(d.tema)) cfg.tema = d.tema;
  if ("cor" in d) cfg.cor = /^#[0-9a-f]{6}$/i.test(String(d.cor)) ? String(d.cor).toLowerCase() : "";
  if ("nomeLoja" in d) cfg.nomeLoja = String(d.nomeLoja || "").replace(/[<>]/g, "").trim().slice(0, 40);
  // cidade do dono: onde o cometa de cada venda chega (vazio = São Paulo)
  if ("cidadeDono" in d) { const c = d.cidadeDono || {}, lat = +c.lat, lon = +c.lon; cfg.cidadeDono = c.nome && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { nome: String(c.nome).replace(/[<>]/g, "").slice(0, 40), lat, lon } : null; }
  if ("logo" in d) {
    const logo = String(d.logo || "");
    if (!logo) { await env.DB.prepare("DELETE FROM ajustes WHERE chave = 'logo'").run(); cfg.logoV = 0; }
    else if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(logo) && logo.length < 400_000) {
      await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('logo', ?)").bind(logo).run();
      cfg.logoV = Date.now();
    } else return json({ erro: "Use uma imagem PNG, JPG ou WebP de até 250 KB." }, 400);
  }
  if ("contadorMinimo" in d) cfg.contadorMinimo = Math.max(1, Math.min(1000, parseInt(d.contadorMinimo, 10) || 5));
  const { comissao, ...resto } = cfg;
  await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('config', ?)").bind(JSON.stringify(resto)).run();
  return json({ ok: true, ...cfg });
}

async function lerPeriodo(env, dias, site, voltar = 0) {
  const fim = inicioDoDia(env.FUSO || "America/Sao_Paulo") + 86400000 - voltar * dias * 86400000;
  const inicio = fim - dias * 86400000;
  const { results } = await env.DB.prepare(
    `SELECT id, ts, produto, valor, cidade, uf, estado, pais, lat, lon, origem, campanha, categoria, site FROM eventos
     WHERE ts >= ? AND ts < ? AND tipo = 'clique' ${site ? "AND site = ?" : ""} ORDER BY ts DESC LIMIT 5000`
  ).bind(...(site ? [inicio, fim, site] : [inicio, fim])).all();
  return results;
}

// mês até agora (para a Sala de controle): comissão dos cliques + vendas, vendas no globo e o mesmo período do mês passado
async function resumoMes(env) {
  await garantirColunasMoeda(env);
  const fuso = env.FUSO || "America/Sao_Paulo", cfg = await lerConfig(env);
  const diaDe = (ts) => +new Intl.DateTimeFormat("en-US", { timeZone: fuso, day: "numeric" }).format(new Date(ts));
  const hoje0 = inicioDoDia(fuso), agora = Date.now();
  const inicio = hoje0 - (diaDe(agora) - 1) * 86400000;
  const inicioAnt = inicio - diaDe(inicio - 43200000) * 86400000; // dia 1º do mês passado
  const fimAnt = inicioAnt + (agora - inicio); // mesmo pedaço do mês passado (ex.: 1º a 10)
  const somar = async (de, ate) => {
    const { results: cl } = await env.DB.prepare("SELECT valor, categoria, origem, produto FROM eventos WHERE tipo = 'clique' AND ts >= ? AND ts < ? LIMIT 20000").bind(de, ate).all();
    const { results: vd } = await env.DB.prepare(
      "SELECT eventos.valor, eventos.categoria, eventos.lat, eventos.lon, eventos.site, eventos.pais, eventos.uf, eventos.produto, eventos.origem, vendas.comissao FROM eventos LEFT JOIN vendas ON vendas.chave = eventos.chave WHERE eventos.tipo = 'venda' AND eventos.ts >= ? AND eventos.ts < ? AND COALESCE(vendas.status, '') <> 'cancelada' LIMIT 5000"
    ).bind(de, ate).all();
    const comCliques = cl.reduce((a, e) => a + (comissaoDe(cfg, e.valor, e.categoria) || 0), 0);
    const comVendas = vd.reduce((a, v) => a + (v.comissao ?? comissaoDe(cfg, v.valor, v.categoria) ?? v.valor ?? 0), 0);
    return { cliques: cl.length, comCliques: Math.round(comCliques * 100) / 100, vendas: vd.length, comVendas: Math.round(comVendas * 100) / 100, vd, cl };
  };
  const [mes, ant, antesHoje] = await Promise.all([somar(inicio, agora + 60000), somar(inicioAnt, fimAnt), somar(inicio, hoje0)]);
  // comissão do mês por site (programa de afiliado) e por país, para os rankings da Sala de controle
  const porSite = {}, porPais = {}, porOrigem = {}, porUF = {}, porProduto = {};
  for (const v of mes.vd) {
    const c = v.comissao ?? comissaoDe(cfg, v.valor, v.categoria) ?? v.valor ?? 0, si = v.site || "", pa = (v.pais || "BR").toUpperCase(), og = v.origem || "";
    porSite[si] = Math.round(((porSite[si] || 0) + c) * 100) / 100; porPais[pa] = Math.round(((porPais[pa] || 0) + c) * 100) / 100;
    porOrigem[og] = Math.round(((porOrigem[og] || 0) + c) * 100) / 100;
    if (pa === "BR" && v.uf) { const u = String(v.uf).toUpperCase(); porUF[u] = Math.round(((porUF[u] || 0) + c) * 100) / 100; } // Brasil por estado
    const pr = v.produto || "Produto", x = porProduto[pr] || [0, 0]; x[0]++; x[1] = Math.round((x[1] + c) * 100) / 100; porProduto[pr] = x;
  }
  // conversão: quantos cliques em Comprar viraram venda, por canal e por produto
  const convOrigem = {}, convProduto = {};
  const conta = (m, k, i) => { const x = m[k] || (m[k] = [0, 0]); x[i]++; };
  for (const e of mes.cl) { conta(convOrigem, e.origem || "", 0); conta(convProduto, e.produto || "Produto", 0); }
  for (const v of mes.vd) { conta(convOrigem, v.origem || "", 1); conta(convProduto, v.produto || "Produto", 1); }
  // situação das comissões: do mês e o que ainda falta receber (de qualquer data)
  const { results: st } = await env.DB.prepare("SELECT COALESCE(status, '') AS s, COUNT(*) AS n, SUM(comissao) AS c FROM vendas WHERE ts >= ? GROUP BY s").bind(inicio).all();
  const situacao = {}; for (const r of st) situacao[r.s || "sem"] = [r.n, Math.round((r.c || 0) * 100) / 100];
  const ar = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(comissao) AS c FROM vendas WHERE status IN ('pendente', 'aprovada')").first();
  const { results: rc } = await env.DB.prepare("SELECT eventos.site AS s, vendas.ts AS t, vendas.comissao AS c FROM vendas LEFT JOIN eventos ON eventos.chave = vendas.chave AND eventos.tipo = 'venda' WHERE vendas.status IN ('pendente', 'aprovada') ORDER BY vendas.ts LIMIT 3000").all();
  // países que já tiveram venda antes de hoje (para comemorar a primeira venda num país novo)
  const { results: pj } = await env.DB.prepare("SELECT DISTINCT UPPER(COALESCE(pais, 'BR')) AS p FROM eventos WHERE tipo = 'venda' AND ts < ? LIMIT 300").bind(hoje0).all();
  // comissão CONFIRMADA (só vendas) de cada dia dos últimos 60 dias até ontem; cliques não entram, porque são só estimativa:
  // serve para o alerta de recorde (melhor dia do mês) e para a sequência de dias batendo a meta
  const de60 = hoje0 - 62 * 86400000, dataDe = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" });
  const { results: lin } = await env.DB.prepare(
    "SELECT eventos.ts, eventos.tipo, eventos.valor, eventos.categoria, vendas.comissao FROM eventos LEFT JOIN vendas ON vendas.chave = eventos.chave WHERE eventos.ts >= ? AND eventos.ts < ? AND NOT (eventos.tipo = 'venda' AND COALESCE(vendas.status, '') = 'cancelada') LIMIT 60000"
  ).bind(de60, hoje0).all();
  const porDia = {}, dias = {}, pico = { horas: Array(24).fill(0), n: 0 };
  for (const e of lin) {
    const c = e.tipo === "venda" ? (e.comissao ?? comissaoDe(cfg, e.valor, e.categoria) ?? e.valor ?? 0) : (comissaoDe(cfg, e.valor, e.categoria) || 0);
    if (e.tipo === "venda") { pico.horas[horaLocal(env, e.ts)] += c; pico.n++; } // horário de pico das vendas (últimos 60 dias)
    if (e.tipo !== "venda") continue;
    const k = dataDe.format(new Date(e.ts)); dias[k] = Math.round(((dias[k] || 0) + c) * 100) / 100;
    if (e.ts >= inicio) { const d = diaDe(e.ts); porDia[d] = (porDia[d] || 0) + c; }
  }
  let melhorDia = { dia: 0, valor: 0 };
  for (const [d, v] of Object.entries(porDia)) if (v > melhorDia.valor) melhorDia = { dia: +d, valor: Math.round(v * 100) / 100 };
  // vendas do mês em moeda estrangeira (moeda, valor original, quanto entrou em reais no dia da venda) para o ganho de câmbio
  await garantirColunasMoeda(env);
  const { results: fx } = await env.DB.prepare("SELECT moeda, comissao_orig, comissao FROM vendas WHERE ts >= ? AND moeda IS NOT NULL AND moeda <> 'BRL' AND comissao_orig IS NOT NULL LIMIT 5000").bind(inicio).all();
  return json({
    inicio, cliques: mes.cliques, comCliques: mes.comCliques, vendas: mes.vendas, comVendas: mes.comVendas,
    pontos: mes.vd.filter((v) => v.lat != null).map((v) => [v.lat, v.lon]),
    anterior: { comissao: Math.round((ant.comCliques + ant.comVendas) * 100) / 100, cliques: ant.cliques, vendas: ant.vendas, comVendas: ant.comVendas },
    antesHoje: { comissao: Math.round((antesHoje.comCliques + antesHoje.comVendas) * 100) / 100, vendas: antesHoje.vendas, comVendas: antesHoje.comVendas, comCliques: antesHoje.comCliques },
    convOrigem, convProduto: Object.fromEntries(Object.entries(convProduto).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]).slice(0, 12)),
    situacao, aReceber: [ar?.n || 0, Math.round((ar?.c || 0) * 100) / 100], receber: rc.map((r) => [r.s || "", r.t, r.c]),
    porSite, porPais, porOrigem, porUF, porProduto: Object.fromEntries(Object.entries(porProduto).sort((a, b) => b[1][1] - a[1][1]).slice(0, 10)), pico, paisesAntes: pj.map((r) => r.p), melhorDia, dias, estrangeiras: fx.map((r) => [r.moeda, r.comissao_orig, r.comissao]),
  });
}

async function historico(req, env) {
  await garantirColunasMoeda(env);
  const q = Number(new URL(req.url).searchParams.get("dias"));
  const dias = [1, 7, 30].includes(q) ? q : 1;
  const site = String(new URL(req.url).searchParams.get("site") || "").slice(0, 120);
  const cfg = await lerConfig(env);
  const linhas = await lerPeriodo(env, dias, site);
  const fmtH = new Intl.DateTimeFormat("en-US", { timeZone: env.FUSO || "America/Sao_Paulo", hourCycle: "h23", hour: "2-digit", weekday: "short" });
  const SEM = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const porHora = Array(24).fill(0), porDia = Array(7).fill(0);
  // cliques de cada dia do período, do mais antigo para hoje (gráfico "por dia" da sala de controle)
  const inicioPer = inicioDoDia(env.FUSO || "America/Sao_Paulo") - (dias - 1) * 86400000, porData = Array(dias).fill(0);
  const soma = (m, k, base, c) => { const x = m.get(k) || { ...base, n: 0, comissao: 0 }; x.n++; x.comissao += c || 0; m.set(k, x); };
  const prods = new Map(), ests = new Map(), orig = new Map(), camps = new Map(), cids = new Map();
  let total = 0;
  const eventos = linhas.map((e) => {
    const c = comissaoDe(cfg, e.valor, e.categoria);
    total += c || 0;
    const p = Object.fromEntries(fmtH.formatToParts(new Date(e.ts)).map((x) => [x.type, x.value]));
    porHora[+p.hour]++; porDia[SEM[p.weekday]]++;
    const iDia = Math.floor((e.ts - inicioPer) / 86400000); if (iDia >= 0 && iDia < dias) porData[iDia]++;
    soma(prods, e.produto, { produto: e.produto }, c);
    if (e.uf || e.estado) soma(ests, `${e.pais}|${e.uf || e.estado}`, { uf: e.uf, estado: e.estado, pais: e.pais }, c);
    soma(orig, e.origem || "desconhecida", { origem: e.origem || "desconhecida" }, c);
    if (e.campanha) soma(camps, `${e.origem}|${e.campanha}`, { campanha: e.campanha, origem: e.origem }, c);
    if (e.cidade && e.lat != null) soma(cids, `${e.cidade}|${e.uf}`, { cidade: e.cidade, uf: e.uf, lat: e.lat, lon: e.lon }, c);
    return { ...e, comissao: c };
  });
  const top = (m, n) => [...m.values()].sort((a, b) => b.n - a.n || b.comissao - a.comissao).slice(0, n)
    .map((x) => ({ ...x, comissao: cfg.comissao || Object.keys(cfg.categorias).length ? Math.round(x.comissao * 100) / 100 : null }));
  const temPct = !!(cfg.comissao || Object.keys(cfg.categorias).length);
  const hojeN = dias === 1 ? linhas.length : (await lerPeriodo(env, 1, site)).length;

  // período anterior, do mesmo tamanho (ex.: esta semana × semana passada)
  const antes = await lerPeriodo(env, dias, site, 1);
  const origAntes = {}, porHoraAntes = Array(24).fill(0); let comAntes = 0;
  for (const e of antes) {
    if (dias === 1) porHoraAntes[+Object.fromEntries(fmtH.formatToParts(new Date(e.ts)).map((x) => [x.type, x.value])).hour]++; origAntes[e.origem || "desconhecida"] = (origAntes[e.origem || "desconhecida"] || 0) + 1; comAntes += comissaoDe(cfg, e.valor, e.categoria) || 0; }

  // vistos × clicados (visitas às páginas de produto)
  const inicio = inicioDoDia(env.FUSO || "America/Sao_Paulo") - (dias - 1) * 86400000;
  const { results: vis } = await env.DB.prepare(`SELECT produto, COUNT(*) AS n FROM visitas WHERE ts >= ? ${site ? "AND site = ?" : ""} GROUP BY produto ORDER BY n DESC LIMIT 40`)
    .bind(...(site ? [inicio, site] : [inicio])).all();
  const cliquesPorProduto = new Map([...prods.values()].map((x) => [x.produto, x.n]));
  const vistos = vis.map((v) => ({ produto: v.produto, vistas: v.n, cliques: cliquesPorProduto.get(v.produto) || 0 }))
    .map((v) => ({ ...v, taxa: v.vistas ? Math.min(100, Math.round((v.cliques / v.vistas) * 100)) : 0 }));
  const totalVistas = vis.reduce((a, v) => a + v.n, 0);

  // comissão das vendas do período anterior (para comparar "ontem" na mesma régua: cliques + vendas)
  const { results: vendAntes } = await env.DB.prepare(
    "SELECT eventos.valor, eventos.categoria, vendas.comissao FROM eventos LEFT JOIN vendas ON vendas.chave = eventos.chave WHERE eventos.tipo = 'venda' AND eventos.ts >= ? AND eventos.ts < ? AND COALESCE(vendas.status, '') <> 'cancelada' LIMIT 5000"
  ).bind(inicio - dias * 86400000, inicio).all();
  const comVendasAntes = vendAntes.reduce((a, v) => a + (v.comissao ?? comissaoDe(cfg, v.valor, v.categoria) ?? v.valor ?? 0), 0);

  // vendas importadas do relatório de afiliado
  const { results: vend } = await env.DB.prepare("SELECT produto, COUNT(*) AS n, SUM(comissao) AS c FROM vendas WHERE ts >= ? AND COALESCE(status, '') <> 'cancelada' GROUP BY produto ORDER BY c DESC LIMIT 20").bind(inicio).all();
  const vendasN = vend.reduce((a, v) => a + v.n, 0), vendasC = vend.reduce((a, v) => a + (v.c || 0), 0);
  const ultimaVenda = await env.DB.prepare("SELECT MAX(ts) AS ts, COUNT(*) AS n FROM vendas WHERE COALESCE(status, '') <> 'cancelada'").first();

  // links de afiliado
  const { results: lks } = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM links GROUP BY status").all();
  const { results: quebrados } = await env.DB.prepare("SELECT produto, link, verificado FROM links WHERE status = 'quebrado' ORDER BY produto LIMIT 30").all();
  const { results: sites } = await env.DB.prepare("SELECT site, COUNT(*) AS n FROM eventos WHERE tipo = 'clique' AND site IS NOT NULL AND site != '' AND site != 'teste' GROUP BY site ORDER BY n DESC LIMIT 10").all();

  return json({
    dias, site, config: cfg, hoje: hojeN, papel: req.papel || "dono",
    anterior: { cliques: antes.length, comissao: temPct ? Math.round(comAntes * 100) / 100 : null, comissaoVendas: Math.round(comVendasAntes * 100) / 100, origens: origAntes },
    visitas: { total: totalVistas, produtos: vistos },
    vendas: { n: vendasN, comissao: Math.round(vendasC * 100) / 100, produtos: vend, importadas: ultimaVenda.n, ultima: ultimaVenda.ts },
    links: { resumo: Object.fromEntries(lks.map((l) => [l.status, l.n])), quebrados },
    sites: sites.map((x) => x.site),
    total: { cliques: linhas.length, comissao: temPct ? Math.round(total * 100) / 100 : null },
    porHora, porDia, porData, porHoraAntes,
    produtos: top(prods, 8), estados: top(ests, 8), origens: top(orig, 12), campanhas: top(camps, 8), cidades: top(cids, 80),
    categoriasVistas: [...new Set(linhas.map((e) => e.categoria).filter(Boolean))],
    eventos: eventos.slice(0, 500),
  });
}

async function exportar(req, env) {
  const q = Number(new URL(req.url).searchParams.get("dias"));
  const dias = [1, 7, 30].includes(q) ? q : 30;
  const cfg = await lerConfig(env);
  const linhas = await lerPeriodo(env, dias);
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: env.FUSO || "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const cel = (v) => { const t = v == null ? "" : String(v); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const linhasCsv = [["Data e hora", "Produto", "Categoria", "Cidade (aprox.)", "Estado", "País", "Origem", "Campanha", "Comissão possível (R$)"].join(";")];
  for (const e of linhas.reverse()) {
    const c = comissaoDe(cfg, e.valor, e.categoria);
    linhasCsv.push([fmt.format(new Date(e.ts)), e.produto, e.categoria, e.cidade, e.estado || e.uf, e.pais, (NOMES_ORIGEM[e.origem] || e.origem || "").replace(/^./, (l) => l.toUpperCase()), e.campanha,
      c == null ? "" : c.toFixed(2).replace(".", ",")].map(cel).join(";"));
  }
  return new Response("\uFEFF" + linhasCsv.join("\r\n"), { headers: {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="cliques-${dias}-dias.csv"`,
    "cache-control": "no-store",
  } });
}

// Resumo do dia, todo dia às 22h (gatilho agendado no wrangler.jsonc)
async function resumoDoDia(env) {
  const cfg = await lerConfig(env);
  if (!cfg.resumo) return;
  const linhas = await lerPeriodo(env, 1);
  if (!linhas.length) {
    return notificarTodos(env, { titulo: "Resumo de hoje", corpo: "Nenhum clique em Comprar hoje.", tag: "resumo" }, env.ENDERECO_PAINEL);
  }
  let total = 0; const prods = {}, orig = {};
  for (const e of linhas) {
    total += comissaoDe(cfg, e.valor, e.categoria) || 0;
    prods[e.produto] = (prods[e.produto] || 0) + 1;
    const o = e.origem || "desconhecida"; orig[o] = (orig[o] || 0) + 1;
  }
  const [campeao] = Object.entries(prods).sort((a, b) => b[1] - a[1]);
  const [origemTop] = Object.entries(orig).sort((a, b) => b[1] - a[1]);
  const partes = [];
  if (total) partes.push(`Comissão possível ${brl(total)}`);
  partes.push(`Campeão: ${campeao[0]} (${campeao[1]})`);
  if (origemTop[0] !== "desconhecida") partes.push(`${Math.round((origemTop[1] / linhas.length) * 100)}% veio do ${NOMES_ORIGEM[origemTop[0]] || origemTop[0]}`);
  const meta = cfg.meta ? ` · meta ${linhas.length >= cfg.meta ? "batida ✓" : `${linhas.length}/${cfg.meta}`}` : "";
  const msg = { titulo: `📊 Resumo de hoje: ${linhas.length} cliques${meta}`, corpo: partes.join(" · "), tag: "resumo", url: "/painel/#historico" };
  console.log("resumo do dia", JSON.stringify(msg));
  return notificarTodos(env, msg, env.ENDERECO_PAINEL);
}

// ---------- Visitas, contador, links, vendas e alertas ----------
async function registrarVisita(req, env) {
  const origem = origemPermitida(req, env);
  if (origem === null) return new Response("Site não permitido", { status: 403 });
  const cors = cabecalhosCors(origem);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST" || ROBOS.test(req.headers.get("user-agent") || "")) return new Response(null, { status: 204, headers: cors });
  const texto = await req.text();
  if (texto.length > 2000) return new Response(null, { status: 413, headers: cors });
  let d = {};
  try { d = JSON.parse(texto); } catch { return new Response(null, { status: 400, headers: cors }); }
  const produto = String(d.produto || "").trim().slice(0, 120);
  if (!produto) return new Response(null, { status: 204, headers: cors });
  const agora = Date.now(), ip = req.headers.get("cf-connecting-ip") || "";
  const chave = await sha256(["v", ip, produto, env.SEGREDO].join("|"));
  const ja = await env.DB.prepare("SELECT 1 FROM visitas WHERE chave = ? AND ts > ? LIMIT 1").bind(chave, agora - 30 * 60000).first();
  if (!ja) {
    let site = ""; try { site = new URL(req.headers.get("origin") || "").host; } catch {}
    await env.DB.prepare("INSERT INTO visitas (ts, produto, origem, site, chave) VALUES (?, ?, ?, ?, ?)")
      .bind(agora, produto, String(d.origem || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30) || null, site.slice(0, 120), chave).run();
  }
  if (d.foto) await guardarFoto(env, produto, d.foto);
  for (const l of (Array.isArray(d.links) ? d.links : []).slice(0, 5)) if (/^https:\/\/[^\s]{5,300}$/.test(String(l))) await guardarLink(env, String(l), produto);
  return new Response(null, { status: 204, headers: cors });
}

// Contador ao vivo no site (só se estiver ligado nos Ajustes): "37 cliques em Comprar hoje"
async function contador(req, env) {
  const origem = origemPermitida(req, env);
  if (origem === null) return new Response("Site não permitido", { status: 403 });
  const cors = { ...cabecalhosCors(origem), "cache-control": "public, max-age=60" };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const cfg = await lerConfig(env);
  if (!cfg.contador) return new Response(JSON.stringify({ ligado: false }), { headers: { ...cors, "content-type": "application/json" } });
  const inicio = inicioDoDia(env.FUSO || "America/Sao_Paulo");
  const produto = String(new URL(req.url).searchParams.get("produto") || "").slice(0, 120);
  const hoje = (await env.DB.prepare("SELECT COUNT(*) AS n FROM eventos WHERE ts >= ? AND tipo = 'clique'").bind(inicio).first()).n;
  const doProduto = produto ? (await env.DB.prepare("SELECT COUNT(*) AS n FROM eventos WHERE ts >= ? AND tipo = 'clique' AND produto = ?").bind(inicio, produto).first()).n : 0;
  return new Response(JSON.stringify({ ligado: true, hoje, produto: doProduto, minimo: cfg.contadorMinimo || 5 }), { headers: { ...cors, "content-type": "application/json" } });
}

// foto de cada produto (o botão manda a imagem do produto; a sala de controle mostra na lista)
let tabelaFotos = false;
async function criarFotos(env) {
  if (tabelaFotos) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS fotos (produto TEXT PRIMARY KEY, url TEXT NOT NULL, ts INTEGER NOT NULL)").run();
  tabelaFotos = true;
}
async function guardarFoto(env, produto, url) {
  url = String(url || "").trim();
  if (!produto || !/^https:\/\/[^\s"'<>]{5,400}$/.test(url)) return;
  try {
    await criarFotos(env);
    await env.DB.prepare("INSERT INTO fotos (produto, url, ts) VALUES (?, ?, ?) ON CONFLICT(produto) DO UPDATE SET url = excluded.url, ts = excluded.ts")
      .bind(produto, url, Date.now()).run();
  } catch {}
}
async function listarFotos(env) {
  try {
    await criarFotos(env);
    const { results } = await env.DB.prepare("SELECT produto, url FROM fotos ORDER BY ts DESC LIMIT 300").all();
    return json({ fotos: Object.fromEntries(results.map((r) => [r.produto, r.url])) });
  } catch { return json({ fotos: {} }); }
}

async function guardarLink(env, link, produto) {
  await env.DB.prepare("INSERT INTO links (link, produto, status, verificado) VALUES (?, ?, 'nao_conferido', 0) ON CONFLICT(link) DO UPDATE SET produto = excluded.produto")
    .bind(link.slice(0, 300), produto.slice(0, 120)).run();
}

// Vigia de links: confere só se o link curto ainda existe (não entra no anúncio, para não gerar visita falsa).
async function vigiarLinks(env, limite = 35) {
  const { results } = await env.DB.prepare("SELECT link, produto, status FROM links WHERE verificado < ? ORDER BY verificado ASC LIMIT ?")
    .bind(Date.now() - 7 * 86400000, limite).all();
  const novosQuebrados = [];
  for (const l of results) {
    let status = "nao_conferido", codigo = 0;
    try {
      const r = await fetch(l.link, { method: "GET", redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (compatible; GloboAoVivo-vigia/1.0)" } });
      codigo = r.status;
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) status = "ok";
      else if (r.status === 404 || r.status === 410) status = "quebrado";
      else if (r.status === 200) status = "ok";
    } catch (e) { status = "nao_conferido"; }
    if (status === "quebrado" && l.status !== "quebrado") novosQuebrados.push(l.produto);
    await env.DB.prepare("UPDATE links SET status = ?, codigo = ?, verificado = ? WHERE link = ?").bind(status, codigo, Date.now(), l.link).run();
  }
  if (novosQuebrados.length) {
    await notificarTodos(env, { titulo: `⚠️ ${novosQuebrados.length} link(s) de afiliado quebrado(s)`, corpo: novosQuebrados.slice(0, 3).join(" · ") + ". Troque o link no seu site.", tag: "links", url: "/painel/#historico" }, env.ENDERECO_PAINEL);
  }
  return results.length;
}

async function lerEstado(env) {
  const r = await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'estado_alertas'").first();
  try { return r ? JSON.parse(r.valor) : {}; } catch { return {}; }
}
async function salvarEstado(env, e) {
  await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('estado_alertas', ?)").bind(JSON.stringify(e)).run();
}

// Produto em alta: pelo menos 5 cliques na última hora e 3x a média por hora dos últimos 7 dias
async function alertaEmAlta(env, cfg, produto, agora, contato) {
  if (emSilencio(cfg, env)) return;
  const n1 = (await env.DB.prepare("SELECT COUNT(*) AS n FROM eventos WHERE produto = ? AND ts > ? AND tipo = 'clique'").bind(produto, agora - 3600000).first()).n;
  if (n1 < 5) return;
  const n7 = (await env.DB.prepare("SELECT COUNT(*) AS n FROM eventos WHERE produto = ? AND ts > ? AND tipo = 'clique'").bind(produto, agora - 7 * 86400000).first()).n;
  if (n1 < 3 * (n7 / (7 * 24))) return;
  const est = await lerEstado(env), chave = "alta:" + produto;
  if (est[chave] && agora - est[chave] < 3 * 3600000) return;
  est[chave] = agora;
  for (const k of Object.keys(est)) if (k.startsWith("alta:") && agora - est[k] > 86400000) delete est[k];
  await salvarEstado(env, est);
  await notificarTodos(env, { titulo: `🔥 Em alta: ${n1} cliques na última hora`, corpo: `${produto}. Bom momento para repostar esse produto.`, tag: "alta-" + agora }, contato);
}

// Sem cliques há muito tempo (só de dia, fora do horário silencioso): confere também se o site está no ar
// aviso no celular quando passa N dias sem nenhuma venda confirmada (avisa uma vez por pausa)
async function alertaVendasParadas(env, cfg) {
  const dias = Number(cfg.alertaVendasDias ?? 2);
  if (!dias || emSilencio(cfg, env)) return;
  const h = horaLocal(env); if (h < 9 || h > 21) return;
  await garantirColunasMoeda(env);
  const ult = await env.DB.prepare("SELECT MAX(ts) AS ts FROM vendas WHERE COALESCE(status, '') <> 'cancelada'").first();
  if (!ult || !ult.ts || Date.now() - ult.ts < dias * 86400000) return;
  const est = await lerEstado(env);
  if (est.vendasParadas === ult.ts) return; // já avisou desta pausa
  est.vendasParadas = ult.ts; await salvarEstado(env, est);
  const d = Math.floor((Date.now() - ult.ts) / 86400000);
  await notificarTodos(env, { titulo: `Nenhuma venda confirmada há ${d} dias`, corpo: "Vale postar de novo, testar outro produto ou conferir os links. Se você importa os relatórios só de vez em quando, aumente o prazo deste aviso em Ajustes.", tag: "vendas-paradas", url: "/painel/sala/" }, env.ENDERECO_PAINEL);
}

async function alertaParado(env, cfg) {
  const horas = Number(cfg.alertaParado ?? 6);
  if (!horas || emSilencio(cfg, env)) return;
  const h = horaLocal(env);
  if (h < 8 || h > 22) return;
  const ult = await env.DB.prepare("SELECT MAX(ts) AS ts FROM eventos WHERE tipo = 'clique'").first();
  if (!ult || !ult.ts || Date.now() - ult.ts < horas * 3600000) return;
  const est = await lerEstado(env);
  if (est.parado && Date.now() - est.parado < horas * 3600000) return;
  est.parado = Date.now(); await salvarEstado(env, est);
  let site = "";
  const primeiro = (env.SITES_PERMITIDOS || "").split(",")[0].trim();
  if (primeiro) {
    try { const r = await fetch(primeiro, { method: "GET", redirect: "follow" }); site = r.ok ? " O site está no ar." : ` O site respondeu com erro ${r.status}: confira!`; }
    catch { site = " Não consegui abrir o site: confira se está no ar!"; }
  }
  await notificarTodos(env, { titulo: `Nenhum clique há ${Math.floor((Date.now() - ult.ts) / 3600000)} horas`, corpo: `Pode ser só um dia mais calmo.${site}`, tag: "parado" }, env.ENDERECO_PAINEL);
}

async function importarVendas(req, env) {
  let d = {};
  try { d = await req.json(); } catch { return json({ erro: "dados" }, 400); }
  if (d.limpar) { // apaga só as vendas importadas por relatório (as que chegaram pelo aviso automático, "v:...", ficam)
    await env.DB.batch([
      env.DB.prepare("DELETE FROM eventos WHERE tipo = 'venda' AND chave IN (SELECT chave FROM vendas WHERE chave NOT LIKE 'v:%')"),
      env.DB.prepare("DELETE FROM vendas WHERE chave NOT LIKE 'v:%'"),
    ]);
    return json({ ok: true, apagadas: true });
  }
  const linhas = Array.isArray(d.linhas) ? d.linhas.slice(0, 5000) : [];
  await garantirColunasMoeda(env);
  let novas = 0, atualizadas = 0;
  const STATUS = ["pendente", "aprovada", "paga", "cancelada"], cmds = [], tipos = [];
  for (const l of linhas) {
    const ts = Number(l.ts), original = Number(l.comissao);
    if (!Number.isFinite(ts) || ts < 1e12 || !Number.isFinite(original)) continue;
    // comissão em outra moeda (ex.: US$ 5 da Amazon EUA): converte para reais pela cotação de agora e guarda o original
    const moeda = /^[A-Za-z]{3}$/.test(String(l.moeda || "")) ? String(l.moeda).toUpperCase() : "BRL";
    const cot = moeda === "BRL" ? 1 : await cotacaoEmReais(moeda); // fica em memória por 5 min: uma busca por moeda
    if (!cot) continue; // sem cotação não grava (para não somar US$ como se fosse R$)
    const comissao = Math.round(original * cot * 100) / 100;
    const produto = String(l.produto || "").trim().slice(0, 160) || "Produto";
    const site = String(l.site || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60); // programa (ex.: amazon, awin-boticario)
    const pedido = String(l.pedido || "").trim().slice(0, 80);
    const chave = pedido ? (site ? `${site}:${pedido}` : pedido) : (await sha256([ts, produto, original, moeda, site].join("|")));
    const auto = pedido && site ? `v:${site}:${pedido}` : "\u0000"; // a mesma venda já registrada pelo aviso automático da plataforma
    const status = STATUS.includes(l.status) ? l.status : null;
    const pais = /^[A-Za-z]{2}$/.test(String(l.pais || "")) ? String(l.pais).toUpperCase() : "BR";
    const valor = l.valor !== null && l.valor !== "" && Number.isFinite(Number(l.valor)) ? Number(l.valor) : null;
    const uf = pais === "BR" && /^[A-Za-z]{2}$/.test(String(l.uf || "")) ? String(l.uf).toUpperCase() : null;
    const origem = String(l.origem || "").toLowerCase().replace(/[^a-z]/g, "").slice(0, 20) || null;
    cmds.push(env.DB.prepare("INSERT OR IGNORE INTO vendas (ts, produto, comissao, valor, chave, moeda, comissao_orig, cotacao, status) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM eventos WHERE chave = ?)")
      .bind(ts, produto, comissao, valor, chave, moeda, moeda === "BRL" ? null : original, moeda === "BRL" ? null : cot, status, auto)); tipos.push("nova");
    // a mesma venda num relatório mais novo: atualiza a situação (pendente → paga, ou cancelada)
    if (status) { cmds.push(env.DB.prepare("UPDATE vendas SET status = ? WHERE chave = ? AND COALESCE(status, '') <> ?").bind(status, chave, status)); tipos.push("sit"); }
    // a Sala de controle e os resumos leem as vendas pela tabela de eventos: cria o evento se ainda não existe
    cmds.push(env.DB.prepare("INSERT INTO eventos (ts, tipo, produto, valor, pais, uf, site, chave, origem) SELECT ?, 'venda', ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM vendas WHERE chave = ?) AND NOT EXISTS (SELECT 1 FROM eventos WHERE chave = ? AND tipo = 'venda')")
      .bind(ts, produto, valor, pais, uf, site || null, chave, origem, chave, chave)); tipos.push("ev");
  }
  for (let i = 0; i < cmds.length; i += 90) { // lotes: poucas idas ao banco mesmo com relatório grande
    const rs = await env.DB.batch(cmds.slice(i, i + 90));
    rs.forEach((r, j) => { const t = tipos[i + j], n = r.meta?.changes || 0; if (t === "nova") novas += n; else if (t === "sit") atualizadas += n; });
  }
  if (novas || atualizadas) await verificarMetas(env);
  return json({ ok: true, novas, atualizadas, lidas: linhas.length });
}

// aviso no celular quando a comissão confirmada de hoje ou do mês passa da meta (uma vez por dia / por mês)
async function verificarMetas(env) {
  try {
    await garantirColunasMoeda(env);
    const fuso = env.FUSO || "America/Sao_Paulo", cfg = await lerConfig(env), hoje0 = inicioDoDia(fuso), agora = Date.now();
    const dia = +new Intl.DateTimeFormat("en-US", { timeZone: fuso, day: "numeric" }).format(new Date(agora)), inicio = hoje0 - (dia - 1) * 86400000;
    const chaveD = new Intl.DateTimeFormat("en-CA", { timeZone: fuso }).format(new Date(agora)), chaveM = chaveD.slice(0, 7);
    const soma = async (de) => (await env.DB.prepare("SELECT SUM(comissao) AS c FROM vendas WHERE ts >= ? AND COALESCE(status, '') <> 'cancelada'").bind(de).first())?.c || 0;
    const lido = async (k) => (await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = ?").bind(k).first())?.valor;
    const marca = (k, v) => env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES (?, ?)").bind(k, v).run();
    const [d, m] = await Promise.all([soma(hoje0), soma(inicio)]);
    if (cfg.metaDiaR > 0 && d >= cfg.metaDiaR && (await lido("aviso_meta_dia")) !== chaveD) {
      await marca("aviso_meta_dia", chaveD);
      await notificarTodos(env, { titulo: "🎯 Meta de hoje batida!", corpo: `${brl(d)} de comissão confirmada hoje (meta ${brl(cfg.metaDiaR)}).`, tag: "meta-dia", url: "/painel/sala/" }, env.ENDERECO_PAINEL);
    }
    if (cfg.metaMesR > 0 && m >= cfg.metaMesR && (await lido("aviso_meta_mes")) !== chaveM) {
      await marca("aviso_meta_mes", chaveM);
      await notificarTodos(env, { titulo: "🏆 Meta do mês batida!", corpo: `${brl(m)} de comissão confirmada no mês (meta ${brl(cfg.metaMesR)}).`, tag: "meta-mes", url: "/painel/sala/" }, env.ENDERECO_PAINEL);
    }
  } catch (e) { /* aviso é extra: nunca atrapalha a venda */ }
}

async function definirSenhaEquipe(req, env) {
  let d = {};
  try { d = await req.json(); } catch { return json({ erro: "dados" }, 400); }
  const senha = String(d.senha || "");
  if (d.apagar) { await env.DB.prepare("DELETE FROM ajustes WHERE chave = 'senha_equipe'").run(); return json({ ok: true, equipe: false }); }
  if (senha.length < 8) return json({ erro: "Use pelo menos 8 caracteres." }, 400);
  if (senha === env.SENHA_PAINEL) return json({ erro: "Use uma senha diferente da sua." }, 400);
  await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('senha_equipe', ?)").bind(await hmac(env.SEGREDO, "s." + senha)).run();
  return json({ ok: true, equipe: true });
}

async function push(req, env, p) {
  if (req.method !== "POST") return json({ erro: "método" }, 405);
  let d = {};
  try { d = await req.json(); } catch { return json({ erro: "dados" }, 400); }
  const endpoint = String(d.endpoint || "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return json({ erro: "endereço" }, 400);
  if (p === "/api/push/sair") {
    await env.DB.prepare("DELETE FROM inscricoes WHERE endpoint = ?").bind(endpoint).run();
    return json({ ok: true });
  }
  const k = d.keys || {};
  if (!k.p256dh || !k.auth) return json({ erro: "chaves" }, 400);
  await env.DB.prepare("INSERT OR REPLACE INTO inscricoes (endpoint, p256dh, auth, criado) VALUES (?, ?, ?, ?)")
    .bind(endpoint, String(k.p256dh).slice(0, 200), String(k.auth).slice(0, 100), Date.now()).run();
  return json({ ok: true });
}

async function entrar(req, env) {
  const form = await req.formData();
  const papel = await senhaConfere(env, String(form.get("senha") || ""));
  if (papel) {
    return new Response(null, {
      status: 303,
      headers: {
        location: papel === "dono" ? "/painel/sala/" : "/painel/",
        "set-cookie": `${COOKIE}=${await criarToken(env, papel)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DIAS_LOGIN * 86400}${seguro(req)}`,
      },
    });
  }
  await new Promise((r) => setTimeout(r, 600)); // atrasa quem tenta adivinhar a senha
  return new Response(null, { status: 303, headers: { location: "/entrar?erro=1" } });
}

function paginaEntrar(erro) {
  return new Response(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Entrar no painel</title><link rel="icon" href="/logo.png"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icone-apple.png"><meta name="theme-color" content="#07101c"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Globo ao Vivo"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@600;800;900&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 30%,#10233d,#07101c 70%);color:#fff;font:600 16px Inter,system-ui,sans-serif;padding:20px}
form{width:min(400px,100%);display:grid;gap:16px;padding:32px;border-radius:28px;background:#0d1a2c;border:1px solid rgba(255,255,255,.12)}
img{width:72px;height:72px;justify-self:center}h1{margin:0;text-align:center;font-size:26px;font-weight:900}p{margin:0;text-align:center;color:#a9b6c7;font-size:15px}
label{font-size:14px;color:#a9b6c7}input{width:100%;margin-top:6px;min-height:52px;padding:12px 16px;border-radius:14px;border:2px solid rgba(255,255,255,.16);background:#07101c;color:#fff;font:inherit;font-size:17px}
input:focus{outline:none;border-color:#2bff88}button{min-height:54px;border:0;border-radius:999px;background:#2bff88;color:#07101c;font:900 18px Inter,sans-serif;cursor:pointer}
button:focus-visible{outline:3px solid #fff;outline-offset:3px}.erro{color:#ff8a96;font-weight:800}</style></head><body>
<form method="post" action="/entrar"><img src="/logo.png" alt=""><h1>Painel ao vivo</h1><p>Área privada. Só o dono da loja entra aqui.</p>
${erro ? '<p class="erro" role="alert">Senha incorreta. Tente de novo.</p>' : ""}
<label>Senha<input type="password" name="senha" autocomplete="current-password" required autofocus></label><button type="submit">Entrar</button></form></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" } });
}

// Instalação sem terminal: o que não foi configurado (segredo interno, chaves das notificações,
// endereço do painel) é criado sozinho na primeira vez e guardado no banco.
let completo = null;
async function completarEnv(env, req) {
  if (completo && (!req || completo.ENDERECO_PAINEL || env.ENDERECO_PAINEL)) return { ...env, ...completo };
  const extra = {};
  const ler = async (k) => (await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = ?").bind(k).first())?.valor;
  const gravar = (k, v) => env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES (?, ?)").bind(k, v).run();
  if (!env.SEGREDO) {
    extra.SEGREDO = await ler("auto_segredo");
    if (!extra.SEGREDO) { extra.SEGREDO = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join(""); await gravar("auto_segredo", extra.SEGREDO); }
  }
  if (!env.VAPID_PRIVADA || !env.VAPID_PUBLICA) {
    let v = await ler("auto_vapid");
    if (!v) {
      const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const jwk = await crypto.subtle.exportKey("jwk", par.privateKey);
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
      const publica = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      v = JSON.stringify({ privada: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, publica });
      await gravar("auto_vapid", v);
    }
    const o = JSON.parse(v); extra.VAPID_PRIVADA = JSON.stringify(o.privada); extra.VAPID_PUBLICA = o.publica;
  }
  if (!env.ENDERECO_PAINEL) {
    extra.ENDERECO_PAINEL = await ler("auto_endereco");
    const aqui = req ? new URL(req.url).origin : "";
    if (aqui.startsWith("https://") && aqui !== extra.ENDERECO_PAINEL) { extra.ENDERECO_PAINEL = aqui; await gravar("auto_endereco", aqui); }
  }
  completo = extra;
  return { ...env, ...extra };
}

const AJUDA = { json, lerConfig, comissaoDe, brl, NOMES_ORIGEM, verificarMetas };

export default {
  async fetch(req, env, ctx) {
    if (!env.SENHA_PAINEL) {
      return new Response("Falta criar a senha do painel: no Cloudflare, abra o Worker > Configurações > Variáveis e segredos e crie SENHA_PAINEL.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    env = await completarEnv(env, req);
    const p = new URL(req.url).pathname;

    if (p === "/api/clique") return registrarClique(req, env, ctx);
    if (p.startsWith("/api/venda/")) return receberVenda(req, env, ctx, AJUDA); // nível 2: avisos das plataformas
    if (p === "/api/visita") return registrarVisita(req, env);
    if (p === "/api/contador") return contador(req, env);
    if (p === "/entrar" && req.method === "POST") return entrar(req, env);
    if (p === "/sair") {
      return new Response(null, { status: 303, headers: { location: "/entrar", "set-cookie": `${COOKIE}=; Path=/; Max-Age=0` } });
    }
    if (p === "/entrar") return paginaEntrar(new URL(req.url).searchParams.has("erro"));
    if (p === "/") return Response.redirect(new URL("/painel/sala/", req.url).toString(), 302);

    if (p.startsWith("/painel") || p.startsWith("/api/eventos") || p.startsWith("/api/push") || p === "/api/historico" || p === "/api/fotos" || p === "/api/mes" || p === "/api/ajustes" || p === "/api/exportar"
      || p === "/api/vendas" || p === "/api/equipe" || p.startsWith("/api/links") || p === "/api/integracoes" || p.startsWith("/api/ml/") || p === "/api/logo") {
      const papel = await autenticado(req, env);
      if (!papel) {
        return p.startsWith("/api/") ? json({ erro: "login" }, 401) : Response.redirect(new URL("/entrar", req.url).toString(), 302);
      }
      req.papel = papel;
      // a equipe só vê: não muda ajustes, não importa vendas, não mexe em senhas
      const soDono = ["/api/ajustes", "/api/vendas", "/api/equipe", "/api/links/vigiar", "/api/sair-de-todos"];
      if (papel !== "dono" && req.method === "POST" && soDono.includes(p)) return json({ erro: "Acesso só para ver. Peça para o dono mudar." }, 403);
      // as chaves das integrações de venda são só do dono (nem a equipe vê)
      if (papel !== "dono" && (p === "/api/integracoes" || p.startsWith("/api/ml/"))) return json({ erro: "Só o dono vê as integrações de venda." }, 403);
      if (p === "/api/integracoes") return integracoes(req, env, AJUDA);
      if (p === "/api/logo") {
        const v = (await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'logo'").first())?.valor;
        if (!v) return Response.redirect(new URL("/logo.png", req.url).toString(), 302);
        const [cab, dados] = v.split(",");
        return new Response(Uint8Array.from(atob(dados), (c) => c.charCodeAt(0)), { headers: { "content-type": cab.slice(5, -7), "cache-control": "private, max-age=86400" } });
      }
      if (p === "/api/ml/conectar" || p === "/api/ml/retorno") return conectarML(req, env);
      if (p === "/api/eventos") return listarEventos(req, env);
      if (p === "/api/vendas" && req.method === "POST") return importarVendas(req, env);
      if (p === "/api/equipe" && req.method === "POST") return definirSenhaEquipe(req, env);
      if (p === "/api/sair-de-todos" && req.method === "POST") {
        await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('login_v', ?)").bind(String(Date.now())).run();
        return json({ ok: true });
      }
      if (p === "/api/links/vigiar" && req.method === "POST") return json({ ok: true, conferidos: await vigiarLinks(env, 35) });
      if (p === "/api/historico") return historico(req, env);
      if (p === "/api/fotos") return listarFotos(env);
      if (p === "/api/mes") return resumoMes(env);
      if (p === "/api/ajustes" && req.method === "POST") return salvarAjustes(req, env);
      if (p === "/api/exportar") return exportar(req, env);
      if (p === "/api/push/inscrever" || p === "/api/push/sair") return push(req, env, p);
      if (p === "/api/push/teste" && req.method === "POST") {
        await notificarTodos(env, { titulo: "Notificações ligadas ✓", corpo: "Assim vai chegar cada clique em Comprar.", tag: "teste" }, new URL(req.url).origin);
        return json({ ok: true });
      }
      return env.ASSETS.fetch(req); // cabeçalhos de segurança: public/_headers
    }
    return env.ASSETS.fetch(req);
  },
  // de hora em hora: resumo às 22h, alerta de "sem cliques" e vigia de links (aos poucos, 35 por hora)
  async scheduled(evento, env, ctx) {
    ctx.waitUntil((async () => {
      env = await completarEnv(env);
      const cfg = await lerConfig(env);
      if (horaLocal(env) === 22) await resumoDoDia(env);
      await alertaParado(env, cfg);
      await alertaVendasParadas(env, cfg);
      await vigiarLinks(env, 35);
    })());
  },
};
