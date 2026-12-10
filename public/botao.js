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
  function enviar(dados) {
    var corpo = JSON.stringify(dados);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(destino, new Blob([corpo], { type: "text/plain" }))) return;
    } catch (e) {}
    try { fetch(destino, { method: "POST", body: corpo, keepalive: true, mode: "cors", headers: { "content-type": "text/plain" } }); } catch (e) {}
  }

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
      link: alvo.getAttribute("href") || ""
    });
  }, true);
})();
