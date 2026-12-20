// Tarayıcıda genel PINN: TensorFlow.js ile ağ, kayıp ve eğitim.
// Türevler (u_x, u_xx, u_xxx, u_xxxx, u_t, u_tt, u_xt) ağın içinden zincir kuralıyla ileri yönde taşınır
// (Taylor/jet yayılımı). Böylece yalnızca ağırlıklara göre birinci mertebe gradyan gerekir; bu hem hızlı hem kararlıdır.
'use strict';
(() => {
  const { degerlendir, DenklemHatasi } = window.PINN_DENKLEM;

  // ---------- tohumlu rastgele sayılar
  function mulberry32(a) {
    return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  const normal = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

  // ---------- gereken türevlerin kapanışı (u_xxx için u_xx ve u_x de gerekir)
  function kapanis(liste) {
    const k = new Set(liste);
    for (const d of liste) {
      if (/^x+$/.test(d)) for (let i = 1; i < d.length; i++) k.add('x'.repeat(i));
      if (d === 'tt') k.add('t');
      if (d === 'tx') { k.add('t'); k.add('x'); }
    }
    return [...k];
  }

  // null = sıfır kabul eden küçük yardımcılar
  const top = (...a) => { const v = a.filter((z) => z); return v.length ? v.reduce((p, q) => tf.add(p, q)) : null; };
  const car = (...a) => (a.some((z) => !z) ? null : a.reduce((p, q) => tf.mul(p, q)));
  const kat = (c, a) => (a ? tf.mul(a, c) : null);

  class Ag {
    constructor(p, tohum) {
      const r = mulberry32(tohum * 9973 + 17);
      const boy = [2, ...Array(p.katman).fill(p.noron), 1];
      this.W = []; this.b = [];
      for (let i = 0; i < boy.length - 1; i++) {
        const s = Math.sqrt(2 / (boy[i] + boy[i + 1]));
        const w = Float32Array.from({ length: boy[i] * boy[i + 1] }, () => normal(r) * s);
        this.W.push(tf.variable(tf.tensor2d(w, [boy[i], boy[i + 1]])));
        this.b.push(tf.variable(tf.zeros([1, boy[i + 1]])));
      }
      this.cx = 2 / (p.xMax - p.xMin); this.ct = 2 / p.tMax;
      this.xMin = p.xMin;
    }
    degiskenler() { return [...this.W, ...this.b]; }
    birak() { this.degiskenler().forEach((v) => v.dispose()); }

    // x, t: [n,1] tensörler. gereken: ['x','xx','t',...]. Dönen: { u, d: {x: [n,1], ...} }
    ileri(x, t, gereken) {
      const g = new Set(kapanis(gereken));
      const xn = tf.sub(tf.mul(tf.sub(x, this.xMin), this.cx), 1);
      const tn = tf.sub(tf.mul(t, this.ct), 1);
      let a = tf.concat([xn, tn], 1);
      // Girişin türevleri: d/dx (xn, tn) = (cx, 0), d/dt = (0, ct); yüksek mertebeler sıfır
      let d = {};
      if (g.has('x')) d.x = tf.tensor2d([[this.cx, 0]]);
      if (g.has('t')) d.t = tf.tensor2d([[0, this.ct]]);
      const L = this.W.length;
      for (let i = 0; i < L; i++) {
        const W = this.W[i];
        const z = tf.add(tf.matMul(a, W), this.b[i]);
        const zd = {};
        for (const k of g) zd[k] = d[k] ? tf.matMul(d[k], W) : null;
        if (i === L - 1) { a = z; d = zd; break; }
        // tanh ve türevleri
        const s0 = tf.tanh(z);
        const s1 = tf.sub(1, tf.square(s0));
        const enCok = Math.max(1, ...[...g].map((k) => k.length));
        const s2 = enCok >= 2 ? tf.mul(-2, tf.mul(s0, s1)) : null;
        const s3 = enCok >= 3 ? tf.sub(tf.mul(-2, tf.square(s1)), tf.mul(2, tf.mul(s0, s2))) : null;
        const s4 = enCok >= 4 ? tf.sub(tf.mul(-6, tf.mul(s1, s2)), tf.mul(2, tf.mul(s0, s3))) : null;
        const { x: zx, xx: zxx, xxx: zxxx, xxxx: zxxxx, t: zt, tt: ztt, tx: ztx } = zd;
        const h = {};
        if (g.has('x')) h.x = car(s1, zx);
        if (g.has('xx')) h.xx = top(car(s2, zx, zx), car(s1, zxx));
        if (g.has('xxx')) h.xxx = top(car(s3, zx, zx, zx), kat(3, car(s2, zx, zxx)), car(s1, zxxx));
        if (g.has('xxxx')) h.xxxx = top(car(s4, zx, zx, zx, zx), kat(6, car(s3, zx, zx, zxx)),
          car(s2, top(kat(3, car(zxx, zxx)), kat(4, car(zx, zxxx)))), car(s1, zxxxx));
        if (g.has('t')) h.t = car(s1, zt);
        if (g.has('tt')) h.tt = top(car(s2, zt, zt), car(s1, ztt));
        if (g.has('tx')) h.tx = top(car(s2, zt, zx), car(s1, ztx));
        a = s0; d = h;
      }
      const n = x.shape[0], sifir = () => tf.zeros([n, 1]);
      const cikti = {};
      for (const k of gereken) cikti[k] = d[k] ? (d[k].shape[0] === n ? d[k] : tf.mul(d[k], tf.ones([n, 1]))) : sifir();
      return { u: a, d: cikti };
    }
  }

  const TF_OPS = {
    sabit: (v) => tf.scalar(v), eksi: (a) => tf.neg(a),
    '+': (a, b) => tf.add(a, b), '-': (a, b) => tf.sub(a, b), '*': (a, b) => tf.mul(a, b), '/': (a, b) => tf.div(a, b),
    '^': (a, b) => tf.pow(a, b),
    tamUs: (a, n) => { if (n === 0) return tf.onesLike(a); let r = a; for (let i = 1; i < Math.abs(n); i++) r = tf.mul(r, a); return n < 0 ? tf.div(1, r) : r; },
    fonk: (ad, a) => ({ sin: tf.sin, cos: tf.cos, tan: tf.tan, exp: tf.exp, log: tf.log, sqrt: tf.sqrt, tanh: tf.tanh,
      sinh: tf.sinh, cosh: tf.cosh, abs: tf.abs, atan: tf.atan }[ad])(a),
  };

  function rezidu(D, ag, x, t) {
    const { u, d } = ag.ileri(x, t, D.turevler);
    const ortam = { x, t, u };
    for (const k of D.turevler) ortam['u_' + k] = d[k];
    let r = degerlendir(D.agac, ortam, TF_OPS);
    if (r.rank === 0) r = tf.mul(r, tf.onesLike(u));
    return { r, u };
  }

  const kolon = (dizi) => tf.tensor2d(Float32Array.from(dizi), [dizi.length, 1]);
  const ort2 = (a) => tf.mean(tf.square(a));

  // ---------- eğitim
  async function egit(p, tohum, ref, xIz, tIz, olay, iptal) {
    const D = p.denklem, r = mulberry32(tohum);
    const ag = new Ag(p, tohum);
    const rnd = (n, a, b) => Array.from({ length: n }, () => a + (b - a) * r());
    const xf = kolon(rnd(p.nf, p.xMin, p.xMax)), tf_ = kolon(rnd(p.nf, 0, p.tMax));
    const x0d = rnd(p.n0, p.xMin, p.xMax);
    const x0 = kolon(x0d), t0 = tf.zeros([p.n0, 1]);
    const u0 = kolon(x0d.map((v) => p.ic.deger(v, 0)));
    const ut0 = p.icT ? kolon(x0d.map((v) => p.icT.deger(v, 0))) : null;
    const tbd = rnd(p.nb, 0, p.tMax);
    const tb = kolon(tbd), xl = tf.fill([p.nb, 1], p.xMin), xr = tf.fill([p.nb, 1], p.xMax);
    const gl = p.sinir !== 'periyodik' ? kolon(tbd.map((v) => p.sol.deger(0, v))) : null;
    const gr = p.sinir !== 'periyodik' ? kolon(tbd.map((v) => p.sag.deger(0, v))) : null;
    const perAdlar = Array.from({ length: Math.max(D.uzayMertebesi, 1) - 1 }, (_, i) => 'x'.repeat(i + 1));

    // Doğrulama ızgarası (seyreltilmiş)
    const sx = Math.max(1, Math.floor(xIz.length / 48)), st = Math.max(1, Math.floor(tIz.length / 30));
    const vx = [], vt = [], vref = [];
    for (let j = 0; j < tIz.length; j += st) for (let i = 0; i < xIz.length; i += sx) {
      vx.push(xIz[i]); vt.push(tIz[j]); if (ref) vref.push(ref[j][i]);
    }
    const vxT = kolon(vx), vtT = kolon(vt);

    // Tüm noktalar (iç, başlangıç, sol ve sağ sınır) tek ileri geçişte hesaplanır: tarayıcıda çekirdek sayısı azalır.
    const bcAdlar = p.sinir === 'neumann' ? ['x'] : p.sinir === 'periyodik' ? perAdlar : [];
    const hepsi = [...new Set([...D.turevler, ...(ut0 ? ['t'] : []), ...bcAdlar])];
    const X = tf.concat([xf, x0, xl, xr]), T = tf.concat([tf_, t0, tb, tb]);
    const n1 = p.nf, n2 = n1 + p.n0, n3 = n2 + p.nb;
    const dilim = (z, a, b) => tf.slice(z, [a, 0], [b - a, 1]);

    function kayiplar() {
      const { u, d } = ag.ileri(X, T, hepsi);
      const ortam = { x: xf, t: tf_, u: dilim(u, 0, n1) };
      for (const k of D.turevler) ortam['u_' + k] = dilim(d[k], 0, n1);
      let rf = degerlendir(D.agac, ortam, TF_OPS);
      const lp = ort2(rf.rank === 0 ? tf.mul(rf, tf.onesLike(ortam.u)) : rf);
      let li = ort2(tf.sub(dilim(u, n1, n2), u0));
      if (ut0) li = tf.add(li, ort2(tf.sub(dilim(d.t, n1, n2), ut0)));
      let lb;
      const sol = (z) => dilim(z, n2, n3), sag = (z) => dilim(z, n3, n3 + p.nb);
      if (p.sinir === 'dirichlet') lb = tf.add(ort2(tf.sub(sol(u), gl)), ort2(tf.sub(sag(u), gr)));
      else if (p.sinir === 'neumann') lb = tf.add(ort2(tf.sub(sol(d.x), gl)), ort2(tf.sub(sag(d.x), gr)));
      else {
        lb = ort2(tf.sub(sol(u), sag(u)));
        for (const k of perAdlar) lb = tf.add(lb, ort2(tf.sub(sol(d[k]), sag(d[k]))));
      }
      const top_ = tf.add(lp, tf.add(tf.mul(li, p.wIc), tf.mul(lb, p.wBc)));
      return { top: top_, lp, li, lb };
    }

    const gecmis = { epoch: [], kayip: [], pde: [], ic: [], bc: [] }, dogrulama = { epoch: [], rel_l2: [] };
    const kayitAr = Math.max(1, Math.floor(p.epoch / 300)), dogAr = Math.max(25, Math.floor(p.epoch / 50));
    const opt = tf.train.adam(p.lr);
    const vars = ag.degiskenler();
    const bas = performance.now();
    let adim = 0, son = Date.now();

    function kaydet(adim) {
      const v = tf.tidy(() => { const k = kayiplar(); return tf.stack([k.top, k.lp, k.li, k.lb]); });
      const [L, a, b, c] = v.dataSync(); v.dispose();
      gecmis.epoch.push(adim); gecmis.kayip.push(L); gecmis.pde.push(a); gecmis.ic.push(b); gecmis.bc.push(c);
      return L;
    }
    function dogrula(adim) {
      if (!ref) return;
      const ut = tf.tidy(() => ag.ileri(vxT, vtT, []).u);
      const up = ut.dataSync(); ut.dispose();
      dogrulama.epoch.push(adim); dogrulama.rel_l2.push(bagilL2(up, vref));
    }

    for (adim = 1; adim <= p.epoch; adim++) {
      if (iptal()) break;
      const kayip = opt.minimize(() => kayiplar().top, true, vars);
      kayip.dispose();
      if (adim % kayitAr === 0 || adim === 1) {
        const L = kaydet(adim);
        if (!isFinite(L)) break;
      }
      if (adim % dogAr === 0 || adim === 1) dogrula(adim);
      if (Date.now() - son > 120) {  // arayüzün donmaması için ara ver
        olay({ adim, toplam: p.epoch, gecmis, dogrulama });
        await tf.nextFrame();
        son = Date.now();
      }
    }
    adim = Math.min(adim, p.epoch);
    const sure = (performance.now() - bas) / 1000;
    kaydet(adim); dogrula(adim);
    olay({ adim, toplam: p.epoch, gecmis, dogrulama });

    // Tam ızgarada çözüm ve rezidü (ileri yönde türevle, gradyan gerekmez)
    const gx = [], gt = [];
    for (const tv of tIz) for (const xv of xIz) { gx.push(xv); gt.push(tv); }
    const [uT, rT] = tf.tidy(() => {
      const { r: rr, u } = rezidu(D, ag, kolon(gx), kolon(gt));
      return [u, tf.abs(rr)];
    });
    const uDuz = uT.dataSync(), rDuz = rT.dataSync();
    uT.dispose(); rT.dispose();
    const satir = (duz) => tIz.map((_, j) => Array.from(duz.slice(j * xIz.length, (j + 1) * xIz.length)));
    const u = satir(uDuz), rz = satir(rDuz);
    const sonuc = { tohum, epoch: adim, sure_s: sure, gecmis, dogrulama, son_kayip: gecmis.kayip.at(-1), u, rezidu: rz,
      rezidu_ort: rDuz.reduce((s, v) => s + v, 0) / rDuz.length };
    if (ref) {
      sonuc.rel_l2 = bagilL2(uDuz, ref.flat());
      sonuc.hata = u.map((sat, j) => sat.map((v, i) => Math.abs(v - ref[j][i])));
    }
    [xf, tf_, x0, t0, u0, ut0, tb, xl, xr, gl, gr, vxT, vtT, X, T].forEach((z) => z && z.dispose());
    opt.dispose(); ag.birak();
    return sonuc;
  }

  function bagilL2(a, b) {
    let s = 0, n = 0;
    for (let i = 0; i < b.length; i++) { s += (a[i] - b[i]) ** 2; n += b[i] ** 2; }
    return Math.sqrt(s / Math.max(n, 1e-24));
  }

  window.PINN_MOTOR = { egit, Ag, kapanis };
})();
