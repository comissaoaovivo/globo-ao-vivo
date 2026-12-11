// Globo ao Vivo · nível 2: venda confirmada automática.
//
// Cada plataforma avisa uma venda paga num endereço próprio do painel:
//   POST /api/venda/<plataforma>?k=<chave de vendas>
// A chave de vendas é criada sozinha na instalação e fica em Ajustes > Vendas automáticas.
// A venda acende em verde no globo (no ponto do clique dourado, quando houver um clique parecido
// nas últimas 6 horas), entra em "Comissão real" e avisa no celular. Reembolso e chargeback apagam a venda.
//
// Privacidade: do comprador só guardamos cidade, estado e país. Nome, e-mail, CPF e endereço não são gravados.

import { notificarTodos } from "./push.js";

export const PLATAFORMAS = {
  hotmart: "Hotmart", kiwify: "Kiwify", eduzz: "Eduzz",
  shopify: "Shopify", woocommerce: "WooCommerce", nuvemshop: "Nuvemshop",
  mercadopago: "Mercado Pago", stripe: "Stripe", mercadolivre: "Mercado Livre", outra: "Outra plataforma",
};

// capitais: usadas quando a cidade da venda ainda não apareceu em nenhum clique
const UFS = {
  AC: ["Acre", -9.97, -67.81], AL: ["Alagoas", -9.67, -35.74], AP: ["Amapá", 0.03, -51.07], AM: ["Amazonas", -3.12, -60.02],
  BA: ["Bahia", -12.97, -38.5], CE: ["Ceará", -3.73, -38.53], DF: ["Distrito Federal", -15.79, -47.88], ES: ["Espírito Santo", -20.32, -40.34],
  GO: ["Goiás", -16.68, -49.25], MA: ["Maranhão", -2.53, -44.3], MT: ["Mato Grosso", -15.6, -56.1], MS: ["Mato Grosso do Sul", -20.44, -54.65],
  MG: ["Minas Gerais", -19.92, -43.94], PA: ["Pará", -1.46, -48.5], PB: ["Paraíba", -7.12, -34.86], PR: ["Paraná", -25.43, -49.27],
  PE: ["Pernambuco", -8.05, -34.88], PI: ["Piauí", -5.09, -42.8], RJ: ["Rio de Janeiro", -22.91, -43.17], RN: ["Rio Grande do Norte", -5.79, -35.21],
  RS: ["Rio Grande do Sul", -30.03, -51.23], RO: ["Rondônia", -8.76, -63.9], RR: ["Roraima", 2.82, -60.67], SC: ["Santa Catarina", -27.6, -48.55],
  SP: ["São Paulo", -23.55, -46.63], SE: ["Sergipe", -10.91, -37.07], TO: ["Tocantins", -10.18, -48.33],
};
const PAISES = { BR: [-15.79, -47.88], PT: [38.72, -9.14], US: [38.9, -77.04], AR: [-34.6, -58.38], MX: [19.43, -99.13], CO: [4.71, -74.07],
  CL: [-33.45, -70.67], PE: [-12.05, -77.04], UY: [-34.9, -56.16], PY: [-25.26, -57.58], ES: [40.42, -3.7], IT: [41.9, 12.5], FR: [48.86, 2.35],
  DE: [52.52, 13.4], GB: [51.51, -0.13], CA: [45.42, -75.7], JP: [35.68, 139.69], AO: [-8.84, 13.23], MZ: [-25.97, 32.57] };
const NOMES_PAIS = { brasil: "BR", brazil: "BR", portugal: "PT", "estados unidos": "US", "united states": "US", argentina: "AR", mexico: "MX", "méxico": "MX" };

const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
function siglaUF(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  const up = s.toUpperCase().replace(/^BR-/, "");
  if (UFS[up]) return up;
  const n = semAcento(s);
  for (const [uf, [nome]] of Object.entries(UFS)) if (semAcento(nome) === n) return uf;
  return null;
}
function siglaPais(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  if (/^[a-z]{2}$/i.test(s)) return s.toUpperCase();
  return NOMES_PAIS[semAcento(s)] || null;
}
const numero = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
const texto = (v, n = 120) => (v == null ? null : String(v).trim().slice(0, n) || null);

// ---------- Leitores: transformam o aviso de cada plataforma num formato só ----------
// devolvem { status: "pago" | "estorno" | null, pedido, produto, valor, comissao, cidade, uf, pais, origem, campanha, lat, lon }

const LEITORES = {
  hotmart(b) {
    const ev = String(b.event || "");
    const d = b.data || {};
    const p = d.purchase || {};
    const status = ["PURCHASE_APPROVED", "PURCHASE_COMPLETE"].includes(ev) ? "pago"
      : ["PURCHASE_REFUNDED", "PURCHASE_CHARGEBACK", "PURCHASE_CANCELED", "PURCHASE_PROTEST"].includes(ev) ? "estorno" : null;
    const com = Array.isArray(d.commissions) ? d.commissions : [];
    const minha = com.length === 1 ? com[0] : com.find((c) => c.source === "PRODUCER") || com.find((c) => c.source === "AFFILIATE");
    const end = d.buyer?.address || {};
    return {
      status, pedido: p.transaction, produto: d.product?.name,
      valor: numero(p.full_price?.value ?? p.price?.value), comissao: numero(minha?.value),
      cidade: end.city, uf: end.state, pais: end.country_iso || p.checkout_country?.iso,
      origem: p.origin?.src || p.origin?.sck, campanha: p.origin?.xcod,
    };
  },
  kiwify(b) {
    const st = String(b.order_status || "");
    const c = b.Commissions || {};
    const cli = b.Customer || {};
    const t = b.TrackingParameters || {};
    return {
      status: st === "paid" ? "pago" : ["refunded", "chargedback", "chargeback"].includes(st) ? "estorno" : null,
      pedido: b.order_id, produto: b.Product?.product_name,
      valor: c.charge_amount != null ? numero(c.charge_amount) / 100 : null,
      comissao: c.my_commission != null ? numero(c.my_commission) / 100 : null,
      cidade: cli.city, uf: cli.state, pais: cli.country,
      origem: t.utm_source || t.src || t.sck, campanha: t.utm_campaign,
    };
  },
  eduzz(b) {
    const ev = String(b.event || "");
    const d = b.data || {};
    const end = d.buyer?.address || {};
    return {
      status: ev === "myeduzz.invoice_paid" || d.status === "paid" ? "pago"
        : ["myeduzz.invoice_refunded", "myeduzz.invoice_chargeback"].includes(ev) ? "estorno" : null,
      pedido: d.id ?? d.transaction?.id,
      produto: (d.items || []).map((i) => i.name).filter(Boolean).join(" + ") || d.offer?.name,
      valor: numero(d.paid?.value ?? d.price?.value), comissao: null,
      cidade: end.city, uf: end.state, pais: end.country,
      origem: d.utm?.source, campanha: d.utm?.campaign,
    };
  },
  shopify(b, req) {
    const topico = req.headers.get("x-shopify-topic") || "";
    const end = b.shipping_address || b.billing_address || {};
    const pago = topico === "orders/paid" || b.financial_status === "paid";
    return {
      status: topico.startsWith("refunds/") || b.financial_status === "refunded" ? "estorno" : pago ? "pago" : null,
      pedido: b.id ?? b.order_id, produto: (b.line_items || []).map((i) => i.title || i.name).filter(Boolean).join(" + "),
      valor: numero(b.total_price), comissao: null,
      cidade: end.city, uf: end.province_code || end.province, pais: end.country_code,
      lat: numero(end.latitude), lon: numero(end.longitude),
    };
  },
  woocommerce(b) {
    const st = String(b.status || "");
    const end = b.shipping?.city ? b.shipping : b.billing || {};
    return {
      status: ["processing", "completed"].includes(st) ? "pago" : st === "refunded" ? "estorno" : null,
      pedido: b.id, produto: (b.line_items || []).map((i) => i.name).filter(Boolean).join(" + "),
      valor: numero(b.total), comissao: null,
      cidade: end.city, uf: end.state, pais: end.country,
    };
  },
  nuvemshop(o) { // pedido completo, buscado na API da Nuvemshop
    const end = o.shipping_address || {};
    return {
      status: o.payment_status === "paid" ? "pago" : ["refunded", "voided"].includes(o.payment_status) ? "estorno" : null,
      pedido: o.id, produto: (o.products || []).map((i) => i.name).filter(Boolean).join(" + "),
      valor: numero(o.total), comissao: null,
      cidade: end.city || o.billing_city, uf: end.province || o.billing_province, pais: end.country || o.billing_country,
    };
  },
  mercadopago(pg) { // pagamento completo, buscado na API do Mercado Pago
    const st = String(pg.status || "");
    const ad = pg.additional_info || {};
    const end = ad.shipments?.receiver_address || ad.payer?.address || {};
    return {
      status: st === "approved" ? "pago" : ["refunded", "charged_back", "cancelled"].includes(st) ? "estorno" : null,
      pedido: pg.id, produto: (ad.items || []).map((i) => i.title).filter(Boolean).join(" + ") || pg.description,
      valor: numero(pg.transaction_amount), comissao: numero(pg.transaction_details?.net_received_amount),
      cidade: end.city_name, uf: end.state_name, pais: null,
    };
  },
  stripe(b) {
    const tipo = String(b.type || "");
    const s = b.data?.object || {};
    const end = s.customer_details?.address || s.shipping_details?.address || {};
    const pago = (tipo === "checkout.session.completed" && s.payment_status === "paid") || tipo === "checkout.session.async_payment_succeeded";
    return {
      status: pago ? "pago" : null,
      pedido: s.payment_intent || s.id, produto: s.metadata?.produto || s.metadata?.product || "Venda no Stripe",
      valor: s.amount_total != null ? numero(s.amount_total) / 100 : null, comissao: null,
      cidade: end.city, uf: end.state, pais: end.country,
    };
  },
  mercadolivre(o) { // pedido completo, buscado na API do Mercado Livre
    const st = String(o.status || "");
    return {
      status: st === "paid" ? "pago" : st === "cancelled" ? "estorno" : null,
      pedido: o.id, produto: (o.order_items || []).map((i) => i.item?.title).filter(Boolean).join(" + "),
      valor: numero(o.total_amount ?? o.paid_amount), comissao: null,
      cidade: o._cidade, uf: o._uf, pais: "BR",
    };
  },
  outra(b) { // para Make, Zapier, n8n ou qualquer sistema: JSON simples
    const st = semAcento(b.status || "pago");
    return {
      status: ["pago", "paid", "aprovado", "approved"].includes(st) ? "pago" : ["estorno", "reembolso", "refunded", "chargeback"].includes(st) ? "estorno" : null,
      pedido: b.pedido ?? b.id, produto: b.produto, valor: numero(b.valor), comissao: numero(b.comissao),
      cidade: b.cidade, uf: b.uf || b.estado, pais: b.pais, origem: b.origem, campanha: b.campanha,
    };
  },
};

// exemplos para o botão "Testar" (mesmo formato que cada plataforma manda)
const EXEMPLOS = {
  hotmart: { event: "PURCHASE_APPROVED", data: { product: { name: "Curso de teste" }, buyer: { address: { city: "Curitiba", state: "Paraná", country_iso: "BR" } },
    purchase: { transaction: "HP-TESTE", full_price: { value: 197, currency_value: "BRL" }, origin: { src: "instagram" } }, commissions: [{ value: 177.3, source: "PRODUCER" }] } },
  kiwify: { order_id: "teste", order_status: "paid", Product: { product_name: "Curso de teste" }, Customer: { city: "Recife", state: "PE", country: "br" },
    Commissions: { charge_amount: 19700, my_commission: 17733, currency: "BRL" }, TrackingParameters: { utm_source: "instagram" } },
  eduzz: { event: "myeduzz.invoice_paid", data: { id: "teste", status: "paid", items: [{ name: "Curso de teste" }], paid: { value: 197, currency: "BRL" },
    buyer: { address: { city: "Belo Horizonte", state: "MG", country: "Brasil" } } } },
  shopify: { id: 1, financial_status: "paid", total_price: "149.90", line_items: [{ title: "Produto de teste" }], shipping_address: { city: "Campinas", province_code: "SP", country_code: "BR" } },
  woocommerce: { id: 1, status: "processing", total: "89.90", line_items: [{ name: "Produto de teste" }], billing: { city: "Florianópolis", state: "SC", country: "BR" } },
  nuvemshop: { id: 1, payment_status: "paid", total: "129.00", products: [{ name: "Produto de teste" }], shipping_address: { city: "Salvador", province: "Bahia", country: "BR" } },
  mercadopago: { id: 1, status: "approved", transaction_amount: 59.9, description: "Produto de teste", additional_info: { shipments: { receiver_address: { city_name: "Fortaleza", state_name: "Ceará" } } } },
  stripe: { type: "checkout.session.completed", data: { object: { id: "cs_teste", payment_status: "paid", amount_total: 9700, metadata: { produto: "Produto de teste" }, customer_details: { address: { city: "Porto Alegre", state: "RS", country: "BR" } } } } },
  mercadolivre: { id: 1, status: "paid", total_amount: 79.9, order_items: [{ item: { title: "Produto de teste" } }], _cidade: "Goiânia", _uf: "GO" },
  outra: { pedido: "teste", produto: "Produto de teste", valor: 49.9, cidade: "Manaus", uf: "AM", status: "pago" },
};

// ---------- Ajustes das integrações (chaves que a própria pessoa cola no painel) ----------
const CAMPOS_SECRETOS = ["hottok", "shopify", "woocommerce", "stripe", "mpToken", "nuvemToken", "mlSegredo"];
const CAMPOS_ABERTOS = ["nuvemLoja", "mlApp"];

async function lerIntegracoes(env) {
  const r = await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'integracoes'").first();
  try { return JSON.parse(r?.valor || "{}"); } catch { return {}; }
}
const gravarIntegracoes = (env, i) => env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('integracoes', ?)").bind(JSON.stringify(i)).run();

export async function chaveDeVendas(env) {
  let r = (await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'auto_chave_vendas'").first())?.valor;
  if (!r) {
    r = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('auto_chave_vendas', ?)").bind(r).run();
  }
  return r;
}

async function anotar(env, plataforma, resultado) {
  const r = await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'avisos_venda'").first();
  let lista = [];
  try { lista = JSON.parse(r?.valor || "[]"); } catch {}
  lista.unshift({ ts: Date.now(), plataforma, resultado: String(resultado).slice(0, 160) });
  await env.DB.prepare("INSERT OR REPLACE INTO ajustes (chave, valor) VALUES ('avisos_venda', ?)").bind(JSON.stringify(lista.slice(0, 15))).run();
}

// ---------- Conferir assinaturas (quando a pessoa colou o segredo da plataforma) ----------
const enc = new TextEncoder();
async function hmacBytes(segredo, dados, hash = "SHA-256") {
  const k = await crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, typeof dados === "string" ? enc.encode(dados) : dados));
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const hexDe = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
const iguais = (a, b) => { a = String(a || ""); b = String(b || ""); let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

async function assinaturaOk(plataforma, req, bruto, integ) {
  const h = (n) => req.headers.get(n) || "";
  if (plataforma === "hotmart" && integ.hottok) return iguais(h("x-hotmart-hottok"), integ.hottok);
  if (plataforma === "shopify" && integ.shopify) return iguais(h("x-shopify-hmac-sha256"), b64(await hmacBytes(integ.shopify, bruto)));
  if (plataforma === "woocommerce" && integ.woocommerce) return iguais(h("x-wc-webhook-signature"), b64(await hmacBytes(integ.woocommerce, bruto)));
  if (plataforma === "stripe" && integ.stripe) {
    const partes = Object.fromEntries(h("stripe-signature").split(",").map((p) => p.split("=")).filter((p) => p.length === 2 && p[0] !== "v1"));
    const v1 = h("stripe-signature").split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
    if (!partes.t || Math.abs(Date.now() / 1000 - Number(partes.t)) > 600) return false;
    const esperado = hexDe(await hmacBytes(integ.stripe, `${partes.t}.${new TextDecoder().decode(bruto)}`));
    return v1.some((s) => iguais(s, esperado));
  }
  return true; // sem segredo da plataforma: vale a chave secreta do endereço
}

// ---------- Buscar o pedido completo (plataformas que só mandam o número) ----------
async function buscarNuvemshop(corpo, integ) {
  if (!integ.nuvemToken || !integ.nuvemLoja) throw new Error("falta o token da Nuvemshop em Ajustes");
  if (!String(corpo.event || "").startsWith("order/")) return null;
  const r = await fetch(`https://api.nuvemshop.com.br/v1/${encodeURIComponent(integ.nuvemLoja)}/orders/${encodeURIComponent(corpo.id)}`, {
    headers: { Authentication: `bearer ${integ.nuvemToken}`, "User-Agent": "Globo ao Vivo (painel)" },
  });
  if (!r.ok) throw new Error(`Nuvemshop respondeu ${r.status}`);
  return r.json();
}
async function buscarMercadoPago(corpo, url, integ) {
  const tipo = corpo.type || corpo.topic || url.searchParams.get("type") || url.searchParams.get("topic");
  const id = corpo.data?.id || url.searchParams.get("data.id") || url.searchParams.get("id");
  if (tipo !== "payment" || !id) return null;
  if (!integ.mpToken) throw new Error("falta o Access Token do Mercado Pago em Ajustes");
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${integ.mpToken}` } });
  if (!r.ok) throw new Error(`Mercado Pago respondeu ${r.status}`);
  return r.json();
}

// Mercado Livre: login OAuth do vendedor (o token vale 6 horas e é renovado sozinho)
async function tokenML(env, integ) {
  if (!integ.mlRefresh) throw new Error("Mercado Livre não conectado: toque em Conectar em Ajustes");
  if (integ.mlToken && integ.mlExpira > Date.now() + 60_000) return integ.mlToken;
  const r = await fetch("https://api.mercadolibre.com/oauth/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: integ.mlApp, client_secret: integ.mlSegredo, refresh_token: integ.mlRefresh }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("não deu para renovar o acesso ao Mercado Livre: conecte de novo em Ajustes");
  Object.assign(integ, { mlToken: d.access_token, mlRefresh: d.refresh_token || integ.mlRefresh, mlExpira: Date.now() + (d.expires_in || 21600) * 1000 });
  await gravarIntegracoes(env, integ);
  return integ.mlToken;
}
async function buscarMercadoLivre(env, corpo, integ) {
  if (!["orders_v2", "orders"].includes(corpo.topic) || !corpo.resource) return null;
  if (integ.mlUsuario && String(corpo.user_id) !== String(integ.mlUsuario)) return null;
  const token = await tokenML(env, integ);
  const api = (caminho, extra = {}) => fetch("https://api.mercadolibre.com" + caminho, { headers: { Authorization: `Bearer ${token}`, ...extra } });
  const r = await api(String(corpo.resource).replace(/^https?:\/\/[^/]+/, ""));
  if (!r.ok) throw new Error(`Mercado Livre respondeu ${r.status}`);
  const o = await r.json();
  if (o.shipping?.id) {
    const s = await api(`/shipments/${o.shipping.id}`, { "x-format-new": "true" });
    if (s.ok) {
      const e = (await s.json()).destination?.shipping_address || {};
      o._cidade = e.city?.name; o._uf = e.state?.id || e.state?.name;
    }
  }
  return o;
}

export async function conectarML(req, env) {
  const url = new URL(req.url);
  const integ = await lerIntegracoes(env);
  const volta = `${url.origin}/api/ml/retorno`;
  if (url.pathname.endsWith("/conectar")) {
    if (!integ.mlApp || !integ.mlSegredo) return Response.redirect(`${url.origin}/painel/#vendas-auto`, 302);
    const estado = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
    integ.mlEstado = estado; await gravarIntegracoes(env, integ);
    return Response.redirect(`https://auth.mercadolivre.com.br/authorization?response_type=code&client_id=${encodeURIComponent(integ.mlApp)}&redirect_uri=${encodeURIComponent(volta)}&state=${estado}`, 302);
  }
  const code = url.searchParams.get("code");
  if (!code || !integ.mlEstado || url.searchParams.get("state") !== integ.mlEstado) return Response.redirect(`${url.origin}/painel/?ml=erro#vendas-auto`, 302);
  const r = await fetch("https://api.mercadolibre.com/oauth/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: integ.mlApp, client_secret: integ.mlSegredo, code, redirect_uri: volta }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) return Response.redirect(`${url.origin}/painel/?ml=erro#vendas-auto`, 302);
  Object.assign(integ, { mlToken: d.access_token, mlRefresh: d.refresh_token, mlExpira: Date.now() + (d.expires_in || 21600) * 1000, mlUsuario: d.user_id, mlEstado: null });
  await gravarIntegracoes(env, integ);
  return Response.redirect(`${url.origin}/painel/?ml=ok#vendas-auto`, 302);
}

// ---------- Onde a venda aparece no globo ----------
async function localizar(env, v, agora) {
  const uf = siglaUF(v.uf);
  const pais = siglaPais(v.pais) || (uf ? "BR" : null);
  const cidade = texto(v.cidade, 80);
  let lat = v.lat ?? null, lon = v.lon ?? null, origem = texto(v.origem, 30)?.toLowerCase() || null, campanha = texto(v.campanha, 60)?.toLowerCase() || null;
  // o clique dourado que provavelmente virou esta venda: mesmo produto ou mesmo estado, nas últimas 6 horas
  const clique = await env.DB.prepare(
    `SELECT lat, lon, origem, campanha, uf FROM eventos WHERE tipo = 'clique' AND ts > ?3 AND lat IS NOT NULL
       AND (produto = ?1 OR (?2 IS NOT NULL AND uf = ?2))
     ORDER BY (produto = ?1) + (?2 IS NOT NULL AND uf = ?2) DESC, id DESC LIMIT 1`
  ).bind(v.produto, uf, agora - 6 * 3600_000).first();
  if (clique && (!uf || clique.uf === uf)) {
    if (lat == null) { lat = clique.lat; lon = clique.lon; }
    origem ||= clique.origem; campanha ||= clique.campanha;
  }
  if (lat == null && cidade && uf) {
    const ja = await env.DB.prepare("SELECT lat, lon FROM eventos WHERE uf = ? AND cidade = ? COLLATE NOCASE AND lat IS NOT NULL ORDER BY id DESC LIMIT 1").bind(uf, cidade).first();
    if (ja) { lat = ja.lat; lon = ja.lon; }
  }
  if (lat == null && uf) [lat, lon] = UFS[uf].slice(1);
  if (lat == null && pais && PAISES[pais]) [lat, lon] = PAISES[pais];
  return { cidade, uf, estado: uf ? UFS[uf][0] : null, pais, lat, lon, origem, campanha };
}

// ---------- Receber o aviso ----------
export async function receberVenda(req, env, ctx, ajuda) {
  const url = new URL(req.url);
  const plataforma = url.pathname.split("/")[3] || "";
  if (!LEITORES[plataforma]) return new Response("Plataforma desconhecida", { status: 404 });
  if (req.method === "GET" || req.method === "HEAD") return new Response("Endereço de vendas do Globo ao Vivo: ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (!iguais(url.searchParams.get("k"), await chaveDeVendas(env))) return new Response("Chave inválida", { status: 401 });

  const bruto = new Uint8Array(await req.arrayBuffer());
  if (bruto.length > 300_000) return new Response(null, { status: 413 });
  const integ = await lerIntegracoes(env);
  if (!(await assinaturaOk(plataforma, req, bruto, integ))) {
    await anotar(env, plataforma, "recusado: assinatura não confere (confira o segredo colado em Ajustes)");
    return new Response("Assinatura inválida", { status: 401 });
  }
  let corpo = {};
  const txt = new TextDecoder().decode(bruto);
  try { corpo = txt ? JSON.parse(txt) : {}; } catch { corpo = Object.fromEntries(new URLSearchParams(txt)); } // WooCommerce manda um "ping" em formulário

  // responde logo (o Mercado Livre exige resposta rápida) e processa em seguida
  ctx.waitUntil((async () => {
    try {
      let dados = corpo;
      if (plataforma === "nuvemshop") dados = await buscarNuvemshop(corpo, integ);
      if (plataforma === "mercadopago") dados = await buscarMercadoPago(corpo, url, integ);
      if (plataforma === "mercadolivre") dados = await buscarMercadoLivre(env, corpo, integ);
      if (!dados) return anotar(env, plataforma, "aviso recebido (não é de pedido pago, ignorado)");
      const r = await registrarVenda(env, plataforma, LEITORES[plataforma](dados, req), ajuda);
      await anotar(env, plataforma, r);
    } catch (e) {
      await anotar(env, plataforma, "erro: " + (e?.message || e));
    }
  })());
  return new Response("ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function registrarVenda(env, plataforma, v, ajuda) {
  if (!v.status) return "aviso recebido (não é de pedido pago, ignorado)";
  const pedido = texto(v.pedido, 80);
  if (!pedido) return "ignorado: o aviso não tem número do pedido";
  const chave = `v:${plataforma}:${pedido}`;
  const nomeP = PLATAFORMAS[plataforma];

  if (v.status === "estorno") {
    const a = await env.DB.prepare("DELETE FROM eventos WHERE chave = ?").bind(chave).run();
    await env.DB.prepare("DELETE FROM vendas WHERE chave = ?").bind(chave).run();
    return a.meta?.changes ? `reembolso/cancelamento: venda ${pedido} retirada` : "reembolso de uma venda que não estava no painel";
  }

  const agora = Date.now();
  const produto = texto(v.produto, 120) || "Produto";
  const valor = v.valor != null && v.valor >= 0 && v.valor < 1e7 ? Math.round(v.valor * 100) / 100 : null;
  const ja = await env.DB.prepare("SELECT 1 FROM eventos WHERE chave = ? LIMIT 1").bind(chave).first();
  if (ja) return `venda ${pedido} já estava no painel`;

  // sem comissão no aviso (loja ou produtor): conta o valor recebido
  const comissao = v.comissao != null ? Math.round(v.comissao * 100) / 100 : valor;
  const l = await localizar(env, { ...v, produto }, agora);
  await env.DB.prepare(
    "INSERT INTO eventos (ts, tipo, produto, valor, cidade, uf, estado, pais, lat, lon, site, chave, origem, campanha) VALUES (?, 'venda', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(agora, produto, valor, l.cidade, l.uf, l.estado, l.pais, l.lat, l.lon, plataforma, chave, l.origem, l.campanha).run();
  await env.DB.prepare("INSERT OR IGNORE INTO vendas (ts, produto, comissao, valor, chave) VALUES (?, ?, ?, ?, ?)")
    .bind(agora, produto, comissao, valor, chave).run();

  const lugar = l.cidade ? `${l.cidade}${l.uf ? ", " + l.uf : ""}` : l.uf ? UFS[l.uf][0] : "local não informado";
  const veio = l.origem && ajuda.NOMES_ORIGEM[l.origem] ? ` · veio do ${ajuda.NOMES_ORIGEM[l.origem]}` : "";
  await notificarTodos(env, {
    titulo: `✅ Venda confirmada${comissao != null ? ": + " + ajuda.brl(comissao) : ""}`,
    corpo: `${produto} · ${lugar}${veio} · ${nomeP}.`,
    tag: "venda-" + agora, url: "/painel/sala/",
  }, env.ENDERECO_PAINEL);
  if (ajuda.verificarMetas) await ajuda.verificarMetas(env);
  return `venda ${pedido} registrada: ${produto}${comissao != null ? " · " + ajuda.brl(comissao) : ""} · ${lugar}`;
}

// ---------- Painel: Ajustes > Vendas automáticas (só o dono) ----------
export async function integracoes(req, env, ajuda) {
  const url = new URL(req.url);
  if (req.method === "POST") {
    let d = {};
    try { d = await req.json(); } catch { return ajuda.json({ erro: "dados" }, 400); }
    if (d.testar) { // passa um exemplo pelo leitor, sem gravar nada
      const p = String(d.testar);
      if (!LEITORES[p]) return ajuda.json({ erro: "plataforma" }, 400);
      const v = LEITORES[p](EXEMPLOS[p], req);
      const l = await localizar(env, { ...v, produto: v.produto }, Date.now());
      return ajuda.json({ ok: true, evento: { id: 0, ts: Date.now(), tipo: "venda", produto: v.produto, valor: v.valor, comissao: v.comissao, ...l, teste: true, plataforma: PLATAFORMAS[p] } });
    }
    if (d.novaChave) {
      await env.DB.prepare("DELETE FROM ajustes WHERE chave = 'auto_chave_vendas'").run();
      await chaveDeVendas(env);
      return ajuda.json({ ok: true });
    }
    const integ = await lerIntegracoes(env);
    for (const k of [...CAMPOS_SECRETOS, ...CAMPOS_ABERTOS]) {
      if (d[k] === undefined) continue;
      const val = String(d[k] ?? "").trim().slice(0, 400);
      if (val) integ[k] = val; else delete integ[k];
    }
    if (d.desconectarML) for (const k of ["mlToken", "mlRefresh", "mlExpira", "mlUsuario"]) delete integ[k];
    await gravarIntegracoes(env, integ);
    return ajuda.json({ ok: true });
  }
  const integ = await lerIntegracoes(env);
  const k = await chaveDeVendas(env);
  const avisos = JSON.parse((await env.DB.prepare("SELECT valor FROM ajustes WHERE chave = 'avisos_venda'").first())?.valor || "[]");
  const salvos = Object.fromEntries(CAMPOS_SECRETOS.map((c) => [c, !!integ[c]]));
  for (const c of CAMPOS_ABERTOS) salvos[c] = integ[c] || "";
  return ajuda.json({
    enderecos: Object.fromEntries(Object.keys(PLATAFORMAS).map((p) => [p, `${url.origin}/api/venda/${p}?k=${k}`])),
    nomes: PLATAFORMAS, salvos, mlConectado: !!integ.mlRefresh, mlVolta: `${url.origin}/api/ml/retorno`,
    avisos: avisos.map((a) => ({ ...a, nome: PLATAFORMAS[a.plataforma] || a.plataforma })),
  });
}
