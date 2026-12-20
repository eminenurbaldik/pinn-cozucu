// PINN Çözücü arayüzü: form, canlı eğitim takibi ve sonuç grafikleri.
'use strict';
const $ = (id) => document.getElementById(id);
const RENK = ['#0b3a53', '#1f6e8c', '#5fa8c4', '#e07a2f', '#7a4fb5'];
const YAZI = { family: 'system-ui, sans-serif', size: 12, color: '#3b4852' };
const DUZEN = (ek = {}) => ({ margin: { l: 60, r: 16, t: 12, b: 48 }, font: YAZI, paper_bgcolor: 'rgba(0,0,0,0)',
  plot_bgcolor: 'rgba(0,0,0,0)', legend: { orientation: 'h', y: -0.25 }, ...ek });
const INFERNO = [[0, '#000004'], [0.13, '#1b0c41'], [0.25, '#4a0c6b'], [0.38, '#781c6d'], [0.5, '#a52c60'], [0.63, '#cf4446'], [0.75, '#ed6925'], [0.88, '#fb9b06'], [1, '#fcffa4']];
const eksen = (metin, ek = {}) => ({ title: { text: metin }, ...ek });
const AYAR = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ['lasso2d', 'select2d'] };

const { Denklem, Fonksiyon, DenklemHatasi } = window.PINN_DENKLEM;
let calisiyor = false, iptalIstegi = false, sonuc = null, secilenOrnek = null;

// ---------- biçimlendirme
function sayi(v, b = 3) {
  if (v == null || !isFinite(v)) return '—';
  if (v !== 0 && (Math.abs(v) < 1e-2 || Math.abs(v) >= 1e5)) return v.toExponential(b).replace('.', ',');
  return v.toLocaleString('tr-TR', { maximumFractionDigits: b });
}
function kacis(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
// u_xx -> u<sub>xx</sub>, ^2 -> <sup>2</sup>, * -> · : sunucuya gitmeden anlık önizleme
function guzel(metin) {
  let s = kacis(metin);
  s = s.replace(/\bu_([xt]+)\b/g, 'u<sub>$1</sub>');
  s = s.replace(/\^\(([^)]*)\)/g, '<sup>$1</sup>').replace(/\^([0-9.]+|[a-z])/g, '<sup>$1</sup>');
  s = s.replace(/\*\*/g, '^').replace(/\*/g, ' · ').replace(/\bpi\b/g, 'π').replace(/-/g, ' − ').replace(/\+/g, ' + ').replace(/=/g, ' = ');
  return s.replace(/\s+/g, ' ');
}

// ---------- form
function formuDoldur(o) {
  const a = { ...VARSAYILAN_AYAR, ...o };
  for (const k of ['denklem', 'ic', 'ic_t', 'x_min', 'x_max', 't_max', 'analitik', 'katman', 'noron', 'epoch',
    'n_0', 'lr', 'n_f', 'agirlik_ic', 'agirlik_bc', 'tohumlar']) $(k).value = a[k] ?? '';
  $('sinirTur').value = a.sinir?.tur || 'dirichlet';
  $('sol').value = a.sinir?.sol ?? '0';
  $('sag').value = a.sinir?.sag ?? '0';
  sinirGuncelle(); denklemDegisti();
}
function formuOku() {
  const n = (id) => Number($(id).value);
  const tur = $('sinirTur').value;
  return {
    denklem: $('denklem').value, ic: $('ic').value, ic_t: $('ic_t').value || null,
    x_min: n('x_min'), x_max: n('x_max'), t_max: n('t_max'), analitik: $('analitik').value.trim() || null,
    sinir: tur === 'periyodik' ? { tur } : { tur, sol: $('sol').value, sag: $('sag').value },
    katman: n('katman'), noron: n('noron'), epoch: n('epoch'), n_0: n('n_0'), lr: n('lr'), n_f: n('n_f'),
    agirlik_ic: n('agirlik_ic'), agirlik_bc: n('agirlik_bc'),
    tohumlar: $('tohumlar').value.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite),
  };
}
function sinirGuncelle() {
  const tur = $('sinirTur').value;
  $('sinirKutu').hidden = tur === 'periyodik';
  const u = tur === 'neumann' ? 'u<sub>x</sub>' : 'u';
  $('solEtiket').innerHTML = `${u}(x_min, t) =`;
  $('sagEtiket').innerHTML = `${u}(x_max, t) =`;
}
let denetimZamani = null;
function denklemDegisti() {
  const d = $('denklem').value;
  $('onizleme').innerHTML = d ? guzel(d) : '<span style="color:#9aa">denklem önizlemesi</span>';
  $('ictKutu').hidden = !/\bu_tt\b/.test(d);
  clearTimeout(denetimZamani);
  denetimZamani = setTimeout(() => {   // yazarken ayrıştır: hatayı hemen göster
    if (!d.trim()) { $('denklemHata').hidden = true; return; }
    try { new Denklem(d); $('denklemHata').hidden = true; }
    catch (h) { $('denklemHata').hidden = false; $('denklemHata').textContent = h.message; }
  }, 250);
}

// ---------- formu doğrula ve problemi kur
const SINIR = { epoch: 20000, n_f: 8000, n_0: 1000, katman: 8, noron: 96 };
function problemKur(a) {
  const D = new Denklem(a.denklem);
  if (!(a.x_max > a.x_min) || !(a.t_max > 0)) throw new DenklemHatasi('Bölge hatalı: x max > x min ve t max > 0 olmalı.');
  for (const [k, v] of Object.entries(SINIR)) {
    if (!(a[k] >= 1)) throw new DenklemHatasi(`${k} pozitif bir sayı olmalı.`);
    if (a[k] > v) throw new DenklemHatasi(`${k} en fazla ${v} olabilir (tarayıcı sınırı).`);
  }
  const p = { denklem: D, xMin: a.x_min, xMax: a.x_max, tMax: a.t_max, sinir: a.sinir.tur,
    ic: new Fonksiyon(a.ic, ['x']), katman: Math.round(a.katman), noron: Math.round(a.noron), epoch: Math.round(a.epoch),
    nf: Math.round(a.n_f), n0: Math.round(a.n_0), nb: Math.round(a.n_0), lr: a.lr || 1e-3,
    wIc: a.agirlik_ic || 1, wBc: a.agirlik_bc || 1, tohumlar: (a.tohumlar.length ? a.tohumlar : [1234]).slice(0, 5) };
  if (D.zamanMertebesi >= 2) {
    if (!a.ic_t) throw new DenklemHatasi('Denklemde u_tt var: ikinci başlangıç koşulu u_t(x, 0) gerekli.');
    p.icT = new Fonksiyon(a.ic_t, ['x']);
  }
  if (p.sinir !== 'periyodik') { p.sol = new Fonksiyon(a.sinir.sol, ['t']); p.sag = new Fonksiyon(a.sinir.sag, ['t']); }
  if (a.analitik) p.analitik = new Fonksiyon(a.analitik, ['x', 't']);
  return p;
}

const IZ_X = 128, IZ_T = 81;
const bekle = () => new Promise((r) => setTimeout(r, 30));

async function cozBaslat() {
  if (calisiyor) return;
  const ayar = formuOku();
  let p;
  try { p = problemKur(ayar); } catch (h) { durumYaz(h.message, true); return; }
  calisiyor = true; iptalIstegi = false; sonuc = null;
  $('cozDugme').disabled = true; $('durDugme').hidden = false; $('ilerlemeKutu').hidden = false;
  hazirla(ayar);
  kodGoster(p.denklem);
  const xIz = Array.from({ length: IZ_X }, (_, i) => p.xMin + (p.xMax - p.xMin) * i / (IZ_X - 1));
  const tIz = Array.from({ length: IZ_T }, (_, j) => p.tMax * j / (IZ_T - 1));
  try {
    durumYaz(p.analitik ? 'Analitik çözüm hesaplanıyor…' : 'Referans çözüm (sonlu farklar) hesaplanıyor…');
    await bekle();
    const { ref, tur } = PINN_REFERANS.referansCoz(p, xIz, tIz);
    const kosular = [], canli = [];
    for (let i = 0; i < p.tohumlar.length && !iptalIstegi; i++) {
      const tohum = p.tohumlar[i];
      const k = await PINN_MOTOR.egit(p, tohum, ref, xIz, tIz, (o) => {
        canli[i] = { tohum, gecmis: o.gecmis, dogrulama: o.dogrulama };
        const yuzde = 100 * (i + o.adim / o.toplam) / p.tohumlar.length;
        $('ilerlemeCubuk').style.width = yuzde + '%';
        durumYaz(`Eğitim · tohum ${tohum} (${i + 1}/${p.tohumlar.length}) · ${o.adim} / ${o.toplam}`);
        egrileriCiz(canli.filter(Boolean));
      }, () => iptalIstegi);
      kosular.push(k);
    }
    sonuc = { denklem: p.denklem, x: xIz, t: tIz, referans: ref, referans_tur: tur, kosular };
    durumYaz(iptalIstegi ? 'Durduruldu; o ana kadarki sonuçlar gösteriliyor.' : 'Tamamlandı.');
    sonuclariGoster();
  } catch (h) {
    console.error(h);
    durumYaz('Eğitim sırasında hata: ' + h.message, true);
  } finally {
    calisiyor = false;
    $('cozDugme').disabled = false; $('durDugme').hidden = true; $('ilerlemeKutu').hidden = true;
  }
}
function durumYaz(m, hata = false) { $('durum').textContent = m; $('durum').className = 'durum' + (hata ? ' hata' : ''); }

// ---------- sonuç ekranları
function hazirla(ayar) {
  $('bosDurum').hidden = true;
  const o = secilenOrnek && secilenOrnek.denklem === ayar.denklem ? secilenOrnek : null;
  $('baslik').textContent = o ? o.ad : 'Kendi denkleminiz';
  $('baslikDenklem').innerHTML = guzel(ayar.denklem);
  $('baslikAciklama').textContent = o ? o.aciklama : 'Kullanıcının yazdığı denklem; koşullar formdan alınır.';
  for (const id of ['baslikKart', 'egriler']) $(id).hidden = false;
  for (const id of ['kartlar', 'kosuKart', 'cozumKart']) $(id).hidden = true;
  Plotly.purge('gKayip'); Plotly.purge('gDogrulama');
}
function kodGoster(D) {
  $('kodKart').hidden = false;
  $('rezidu').innerHTML = guzel(PINN_DENKLEM.yaz(D.agac).replace(/Math\.PI/g, 'pi').replace(/Math\.E/g, 'e').replace(/Math\./g, '').replace(/ \*\* /g, '^')) + ' = 0';
  $('turevListe').innerHTML = D.turevler.map((t) => `<span class="cip">${guzel('u_' + t)}</span>`).join('');
  $('uretilenKod').textContent = D.kod();
}

function egrileriCiz(kosular) {
  const kayip = kosular.map((k, i) => ({ x: k.gecmis.epoch.map((e) => Math.max(e, 1)), y: k.gecmis.kayip.slice(), mode: 'lines',
    name: 'tohum ' + k.tohum, line: { color: RENK[i % RENK.length], width: 1.4 } }));
  Plotly.react('gKayip', kayip, DUZEN({ xaxis: eksen('epoch', { type: 'log' }), yaxis: eksen('kayıp', { type: 'log', exponentformat: 'power' }) }), AYAR);
  const dog = kosular.filter((k) => k.dogrulama.epoch.length).map((k, i) => ({ x: k.dogrulama.epoch.slice(), y: k.dogrulama.rel_l2.slice(),
    mode: 'lines', name: 'tohum ' + k.tohum, line: { color: RENK[i % RENK.length], width: 1.4 } }));
  if (dog.length) {
    if (!$('gDogrulama').classList.contains('js-plotly-plot')) $('gDogrulama').innerHTML = '';
    Plotly.react('gDogrulama', dog, DUZEN({ xaxis: eksen('epoch'), yaxis: eksen('bağıl L2 hata', { type: 'log', exponentformat: 'power' }) }), AYAR);
  } else {
    Plotly.purge('gDogrulama');
    $('gDogrulama').innerHTML = '<p class="aciklama" style="padding:1rem">Referans çözüm yok: bu denklem u_t = F(...) biçimine getirilemediği ya da sayısal çözücü zaman sınırını aştığı için hata ölçülemiyor. Analitik çözüm girerseniz hata gösterilir.</p>';
  }
}

function sonuclariGoster() {
  const K = sonuc.kosular;
  if (!K.length) return;
  const ref = sonuc.referans != null;
  const l2 = K.map((k) => k.rel_l2).filter((v) => v != null);
  const ort = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const ss = (a) => a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - ort(a)) ** 2, 0) / (a.length - 1)) : null;
  const kart = (deger, ad, vurgu) => `<div class="kart"><div class="deger ${vurgu ? 'vurgu' : ''}">${deger}</div><div class="ad">${ad}</div></div>`;
  $('kartlar').innerHTML =
    (ref ? kart(sayi(ort(l2)), `ortalama bağıl L2 hatası (${sonuc.referans_tur} referans)`, true)
      : kart(sayi(ort(K.map((k) => k.son_kayip))), 'ortalama son kayıp', true)) +
    kart(ref && l2.length > 1 ? `${Math.round(100 * ss(l2) / ort(l2))} %` : '—', 'koşular arası yayılım (DK)') +
    kart(`${Math.round(ort(K.map((k) => k.sure_s)))} sn`, 'ortalama eğitim süresi') +
    kart(K.length, 'koşu');
  $('kosuTablo').innerHTML = '<tr><th>Tohum</th><th>Epoch</th><th>Bağıl L2</th><th>Son kayıp</th><th>Ort. |rezidü|</th><th>Süre</th></tr>' +
    K.map((k) => `<tr><td>${k.tohum}</td><td>${k.epoch.toLocaleString('tr-TR')}</td><td>${sayi(k.rel_l2)}</td><td>${sayi(k.son_kayip)}</td><td>${sayi(k.rezidu_ort)}</td><td>${Math.round(k.sure_s)} sn</td></tr>`).join('');
  $('tohumSec').innerHTML = K.map((k, i) => `<option value="${i}">${k.tohum}</option>`).join('');
  for (const id of ['kartlar', 'kosuKart', 'cozumKart']) $(id).hidden = false;
  egrileriCiz(K);
  cozumCiz(0);
}

const devrik = (z) => z[0].map((_, j) => z.map((satir) => satir[j]));  // (t, x) -> (x, t): dikey eksen x

function cozumCiz(i) {
  const k = sonuc.kosular[i], x = sonuc.x, t = sonuc.t;
  const ref = sonuc.referans;
  const paneller = [{ z: k.u, ad: 'PINN çözümü', renk: 'Viridis' }];
  if (ref) paneller.unshift({ z: ref, ad: sonuc.referans_tur === 'analitik' ? 'Analitik çözüm' : 'Referans (sonlu farklar)', renk: 'Viridis' });
  if (k.hata) paneller.push({ z: k.hata, ad: 'Mutlak hata', renk: INFERNO });
  const n = paneller.length, bosluk = 0.06, gen = (1 - bosluk * (n - 1)) / n;
  const izler = [], duzen = DUZEN({ margin: { l: 40, r: 10, t: 28, b: 40 }, annotations: [] });
  const zmin = Math.min(...paneller.filter((p) => p.renk === 'Viridis').map((p) => Math.min(...p.z.flat())));
  const zmax = Math.max(...paneller.filter((p) => p.renk === 'Viridis').map((p) => Math.max(...p.z.flat())));
  paneller.forEach((p, j) => {
    const ek = j ? String(j + 1) : '';
    const x0 = j * (gen + bosluk);
    izler.push({ type: 'heatmap', x: t, y: x, z: devrik(p.z), colorscale: p.renk, xaxis: 'x' + ek, yaxis: 'y' + ek,
      ...(p.renk === 'Viridis' ? { zmin, zmax } : {}),
      colorbar: { x: x0 + gen - 0.03, len: 0.9, thickness: 8, tickfont: { size: 9 } }, hovertemplate: 't=%{x:.3f}<br>x=%{y:.3f}<br>%{z:.4g}<extra></extra>' });
    duzen['xaxis' + ek] = { domain: [x0, x0 + gen - 0.06], title: { text: 't', standoff: 4 }, anchor: 'y' + ek };
    duzen['yaxis' + ek] = { title: { text: j ? '' : 'x' }, anchor: 'x' + ek };
    duzen.annotations.push({ text: p.ad, x: x0 + (gen - 0.06) / 2, y: 1.08, xref: 'paper', yref: 'paper', showarrow: false, font: { size: 12 } });
  });
  Plotly.react('gHarita', izler, duzen, AYAR);

  // Zaman kesitleri: 5 an, PINN (kesikli kırmızı) ve referans (koyu)
  const anlar = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (t.length - 1)));
  const kesit = [], kd = DUZEN({ margin: { l: 40, r: 10, t: 28, b: 40 }, annotations: [], showlegend: true });
  const ggen = (1 - 0.04 * 4) / 5;
  anlar.forEach((ti, j) => {
    const ek = j ? String(j + 1) : '', x0 = j * (ggen + 0.04);
    if (ref) kesit.push({ x, y: ref[ti], mode: 'lines', name: 'referans', line: { color: '#111', width: 2 }, xaxis: 'x' + ek, yaxis: 'y' + ek, showlegend: j === 0 });
    kesit.push({ x, y: k.u[ti], mode: 'lines', name: 'PINN', line: { color: '#d62728', width: 1.6, dash: 'dash' }, xaxis: 'x' + ek, yaxis: 'y' + ek, showlegend: j === 0 });
    kd['xaxis' + ek] = { domain: [x0, x0 + ggen], title: { text: 'x', standoff: 2 }, anchor: 'y' + ek, nticks: 4 };
    kd['yaxis' + ek] = { anchor: 'x' + ek, ...(j ? { matches: 'y' } : {}), showticklabels: j === 0 };
    kd.annotations.push({ text: `t = ${t[ti].toFixed(2)}`, x: x0 + ggen / 2, y: 1.08, xref: 'paper', yref: 'paper', showarrow: false, font: { size: 11 } });
  });
  Plotly.react('gKesit', kesit, kd, AYAR);

  Plotly.react('gRezidu', [{ type: 'heatmap', x: t, y: x, z: devrik(k.rezidu), colorscale: INFERNO,
    hovertemplate: 't=%{x:.3f}<br>x=%{y:.3f}<br>|f|=%{z:.3g}<extra></extra>' }],
  DUZEN({ title: { text: 'PDE rezidüeli |f|', font: { size: 13 } }, margin: { l: 50, r: 10, t: 36, b: 44 }, xaxis: eksen('t'), yaxis: eksen('x') }), AYAR);

  const g = k.gecmis, ep = g.epoch.map((e) => Math.max(e, 1));
  const bil = [['kayip', 'toplam', '#1f77b4', 2], ['pde', 'fizik (PDE)', '#2ca02c', 1], ['ic', 'başlangıç (IC)', '#ff7f0e', 1], ['bc', 'sınır (BC)', '#9467bd', 1]]
    .map(([a, ad, renk, w]) => ({ x: ep, y: g[a], mode: 'lines', name: ad, line: { color: renk, width: w } }));
  Plotly.react('gBilesen', bil, DUZEN({ title: { text: 'Yakınsama davranışı', font: { size: 13 } }, margin: { l: 60, r: 10, t: 36, b: 44 },
    xaxis: eksen('epoch'), yaxis: eksen('değer (log ölçek)', { type: 'log', exponentformat: 'power' }) }), AYAR);
}

// ---------- başlangıç
$('ornek').innerHTML = ORNEKLER.map((o, i) => `<option value="${i}">${o.ad}</option>`).join('');
$('ornek').addEventListener('change', () => { secilenOrnek = ORNEKLER[$('ornek').value]; formuDoldur(secilenOrnek); });
$('denklem').addEventListener('input', denklemDegisti);
$('sinirTur').addEventListener('change', sinirGuncelle);
$('cozDugme').addEventListener('click', cozBaslat);
$('durDugme').addEventListener('click', () => { iptalIstegi = true; });
$('tohumSec').addEventListener('change', () => cozumCiz(Number($('tohumSec').value)));
secilenOrnek = ORNEKLER[0];
formuDoldur(secilenOrnek);
(async () => {
  if (!window.tf || !window.Plotly) { $('arkaUc').textContent = 'TensorFlow.js ya da Plotly yüklenemedi; internet bağlantısını kontrol edin.'; $('cozDugme').disabled = true; return; }
  try { await tf.setBackend('webgl'); } catch { /* WebGL yoksa CPU */ }
  await tf.ready();
  const b = tf.getBackend();
  $('arkaUc').textContent = b === 'webgl' ? 'Hesaplama motoru: TensorFlow.js, ekran kartı (WebGL) hızlandırmalı.'
    : `Hesaplama motoru: TensorFlow.js (${b}). Ekran kartı hızlandırması kullanılamıyor, eğitim daha yavaş olabilir.`;
})();
