/*! Globo ao Vivo · botão "Clique em Comprar" (nível 1)
 * Cole no seu site, antes de </body>:
 *   <script src="https://SEU-PAINEL/botao.js" defer></script>
 * E marque o botão de compra:
 *   <a href="..." data-globo data-produto="Sérum Vitamina C" data-valor="89.90">Comprar</a>
 * Sem como editar o botão? Diga quais botões contar no próprio script:
 *   <script src="https://SEU-PAINEL/botao.js" data-seletor=".botao-comprar, a[href*='mercadolivre']" defer></script>
 * Seu site já tem o nome e o preço em outro lugar? Defina, antes deste script:
 *   window.globoProduto = function (link) { return { produto: "...", valor: 89.9 }; };
 * Categoria (para comissão por categoria): data-categoria="Rosto".
 * Página de um produto só: conta a visita (Vistos × clicados) e, se ligado nos Ajustes, mostra o contador
 *   "N cliques em Comprar hoje neste produto" embaixo do botão. Para nunca mostrar: data-contador="nao".
 * De onde veio (Instagram, TikTok, WhatsApp, Google...) é descoberto sozinho; para saber o post,
 * use no link: ?utm_source=instagram&utm_campaign=nome-do-post
 * Não envia nada sobre o cliente: só o produto, o valor, a origem e o site.
 */
(function () {
  var eu = document.currentScript;
  if (!eu) return;
  var destino = new URL("/api/clique", eu.src).toString();
  var seletor = "[data-globo]" + (eu.getAttribute("data-seletor") ? ", " + eu.getAttribute("data-seletor") : "");

  function descobrirOrigem() {
    var q = new URLSearchParams(location.search), ua = navigator.userAgent || "", ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) {}
    var fonte = (q.get("utm_source") || q.get("origem") || "").toLowerCase();
    var mapaFonte = [["instagram", /insta|^ig$/], ["tiktok", /tiktok|^tt$/], ["whatsapp", /whats|^wa$|^zap/], ["facebook", /face|^fb$/],
      ["google", /google/], ["youtube", /youtube|^yt$/], ["pinterest", /pinterest/], ["kwai", /kwai/]];
    var origem = "";
    for (var i = 0; i < mapaFonte.length && fonte; i++) if (mapaFonte[i][1].test(fonte)) origem = mapaFonte[i][0];
    if (!origem && fonte) origem = fonte.slice(0, 30);
    if (!origem) {
      if (/Instagram/i.test(ua)) origem = "instagram";
      else if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) origem = "tiktok";
      else if (/FBAN|FBAV|FB_IAB/i.test(ua)) origem = "facebook";
      else if (/instagram\./.test(ref)) origem = "instagram";
      else if (/tiktok\./.test(ref)) origem = "tiktok";
      else if (/whatsapp|wa\.me/.test(ref)) origem = "whatsapp";
      else if (/facebook\.|fb\.me/.test(ref)) origem = "facebook";
      else if (/google\./.test(ref)) origem = "google";
      else if (/youtube\.|youtu\.be/.test(ref)) origem = "youtube";
      else if (/pinterest\./.test(ref)) origem = "pinterest";
      else if (/kwai/.test(ref)) origem = "kwai";
      else if (ref && ref === location.hostname.replace(/^www\./, "")) origem = "";
      else if (ref) origem = "outro";
      else origem = "direto";
    }
    return { origem: origem, campanha: (q.get("utm_campaign") || q.get("post") || "").slice(0, 60) };
  }
  var visita = null;
  try { visita = JSON.parse(sessionStorage.getItem("globo-origem") || "null"); } catch (e) {}
  var agoraVeio = descobrirOrigem();
  if (!visita || (agoraVeio.origem && agoraVeio.origem !== "direto" && agoraVeio.origem !== visita.origem) || agoraVeio.campanha) {
    if (agoraVeio.origem || !visita) visita = agoraVeio;
    try { sessionStorage.setItem("globo-origem", JSON.stringify(visita)); } catch (e) {}
  }

  function meta(nome) {
    var m = document.querySelector('meta[property="' + nome + '"], meta[name="' + nome + '"]');
    return m ? m.getAttribute("content") : "";
  }
  // foto do produto: data-foto no botão, a imagem do cartão em volta do botão ou a imagem da página
  function fotoDe(b, info) {
    var f = b.getAttribute("data-foto") || (info && info.foto) || "";
    for (var el = b.parentElement, i = 0; !f && el && i < 5; el = el.parentElement, i++) {
      var img = el.querySelector("img");
      if (img && (img.currentSrc || img.src) && (img.naturalWidth || 200) >= 80) f = img.currentSrc || img.src;
    }
    f = f || meta("og:image") || "";
    try { f = new URL(f, location.href).href; } catch (e) { f = ""; }
    return /^https:\/\//.test(f) ? f.slice(0, 400) : "";
  }
  function enviar(dados, url) {
    var corpo = JSON.stringify(dados), alvo = url || destino;
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(alvo, new Blob([corpo], { type: "text/plain" }))) return;
    } catch (e) {}
    try { fetch(alvo, { method: "POST", body: corpo, keepalive: true, mode: "cors", headers: { "content-type": "text/plain" } }); } catch (e) {}
  }

  // Página de UM produto: conta a visita (Vistos × clicados) e, se ligado nos Ajustes,
  // mostra "N cliques em Comprar hoje neste produto" embaixo do botão.
  function nomeDoProduto(b) {
    var info = null;
    try { if (typeof window.globoProduto === "function") info = window.globoProduto(b); } catch (e) {}
    return (b.getAttribute("data-produto") || (info && info.produto) || meta("og:title") || document.title || "").trim().slice(0, 120);
  }
  var visitaFeita = false;
  function paginaDeProduto() {
    if (visitaFeita) return true;
    var botoes = document.querySelectorAll(seletor);
    if (!botoes.length || botoes.length > 4) return false;
    var nomes = {}, links = [], n = 0;
    for (var i = 0; i < botoes.length; i++) {
      var nome = nomeDoProduto(botoes[i]); if (nome && !nomes[nome]) { nomes[nome] = 1; n++; }
      var h = botoes[i].getAttribute("href") || ""; if (/^https:/.test(h)) links.push(h);
    }
    if (n !== 1) return false;
    visitaFeita = true;
    var produto = Object.keys(nomes)[0];
    enviar({ produto: produto, origem: (visita && visita.origem) || "direto", links: links.slice(0, 5), foto: meta("og:image") || "" }, new URL("/api/visita", eu.src).toString());
    if (!window.fetch || eu.getAttribute("data-contador") === "nao") return true;
    fetch(new URL("/api/contador?produto=" + encodeURIComponent(produto), eu.src).toString(), { mode: "cors" })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.ligado || !(d.produto >= d.minimo) || document.getElementById("globo-contador")) return;
        var p = document.createElement("p");
        p.id = "globo-contador";
        p.textContent = "🔥 " + d.produto + (d.produto === 1 ? " clique" : " cliques") + " em Comprar hoje neste produto";
        p.style.cssText = "margin:10px 0 0;font-size:14px;font-weight:700;color:inherit;opacity:.85;text-align:center";
        botoes[0].insertAdjacentElement("afterend", p);
      }).catch(function () {});
    return true;
  }
  function tentarPagina() { if (!paginaDeProduto()) setTimeout(paginaDeProduto, 1500); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tentarPagina); else tentarPagina();

  document.addEventListener("click", function (ev) {
    var alvo = ev.target && ev.target.closest ? ev.target.closest(seletor) : null;
    if (!alvo) return;
    var agora = Date.now();
    if (alvo.__globo && agora - alvo.__globo < 3000) return; // clique duplo conta uma vez
    alvo.__globo = agora;
    var info = null;
    try { if (typeof window.globoProduto === "function") info = window.globoProduto(alvo); } catch (e) {}
    info = info || {};
    enviar({
      produto: alvo.getAttribute("data-produto") || info.produto || meta("og:title") || document.title,
      valor: alvo.getAttribute("data-valor") || (info.valor != null ? info.valor : "") || meta("product:price:amount") || "",
      categoria: alvo.getAttribute("data-categoria") || info.categoria || "",
      origem: (visita && visita.origem) || "direto",
      campanha: (visita && visita.campanha) || "",
      link: alvo.getAttribute("href") || "",
      foto: fotoDe(alvo, info)
    });
  }, true);
})();
