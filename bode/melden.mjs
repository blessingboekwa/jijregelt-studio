// Meldingen naar de studio-app op je toestellen (Web Push), zonder extra pakketten.
// Versleuteling volgens RFC 8291 (aes128gcm), afzender bewezen met VAPID (RFC 8292).
// Alleen toestellen die in de studio zelf "Meldingen aan" hebben gekozen, krijgen iets.
// Staat er nog geen toestel aan, dan valt de melding terug op Telegram (als dat is ingesteld).
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const vanB64u = (s) => Buffer.from(s, "base64url");
const hmac = (sleutel, data) => createHmac("sha256", sleutel).update(data).digest();

// Eenmalig: een sleutelpaar voor de afzender (VAPID).
export function maakVapidSleutels() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const publiek = Buffer.concat([Buffer.from([4]), vanB64u(jwk.x), vanB64u(jwk.y)]);
  return { publiek: b64u(publiek), prive: jwk.d };
}

function vapidKop(endpoint, vapid, onderwerp) {
  const pub = vanB64u(vapid.publiek);
  const sleutel = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: vapid.prive, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: "jwk",
  });
  const kop = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const inhoud = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: onderwerp }));
  const handtekening = sign("sha256", Buffer.from(`${kop}.${inhoud}`), { key: sleutel, dsaEncoding: "ieee-p1363" });
  return `vapid t=${kop}.${inhoud}.${b64u(handtekening)}, k=${vapid.publiek}`;
}

// `vast` is alleen voor de test met het rekenvoorbeeld uit RFC 8291.
export function versleutel(abonnement, tekst, vast = {}) {
  const uaPubliek = vanB64u(abonnement.p256dh);
  const authGeheim = vanB64u(abonnement.auth);
  const ecdh = createECDH("prime256v1");
  let asPubliek;
  if (vast.asPrive) {
    ecdh.setPrivateKey(vanB64u(vast.asPrive));
    asPubliek = ecdh.getPublicKey();
  } else asPubliek = ecdh.generateKeys();
  const gedeeld = ecdh.computeSecret(uaPubliek);
  const ikm = hmac(hmac(authGeheim, gedeeld), Buffer.concat([Buffer.from("WebPush: info\0"), uaPubliek, asPubliek, Buffer.from([1])]));
  const zout = vast.zout ? vanB64u(vast.zout) : randomBytes(16);
  const prk = hmac(zout, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const versleuteld = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(tekst), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([zout, rs, Buffer.from([asPubliek.length]), asPubliek, versleuteld]);
}

// Stuur één melding naar één toestel. Geeft de HTTP-status terug.
export async function stuurPush(abonnement, bericht, vapid, onderwerp) {
  const r = await fetch(abonnement.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidKop(abonnement.endpoint, vapid, onderwerp),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body: versleutel(abonnement, JSON.stringify(bericht)),
  });
  return r.status;
}

// maakMelder({ url, sleutel, vapidPubliek, vapidPrive, telegramToken, telegramChat, studio }, log, droog)
// geeft meld({ titel, tekst, pad }) terug: true als de melding ergens is aangekomen.
export function maakMelder(cfg, log, droog) {
  const vapid = cfg.vapidPubliek && cfg.vapidPrive ? { publiek: cfg.vapidPubliek, prive: cfg.vapidPrive } : null;
  const koppen = { apikey: cfg.sleutel, ...(cfg.sleutel.startsWith("eyJ") ? { Authorization: `Bearer ${cfg.sleutel}` } : {}) };

  async function toestellen() {
    if (!vapid) return [];
    const r = await fetch(`${cfg.url}/rest/v1/push_abonnementen?select=id,endpoint,p256dh,auth`, { headers: koppen });
    return r.ok ? r.json() : []; // tabel nog niet aangemaakt: geen toestellen
  }

  async function viaTelegram(titel, tekst, pad) {
    if (!cfg.telegramToken || !cfg.telegramChat) return false;
    const r = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.telegramChat, text: [titel, tekst, `${cfg.studio}/${pad || ""}`].filter(Boolean).join("\n"), disable_web_page_preview: true }),
    });
    if (!r.ok) log(`Telegram-bericht lukte niet (${r.status}).`);
    return r.ok;
  }

  return async function meld({ titel, tekst = "", pad = "" }) {
    if (droog) {
      log(`(droog) Melding: ${titel}`);
      return true;
    }
    const lijst = await toestellen();
    let aangekomen = 0;
    for (const t of lijst) {
      try {
        const status = await stuurPush(t, { titel, tekst, pad }, vapid, cfg.studio);
        if (status === 404 || status === 410) {
          // Toestel heeft meldingen uitgezet of de app verwijderd: opruimen.
          await fetch(`${cfg.url}/rest/v1/push_abonnementen?id=eq.${t.id}`, { method: "DELETE", headers: koppen });
          log(`Toestel ${t.id} bestaat niet meer, verwijderd.`);
        } else if (status >= 200 && status < 300) aangekomen++;
        else log(`Melding naar toestel ${t.id} lukte niet (${status}).`);
      } catch (err) {
        log(`Melding naar toestel ${t.id} lukte niet: ${err.message}`);
      }
    }
    if (aangekomen) return true;
    if (lijst.length) return false; // later nog eens proberen
    if (cfg.telegramToken && cfg.telegramChat) return viaTelegram(titel, tekst, pad);
    return true; // nergens ingesteld: niet later alsnog alles in één keer sturen
  };
}
