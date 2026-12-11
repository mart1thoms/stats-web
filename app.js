import { deriveKey, decryptJson, toB64, fromB64 } from './crypto.js';

// Le déchiffrement exige une page sécurisée (https).
if (location.protocol === 'http:' && location.hostname !== 'localhost') location.replace(location.href.replace(/^http:/, 'https:'));

const DATA_URL = 'data/stats.json';
const CLE = 'cle-tableau';
const RAFRAICHIR_MS = 5 * 60 * 1000;
const NR = ['Non renseigné', 'Non déterminée'];
const trier = (obj) => Object.entries(obj || {}).sort((a, b) => (NR.includes(a[0]) - NR.includes(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
const somme = (obj) => Object.values(obj || {}).reduce((t, n) => t + n, 0);
const decaler = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const jourDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';

const nf = new Intl.NumberFormat('fr-FR');
const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const pct = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
const jourParis = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
const dateHeure = (t) => new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const heure = (t) => new Date(t).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const jjmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const jourLong = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

let cle = null, env = null, donnees = null, minuteur = null;
const EXT_ID = 'inilhbjabkhnkbndabbdnjbillidmdla'; // extension de collecte (présente seulement sur le PC qui collecte)

// ---------- Clé ----------

async function cleMemorisee(salt) {
  const brut = sessionStorage.getItem(CLE) || localStorage.getItem(CLE);
  if (!brut) return null;
  try {
    const m = JSON.parse(brut);
    if (m.salt !== salt) return null;
    return await crypto.subtle.importKey('raw', fromB64(m.k), 'AES-GCM', false, ['decrypt']);
  } catch { return null; }
}

function oublierCle() { sessionStorage.removeItem(CLE); localStorage.removeItem(CLE); cle = null; }

async function chargerFichier() {
  const r = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (r.status === 404) throw new Error('Aucune donnée publiée pour l’instant : lancez une première collecte depuis l’extension.');
  if (!r.ok) throw new Error(`Données indisponibles (HTTP ${r.status}).`);
  return r.json();
}

// ---------- Connexion ----------

$('connexion').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = $('entrer'), err = $('erreurConnexion');
  b.disabled = true; err.textContent = ''; b.textContent = 'Vérification…';
  try {
    if (!globalThis.crypto?.subtle) throw new Error('Ouvrez le tableau de bord en https:// (page non sécurisée).');
    env = await chargerFichier();
    const k = await deriveKey($('mdp').value, env.salt, env.iter, true);
    try { donnees = await decryptJson(env, k); } catch { throw new Error('Mot de passe incorrect.'); }
    const brut = JSON.stringify({ salt: env.salt, k: toB64(await crypto.subtle.exportKey('raw', k)) });
    ($('retenir').checked ? localStorage : sessionStorage).setItem(CLE, brut);
    cle = await crypto.subtle.importKey('raw', await crypto.subtle.exportKey('raw', k), 'AES-GCM', false, ['decrypt']);
    $('mdp').value = '';
    ouvrir();
  } catch (ex) {
    err.textContent = ex.message;
  } finally { b.disabled = false; b.textContent = 'Entrer'; }
});

$('deconnexion').addEventListener('click', () => {
  oublierCle(); donnees = null; clearInterval(minuteur);
  $('tableau').hidden = true; $('porte').hidden = false; $('mdp').focus();
});

// ---------- Extension de collecte ----------

function extension(msg) {
  return new Promise((resolve) => {
    try {
      if (!globalThis.chrome?.runtime?.sendMessage) return resolve(null);
      chrome.runtime.sendMessage(EXT_ID, msg, (r) => { void chrome.runtime.lastError; resolve(r || null); });
    } catch { resolve(null); }
  });
}

async function appliquerEnveloppe(e) {
  if (!e || e.salt !== env.salt) return;
  donnees = await decryptJson(e, cle);
  env = e;
  rendre();
}

async function actualiser(force) {
  const b = $('actualiser'), etat = $('etatActu');
  b.disabled = true; b.textContent = 'Actualisation…';
  etat.textContent = force ? 'Collecte en cours sur AssoConnect…' : '';
  try {
    const r = await extension({ type: 'collect', force });
    if (!r) { etat.textContent = 'Extension injoignable.'; return; }
    await appliquerEnveloppe(r.env);
    if (r.collected) etat.textContent = r.ok ? '' : 'La collecte a échoué : voir le message ci-dessus.';
    else if (force && r.attente) etat.textContent = `Dernière collecte il y a moins de 2 min : réessaie dans ${r.attente} s.`;
    else etat.textContent = '';
  } catch (e) {
    etat.textContent = `Actualisation impossible : ${e.message}`;
  } finally { b.disabled = false; b.textContent = 'Actualiser'; }
}

$('actualiser').addEventListener('click', () => actualiser(true));

async function detecterExtension() {
  const p = await extension({ type: 'ping' });
  $('actualiser').hidden = !p?.ok;
  if (p?.ok) actualiser(false); // collecte si les données ont plus de 30 min
}

function ouvrir() {
  $('porte').hidden = true; $('tableau').hidden = false;
  rendre();
  detecterExtension();
  clearInterval(minuteur);
  minuteur = setInterval(rafraichir, RAFRAICHIR_MS);
}

async function rafraichir() {
  try {
    const e = await chargerFichier();
    if (e.salt !== env.salt) { // mot de passe changé côté extension
      $('deconnexion').click();
      $('erreurConnexion').textContent = 'Le mot de passe a changé : saisissez le nouveau.';
      return;
    }
    env = e; donnees = await decryptJson(env, cle);
    rendre();
  } catch { rendreFraicheur(true); }
}

async function demarrer() {
  try {
    env = await chargerFichier();
    cle = await cleMemorisee(env.salt);
    if (cle) { donnees = await decryptJson(env, cle); ouvrir(); return; }
  } catch (ex) {
    if (cle) oublierCle();
    else if (ex.message && !/Mot de passe/.test(ex.message)) $('erreurConnexion').textContent = ex.message;
  }
  $('porte').hidden = false;
}

// ---------- Rendu ----------

function rendre() {
  const s = donnees.stats, st = donnees.status || {};
  $('edition').textContent = st.edition || '';
  rendreFraicheur(false);
  rendreAlertes();
  if (!s) { ['kBillets', 'kJauge', 'kMontant', 'kTx', 'k7', 'kMoy', 'kRecord', 'kComplet'].forEach((id) => { $(id).textContent = '—'; }); return; }

  const aujourdhui = jourParis(new Date());
  $('kBillets').textContent = nf.format(s.billets);
  $('kBilletsSous').textContent = `dont ${nf.format(s.parJour[aujourdhui] || 0)} aujourd’hui`;
  if (st.jauge) {
    const p = s.billets / st.jauge;
    $('kJauge').textContent = pct.format(p);
    $('kJaugeBarre').style.width = `${Math.min(100, p * 100)}%`;
    const reste = st.jauge - s.billets;
    $('kJaugeSous').textContent = reste >= 0 ? `${nf.format(reste)} places restantes sur ${nf.format(st.jauge)}` : `${nf.format(-reste)} au-delà de la jauge (${nf.format(st.jauge)})`;
  } else {
    $('kJauge').textContent = '—';
    $('kJaugeBarre').style.width = '0';
    $('kJaugeSous').textContent = 'Jauge non définie (options de l’extension)';
  }
  $('kMontant').textContent = eur0.format(s.montantDuCentimes / 100);
  $('kMontantSous').textContent = s.billets ? `${eur.format(s.montantDuCentimes / 100 / s.billets)} en moyenne par billet` : '';
  $('kTx').textContent = nf.format(s.transactions);
  $('kTxSous').textContent = s.transactions ? `${(s.billets / s.transactions).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} billet(s) par commande` : '';

  const jours = serieJours(s.parJour, aujourdhui);
  let cumul = 0;
  const cumuls = jours.map(([d, n]) => [d, (cumul += n)]);
  grapheLigne($('gCumul'), cumuls);
  grapheBarres($('gJour'), jours.map(([d, n]) => ({ x: jjmm(d), n, info: `${jourLong(d)} : <b>${nf.format(n)}</b> billet(s)` })), { pasEtiquettes: Math.ceil(jours.length / 8) });
  grapheBarres($('gHeure'), s.parHeure.map((n, h) => ({ x: `${h}h`, n, info: `${h}h–${h + 1}h : <b>${nf.format(n)}</b> billet(s)` })), { pasEtiquettes: 3 });

  rendreRythme(s, st, aujourdhui);
  rendreSites($('rSites'), s, aujourdhui);
  formationsParSite($('rFormSite'), s);
  tableauCroise($('tFormuleSite'), s.formuleParSite, s.site);
  const JS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
  const parJS = Array(7).fill(0);
  for (const [d, n] of Object.entries(s.parJour)) parJS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7] += n;
  grapheBarres($('gSemaine'), parJS.map((n, i) => ({ x: JS[i], n, info: `${JS[i]} : <b>${nf.format(n)}</b> billet(s) au total` })));
  const tailles = ['1', '2', '3', '4', '5+'];
  const tc = s.tailleCommande || {};
  grapheBarres($('gPanier'), tailles.map((k) => ({ x: k, n: tc[k] || 0, info: `<b>${nf.format(tc[k] || 0)}</b> commande(s) de ${k} billet${k === '1' ? '' : 's'}` })));

  repartition($('rFormule'), s.formule);
  repartition($('rPaiement'), s.paiement);
  repartition($('rMoyen'), s.moyen);
  repartition($('rSexe'), s.sexe);
  repartition($('rScanne'), s.scanne);
  tableJours($('tJour'), jours);
}

// ---------- Rythme et provenance ----------

function sommeJours(parJour, debut, fin) {
  let n = 0;
  for (const [d, v] of Object.entries(parJour || {})) if (d >= debut && d <= fin) n += v;
  return n;
}

function rendreRythme(s, st, auj) {
  const d7 = sommeJours(s.parJour, decaler(auj, -6), auj);
  const p7 = sommeJours(s.parJour, decaler(auj, -13), decaler(auj, -7));
  $('k7').textContent = nf.format(d7);
  const ecart = d7 - p7;
  $('k7Sous').textContent = p7 || d7 ? `${ecart >= 0 ? '+' : '−'}${nf.format(Math.abs(ecart))} par rapport aux 7 jours d’avant (${nf.format(p7)})` : '';
  const moy = d7 / 7;
  $('kMoy').textContent = moy.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const jours = Object.keys(s.parJour).sort();
  const depuis = jours.length ? Math.round((new Date(`${auj}T12:00:00Z`) - new Date(`${jours[0]}T12:00:00Z`)) / 86400000) + 1 : 0;
  $('kMoySous').textContent = depuis ? `sur 7 jours · ${(s.billets / depuis).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} depuis l’ouverture (${nf.format(depuis)} j)` : '';
  const record = Object.entries(s.parJour).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  $('kRecord').textContent = record ? nf.format(record[1]) : '—';
  $('kRecordSous').textContent = record ? `billets le ${jourLong(record[0])}` : '';
  const reste = st.jauge ? st.jauge - s.billets : null;
  if (reste == null) { $('kComplet').textContent = '—'; $('kCompletSous').textContent = 'Jauge non définie'; }
  else if (reste <= 0) { $('kComplet').textContent = 'Complet'; $('kCompletSous').textContent = 'Jauge atteinte'; }
  else if (moy > 0) {
    const n = Math.ceil(reste / moy);
    $('kComplet').textContent = n > 365 ? '> 1 an' : jourDate(decaler(auj, n));
    $('kCompletSous').textContent = `dans ~${nf.format(n)} j au rythme des 7 derniers jours (estimation)`;
  } else { $('kComplet').textContent = '—'; $('kCompletSous').textContent = 'Aucune vente ces 7 derniers jours'; }
}

function rendreSites(conteneur, s, auj) {
  conteneur.replaceChildren();
  conteneur.className = 'repart';
  const entrees = trier(s.site);
  const total = somme(s.site);
  if (!total) { const p = document.createElement('p'); p.className = 'vide'; p.textContent = 'Aucune donnée.'; conteneur.append(p); return; }
  const max = Math.max(...entrees.map(([, n]) => n));
  for (const [nom, n] of entrees) {
    const ligne = document.createElement('div'); ligne.className = 'repart-ligne';
    const a = document.createElement('span'); a.className = `repart-nom${NR.includes(nom) ? ' nr' : ''}`; a.textContent = nom;
    const b = document.createElement('span'); b.className = 'repart-val'; b.textContent = nf.format(n);
    const sm = document.createElement('small'); sm.textContent = pct.format(n / total); b.append(sm);
    const barre = document.createElement('div'); barre.className = 'repart-barre';
    const sp = document.createElement('span'); sp.style.width = `${(n / max) * 100}%`; barre.append(sp);
    const det = document.createElement('div'); det.className = 'repart-detail';
    const morceaux = [];
    const m = s.montantParSite?.[nom];
    if (m != null) morceaux.push(`${eur0.format(m / 100)} (${eur.format(m / 100 / n)} / billet)`);
    morceaux.push(`${nf.format(sommeJours(s.parJourSite?.[nom], decaler(auj, -6), auj))} ces 7 derniers jours`);
    const sexes = s.sexeParSite?.[nom];
    if (sexes) {
      const ts = somme(sexes);
      morceaux.push(trier(sexes).map(([k, v]) => `${k} ${pct.format(v / ts)}`).join(' · '));
    }
    det.textContent = morceaux.join(' — ');
    ligne.append(a, b, barre, det);
    conteneur.append(ligne);
  }
}

function formationsParSite(conteneur, s) {
  conteneur.replaceChildren();
  conteneur.className = 'repart';
  const groupes = s.formationParSite || {};
  const sites = trier(s.site);
  const tout = Object.values(groupes).flatMap((g) => Object.values(g));
  if (!tout.length) { const p = document.createElement('p'); p.className = 'vide'; p.textContent = 'Aucune donnée.'; conteneur.append(p); return; }
  const max = Math.max(...tout);
  // Sites avec sous-formations d'abord ; les libellés sans sous-formation (Extérieur, Non renseigné) vont sous « Autres ».
  const seul = ([site]) => { const e = Object.keys(groupes[site] || {}); return e.length === 1 && e[0] === site; };
  const blocs = sites.filter((x) => !seul(x)).map(([site, n]) => [site, n, trier(groupes[site])]);
  const autres = sites.filter(seul);
  if (autres.length) blocs.push(['Autres', autres.reduce((t, [, n]) => t + n, 0), autres]);
  for (const [titre, nBloc, entrees] of blocs) {
    const h = document.createElement('div'); h.className = 'groupe-site';
    const a = document.createElement('span'); a.textContent = titre;
    const b = document.createElement('span'); b.textContent = nf.format(nBloc);
    h.append(a, b); conteneur.append(h);
    for (const [nom, n] of entrees) {
      const ligne = document.createElement('div'); ligne.className = 'repart-ligne';
      const a = document.createElement('span'); a.className = `repart-nom${NR.includes(nom) ? ' nr' : ''}`; a.textContent = nom;
      const b = document.createElement('span'); b.className = 'repart-val'; b.textContent = nf.format(n);
      const sm = document.createElement('small'); sm.textContent = pct.format(n / nBloc); b.append(sm);
      const barre = document.createElement('div'); barre.className = 'repart-barre';
      const sp = document.createElement('span'); sp.style.width = `${(n / max) * 100}%`; barre.append(sp);
      ligne.append(a, b, barre);
      conteneur.append(ligne);
    }
  }
}

function tableauCroise(conteneur, croise = {}, lignesTot = {}) {
  conteneur.replaceChildren();
  const cols = {};
  for (const g of Object.values(croise)) for (const [k, v] of Object.entries(g)) cols[k] = (cols[k] || 0) + v;
  const colonnes = trier(cols).map(([k]) => k);
  const lignes = trier(lignesTot).map(([k]) => k).filter((k) => croise[k]);
  if (!colonnes.length || !lignes.length) { const p = document.createElement('p'); p.className = 'vide'; p.textContent = 'Aucune donnée.'; conteneur.append(p); return; }
  const t = document.createElement('table');
  const th = (txt, cls) => { const e = document.createElement('th'); e.textContent = txt; if (cls) e.className = cls; return e; };
  const trh = document.createElement('tr');
  trh.append(th('Provenance'), ...colonnes.map((c) => th(c, NR.includes(c) ? 'nr' : '')));
  const thead = document.createElement('thead'); thead.append(trh); t.append(thead);
  const tb = document.createElement('tbody');
  for (const l of lignes) {
    const tr = document.createElement('tr');
    const tot = somme(croise[l]);
    const td0 = document.createElement('td'); td0.textContent = l; if (NR.includes(l)) td0.className = 'nr'; tr.append(td0);
    for (const c of colonnes) {
      const v = croise[l][c] || 0;
      const td = document.createElement('td');
      td.textContent = v ? nf.format(v) : '·';
      if (v) { const sm = document.createElement('small'); sm.textContent = pct.format(v / tot); td.append(sm); }
      tr.append(td);
    }
    tb.append(tr);
  }
  t.append(tb);
  conteneur.append(t);
}

function rendreFraicheur(echecReseau) {
  const st = donnees?.status || {};
  const el = $('fraicheur');
  if (!st.lastSuccess) { el.textContent = 'Aucune collecte réussie pour l’instant.'; return; }
  const min = Math.round((Date.now() - st.lastSuccess) / 60000);
  const depuis = min < 60 ? `il y a ${min} min` : min < 2880 ? `il y a ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `il y a ${Math.floor(min / 1440)} jours`;
  let txt = `Données du ${dateHeure(st.lastSuccess)} (${depuis}).`;
  const [a, b] = st.intervalle || [90, 150];
  if (st.lastAttempt && !st.paused) {
    const t1 = st.lastAttempt + a * 60000, t2 = st.lastAttempt + b * 60000;
    if (t2 > Date.now()) txt += ` Prochaine mise à jour entre ${heure(t1)} et ${heure(t2)}.`;
  }
  if (echecReseau) txt += ' Actualisation impossible, nouvel essai dans 5 min.';
  el.textContent = txt;
}

function rendreAlertes() {
  const st = donnees.status || {}, s = donnees.stats;
  const box = $('alertes');
  box.replaceChildren();
  const ajouter = (cls, txt) => { const d = document.createElement('div'); d.className = `alerte ${cls}`; const p = document.createElement('div'); p.textContent = txt; d.append(p); box.append(d); };
  const err = st.lastError;
  if (err && (!st.lastSuccess || err.t > st.lastSuccess)) {
    ajouter('erreur-bloc', `Dernière collecte en échec (${dateHeure(err.t)}) : ${err.message}${s ? ' Les chiffres affichés sont ceux de la dernière collecte réussie.' : ''}`);
  }
  if (st.paused) ajouter('erreur-bloc', 'Collecte automatique en pause : reconnectez-vous à AssoConnect sur l’ordinateur qui porte l’extension, puis cliquez « Collecter maintenant ».');
  const [, b] = st.intervalle || [90, 150];
  if (st.lastSuccess && Date.now() - st.lastSuccess > 2 * b * 60000 && !st.paused) {
    ajouter('info', 'Données anciennes : l’ordinateur qui porte l’extension est peut-être éteint ou Chrome fermé.');
  }
  for (const w of s?.warnings || []) ajouter('info', w);
}

// ---------- Séries ----------

function serieJours(parJour, aujourdhui) {
  const cles = Object.keys(parJour).sort();
  if (!cles.length) return [];
  const fin = aujourdhui > cles.at(-1) ? aujourdhui : cles.at(-1);
  const out = [];
  for (let d = new Date(`${cles[0]}T12:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    out.push([iso, parJour[iso] || 0]);
    if (iso >= fin || out.length > 800) break;
  }
  return out;
}

function graduations(max, n = 4) {
  if (max <= 0) return [0, 1];
  const brut = max / n, p = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= brut);
  const pasEntier = Math.max(1, Math.round(pas));
  const t = [];
  for (let v = 0; v < max + pasEntier; v += pasEntier) t.push(v);
  return t;
}

// ---------- Graphiques SVG ----------

function el(nom, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, nom);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
}

function cadre(conteneur, hauteur) {
  conteneur.replaceChildren();
  const W = Math.max(280, conteneur.clientWidth || 600), H = hauteur;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' }, conteneur);
  return { svg, W, H, m: { g: 40, d: 12, h: 12, b: 26 } };
}

function axeY(svg, W, m, y, ticks) {
  for (const v of ticks) {
    el('line', { class: v === 0 ? 'axe' : 'grille', x1: m.g, x2: W - m.d, y1: y(v), y2: y(v) }, svg);
    el('text', { x: m.g - 8, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = nf.format(v);
  }
}

function vide(conteneur) {
  conteneur.replaceChildren();
  const p = document.createElement('p'); p.className = 'vide'; p.textContent = 'Aucune vente pour l’instant.'; conteneur.append(p);
}

function grapheLigne(conteneur, points) {
  if (!points.length) return vide(conteneur);
  const { svg, W, H, m } = cadre(conteneur, 260);
  svg.setAttribute('aria-label', `Cumul des billets vendus : ${nf.format(points.at(-1)[1])} au ${jjmm(points.at(-1)[0])}`);
  const ticks = graduations(points.at(-1)[1]);
  const ymax = ticks.at(-1);
  const n = points.length;
  const x = (i) => m.g + (n === 1 ? (W - m.g - m.d) / 2 : (i * (W - m.g - m.d)) / (n - 1));
  const y = (v) => H - m.b - (v / ymax) * (H - m.h - m.b);
  axeY(svg, W, m, y, ticks);
  const pas = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - m.g) / 70))));
  points.forEach(([d], i) => { if (i % pas === 0 || i === n - 1) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = jjmm(d); });
  const chemin = points.map(([, v], i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  el('path', { class: 'aire', d: `${chemin}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z` }, svg);
  el('path', { class: 'ligne', d: chemin }, svg);
  const viseur = el('line', { class: 'viseur', y1: m.h, y2: H - m.b, visibility: 'hidden' }, svg);
  const point = el('circle', { class: 'point', r: 4.5, visibility: 'hidden' }, svg);
  const cible = el('rect', { class: 'cible', x: m.g, y: 0, width: W - m.g - m.d, height: H - m.b }, svg);
  const montrer = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.g) / (W - m.g - m.d)) * (n - 1))));
    const [d, v] = points[i];
    for (const [k, val] of [['x1', x(i)], ['x2', x(i)]]) viseur.setAttribute(k, val);
    point.setAttribute('cx', x(i)); point.setAttribute('cy', y(v));
    viseur.setAttribute('visibility', 'visible'); point.setAttribute('visibility', 'visible');
    infobulle(`${jourLong(d)} : <b>${nf.format(v)}</b> billets au total`, r.left + (x(i) / W) * r.width, r.top + (y(v) / H) * r.height);
  };
  cible.addEventListener('pointermove', montrer);
  cible.addEventListener('pointerdown', montrer);
  cible.addEventListener('pointerleave', () => { viseur.setAttribute('visibility', 'hidden'); point.setAttribute('visibility', 'hidden'); cacherInfobulle(); });
}

function grapheBarres(conteneur, barres, { pasEtiquettes = 1 } = {}) {
  if (!barres.some((b) => b.n > 0)) return vide(conteneur);
  const { svg, W, H, m } = cadre(conteneur, 220);
  svg.setAttribute('aria-label', 'Histogramme');
  const ticks = graduations(Math.max(...barres.map((b) => b.n)));
  const ymax = ticks.at(-1);
  const y = (v) => H - m.b - (v / ymax) * (H - m.h - m.b);
  axeY(svg, W, m, y, ticks);
  const larg = (W - m.g - m.d) / barres.length;
  const ecart = Math.min(2, larg * 0.2) + larg * 0.15;
  barres.forEach((b, i) => {
    const x0 = m.g + i * larg;
    const g = el('g', {}, svg);
    const cible = el('rect', { class: 'cible', x: x0, y: m.h, width: larg, height: H - m.h - m.b }, g);
    const hBarre = Math.max(0, y(0) - y(b.n));
    const bw = Math.max(1, larg - ecart);
    if (b.n > 0) {
      const r = Math.min(4, bw / 2, hBarre);
      const bx = x0 + ecart / 2, by = y(b.n);
      // Extrémité arrondie, base droite sur l'axe.
      el('path', { class: 'barre', d: `M${bx},${y(0)}V${by + r}Q${bx},${by} ${bx + r},${by}H${bx + bw - r}Q${bx + bw},${by} ${bx + bw},${by + r}V${y(0)}Z` }, g);
    }
    if (i % pasEtiquettes === 0) el('text', { x: x0 + larg / 2, y: H - 6, 'text-anchor': 'middle' }, svg).textContent = b.x;
    const montrer = () => {
      const r = svg.getBoundingClientRect();
      infobulle(b.info, r.left + ((x0 + larg / 2) / W) * r.width, r.top + (y(b.n) / H) * r.height);
      g.querySelector('.barre')?.classList.add('survol');
    };
    cible.addEventListener('pointerenter', montrer);
    cible.addEventListener('pointerdown', montrer);
    cible.addEventListener('pointerleave', () => { cacherInfobulle(); g.querySelector('.barre')?.classList.remove('survol'); });
  });
}

function repartition(conteneur, obj = {}) {
  conteneur.replaceChildren();
  conteneur.className = 'repart';
  const entrees = Object.entries(obj).sort((a, b) => (NR.includes(a[0]) - NR.includes(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
  const total = entrees.reduce((t, [, n]) => t + n, 0);
  if (!total) { const p = document.createElement('p'); p.className = 'vide'; p.textContent = 'Aucune donnée.'; conteneur.append(p); return; }
  const max = Math.max(...entrees.map(([, n]) => n));
  for (const [nom, n] of entrees) {
    const ligne = document.createElement('div'); ligne.className = 'repart-ligne';
    const a = document.createElement('span'); a.className = `repart-nom${NR.includes(nom) ? ' nr' : ''}`; a.textContent = nom;
    const b = document.createElement('span'); b.className = 'repart-val'; b.textContent = nf.format(n);
    const sm = document.createElement('small'); sm.textContent = pct.format(n / total); b.append(sm);
    const barre = document.createElement('div'); barre.className = 'repart-barre';
    const sp = document.createElement('span'); sp.style.width = `${(n / max) * 100}%`; barre.append(sp);
    ligne.append(a, b, barre);
    conteneur.append(ligne);
  }
}

function tableJours(conteneur, jours) {
  conteneur.replaceChildren();
  if (!jours.length) return;
  const t = document.createElement('table');
  t.innerHTML = '<thead><tr><th>Jour</th><th>Billets</th><th>Cumul</th></tr></thead>';
  const tb = document.createElement('tbody');
  let c = 0;
  for (const [d, n] of jours) {
    c += n;
    const tr = document.createElement('tr');
    for (const v of [jourLong(d), nf.format(n), nf.format(c)]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    tb.append(tr);
  }
  t.append(tb);
  conteneur.append(t);
}

// ---------- Infobulle ----------

function infobulle(html, x, y) {
  const b = $('infobulle');
  b.innerHTML = html; // contenu construit ici à partir de nombres et de dates uniquement
  b.hidden = false;
  const w = b.offsetWidth / 2 + 8;
  b.style.left = `${Math.max(w, Math.min(window.innerWidth - w, x))}px`;
  b.style.top = `${Math.max(48, y)}px`;
}
function cacherInfobulle() { $('infobulle').hidden = true; }

let attente;
window.addEventListener('resize', () => { clearTimeout(attente); attente = setTimeout(() => { if (donnees && !$('tableau').hidden) rendre(); }, 150); });

demarrer();
