// Referans çözüm: analitik çözüm verilmişse o, yoksa sonlu farklar + uyarlamalı Runge-Kutta (Dormand-Prince 5(4)).
// Denklem u_t = F(x, t, u, u_x, u_xx, ...) biçimine sayısal olarak getirilir: rezidü u_t'ye göre doğrusalsa
// R = a·u_t + R0 olduğundan F = −R0 / a. Doğrusal değilse (ya da u_tt içeriyorsa) referans hesaplanmaz.
'use strict';
(() => {
  function referansCoz(p, xIz, tIz, sureSiniri = 15000) {
    if (p.analitik) return { ref: tIz.map((t) => xIz.map((x) => p.analitik.deger(x, t))), tur: 'analitik' };
    const D = p.denklem;
    if (D.zamanMertebesi !== 1 || D.turevler.some((d) => d.includes('t') && d !== 't')) return { ref: null, tur: 'yok' };
    const xT = D.turevler.filter((d) => /^x+$/.test(d));
    const mertebe = Math.max(0, ...xT.map((d) => d.length));
    const per = p.sinir === 'periyodik', dir = p.sinir === 'dirichlet';
    if (!per && mertebe > 2) return { ref: null, tur: 'yok' };

    const N = mertebe <= 2 ? 512 : 256;  // 3. ve 4. mertebede açık yöntemin adımı dx³'le küçülür
    const n = per ? N : N + 1;
    const xs = Float64Array.from({ length: n }, (_, i) => p.xMin + (p.xMax - p.xMin) * i / (per ? n : n - 1));
    const dx = xs[1] - xs[0];
    const ic = Float64Array.from(xs, (x) => p.ic.deger(x, 0));
    const m = dir ? n - 2 : n, off = dir ? 1 : 0;
    const o = { x: 0, t: 0, u: 0, u_t: 0 };
    for (const d of xT) o['u_' + d] = 0;

    // u_t'ye göre doğrusallık denetimi: R(u_t=0), R(1), R(2) üç rastgele durumda
    for (let k = 0; k < 3; k++) {
      o.x = 0.3 + 0.2 * k; o.t = 0.1 * k; o.u = 0.5 - 0.4 * k;
      for (const d of xT) o['u_' + d] = 0.7 * k - 0.3;
      o.u_t = 0; const r0 = D.sayisal(o); o.u_t = 1; const r1 = D.sayisal(o); o.u_t = 2; const r2 = D.sayisal(o);
      if (!isFinite(r0 + r1 + r2) || Math.abs(r1 - r0) < 1e-12 || Math.abs((r2 - r0) - 2 * (r1 - r0)) > 1e-8 * (1 + Math.abs(r1 - r0)))
        return { ref: null, tur: 'yok' };
    }

    const w = new Float64Array(m + 4);
    function genislet(v, t) {
      if (per) { w.set(v, 2); w[0] = v[m - 2]; w[1] = v[m - 1]; w[m + 2] = v[0]; w[m + 3] = v[1]; return; }
      if (dir) {
        w.set(v, 2); w[1] = p.sol.deger(0, t); w[m + 2] = p.sag.deger(0, t);
        w[0] = 2 * w[1] - w[2]; w[m + 3] = 2 * w[m + 2] - w[m + 1]; return;
      }
      const gl = p.sol.deger(0, t), gr = p.sag.deger(0, t);  // Neumann: hayalet noktalar
      w.set(v, 2); w[1] = v[1] - 2 * dx * gl; w[0] = v[2] - 4 * dx * gl;
      w[m + 2] = v[m - 2] + 2 * dx * gr; w[m + 3] = v[m - 3] + 4 * dx * gr;
    }
    const ihtiyac = new Set(xT);
    function F(t, v, out) {
      genislet(v, t);
      o.t = t;
      for (let i = 0; i < m; i++) {
        const c = i + 2;
        o.x = xs[i + off]; o.u = w[c];
        if (ihtiyac.has('x')) o.u_x = (w[c + 1] - w[c - 1]) / (2 * dx);
        if (ihtiyac.has('xx')) o.u_xx = (w[c + 1] - 2 * w[c] + w[c - 1]) / (dx * dx);
        if (ihtiyac.has('xxx')) o.u_xxx = (w[c + 2] - 2 * w[c + 1] + 2 * w[c - 1] - w[c - 2]) / (2 * dx ** 3);
        if (ihtiyac.has('xxxx')) o.u_xxxx = (w[c + 2] - 4 * w[c + 1] + 6 * w[c] - 4 * w[c - 1] + w[c - 2]) / dx ** 4;
        o.u_t = 0; const r0 = D.sayisal(o); o.u_t = 1; const a = D.sayisal(o) - r0;
        out[i] = -r0 / a;
      }
    }

    // Dormand-Prince 5(4)
    const A = [[], [1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9], [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
      [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656], [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84]];
    const C = [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1];
    const B5 = [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84, 0];
    const B4 = [5179 / 57600, 0, 7571 / 16695, 393 / 640, -92097 / 339200, 187 / 2100, 1 / 40];
    const K = Array.from({ length: 7 }, () => new Float64Array(m));
    const y = Float64Array.from(ic.subarray(off, off + m)), tmp = new Float64Array(m), y5 = new Float64Array(m);
    const cikti = [Float64Array.from(y)];
    let t = 0, h = 1e-4, j = 1, adim = 0;
    const bas = performance.now(), rtol = 1e-6, atol = 1e-8;
    while (j < tIz.length) {
      if (performance.now() - bas > sureSiniri || adim > 400000) return { ref: null, tur: 'yok' };
      h = Math.min(h, tIz[j] - t);
      for (let s = 0; s < 7; s++) {
        for (let i = 0; i < m; i++) { let z = y[i]; for (let q = 0; q < s; q++) z += h * A[s][q] * K[q][i]; tmp[i] = z; }
        F(t + C[s] * h, tmp, K[s]);
      }
      let hata = 0;
      for (let i = 0; i < m; i++) {
        let a5 = y[i], e = 0;
        for (let s = 0; s < 7; s++) { a5 += h * B5[s] * K[s][i]; e += h * (B5[s] - B4[s]) * K[s][i]; }
        y5[i] = a5;
        const sc = atol + rtol * Math.max(Math.abs(y[i]), Math.abs(a5));
        hata = Math.max(hata, Math.abs(e) / sc);
      }
      if (!isFinite(hata)) return { ref: null, tur: 'yok' };
      adim++;
      if (hata <= 1) {
        t += h; y.set(y5);
        if (Math.abs(t - tIz[j]) < 1e-12) { cikti.push(Float64Array.from(y)); j++; }
      }
      h *= Math.min(5, Math.max(0.2, 0.9 * (hata > 0 ? hata ** -0.2 : 5)));
    }

    // Sınır değerlerini ekle ve gösterim ızgarasına (x) doğrusal enterpolasyon yap
    const tamX = per ? [...xs, p.xMax] : [...xs];
    const ref = cikti.map((v, jj) => {
      let tam;
      if (per) tam = [...v, v[0]];
      else if (dir) tam = [p.sol.deger(0, tIz[jj]), ...v, p.sag.deger(0, tIz[jj])];
      else tam = [...v];
      return xIz.map((x) => {
        let k = Math.min(tamX.length - 2, Math.max(0, Math.floor((x - p.xMin) / dx)));
        const f = (x - tamX[k]) / (tamX[k + 1] - tamX[k]);
        return tam[k] * (1 - f) + tam[k + 1] * f;
      });
    });
    return { ref, tur: 'sonlu farklar' };
  }
  window.PINN_REFERANS = { referansCoz };
})();
