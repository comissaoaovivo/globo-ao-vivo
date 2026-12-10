// Globo ao Vivo: notificações push (Web Push, RFC 8291 + VAPID, RFC 8292), só com WebCrypto.
// Cada aparelho inscrito recebe "Clique em Comprar · produto · cidade", mesmo com a tela bloqueada.

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const junta = (...partes) => {
  const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0; for (const p of partes) { out.set(p, i); i += p.length; }
  return out;
};

async function hkdf(salt, ikm, info, bytes) {
  const chave = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, chave, bytes * 8));
}

/** Criptografa a mensagem para um aparelho (aes128gcm, RFC 8188/8291). */
export async function criptografar(texto, p256dh, auth) {
  const uaPublica = deB64u(p256dh), segredo = deB64u(auth);
  const efemera = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublica = new Uint8Array(await crypto.subtle.exportKey("raw", efemera.publicKey));
  const uaChave = await crypto.subtle.importKey("raw", uaPublica, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const compartilhado = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaChave }, efemera.privateKey, 256));

  const ikm = await hkdf(segredo, compartilhado, junta(enc.encode("WebPush: info\0"), uaPublica, asPublica), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const chaveAes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, chaveAes, junta(enc.encode(texto), new Uint8Array([2]))));

  const cabecalho = new Uint8Array(21);
  cabecalho.set(salt, 0);
  new DataView(cabecalho.buffer).setUint32(16, 4096);
  cabecalho[20] = asPublica.length;
  return junta(cabecalho, asPublica, cifrado);
}

/** Assinatura VAPID: prova para o serviço de push que a mensagem vem deste painel. */
export async function vapid(endpoint, privadaJwk, publica, contato) {
  const jwk = typeof privadaJwk === "string" ? JSON.parse(privadaJwk) : privadaJwk;
  const chave = await crypto.subtle.importKey("jwk", { ...jwk, key_ops: ["sign"], ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const cab = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const corpo = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contato })));
  const assinatura = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, chave, enc.encode(`${cab}.${corpo}`));
  return `vapid t=${cab}.${corpo}.${b64u(assinatura)}, k=${publica}`;
}

/** Envia para todos os aparelhos inscritos; apaga os que não existem mais. */
export async function notificarTodos(env, mensagem, contato) {
  if (!env.VAPID_PRIVADA || !env.VAPID_PUBLICA) return;
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM inscricoes").all();
  const texto = JSON.stringify(mensagem);
  await Promise.all(results.map(async (i) => {
    try {
      const r = await fetch(i.endpoint, {
        method: "POST",
        headers: {
          authorization: await vapid(i.endpoint, env.VAPID_PRIVADA, env.VAPID_PUBLICA, contato),
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: "300",
          urgency: "high",
        },
        body: await criptografar(texto, i.p256dh, i.auth),
      });
      if (r.status === 404 || r.status === 410) await env.DB.prepare("DELETE FROM inscricoes WHERE endpoint = ?").bind(i.endpoint).run();
      else if (!r.ok) console.log("push recusado", r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.log("push falhou", String(e)); }
  }));
}
