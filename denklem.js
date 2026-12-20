// Denklem ayrıştırıcı: kullanıcının yazdığı metni güvenli bir sözdizim ağacına (AST) çevirir.
// eval ya da new Function kullanılmaz; yalnızca izinli adlar ve işlemler kabul edilir.
// Aynı ağaç iki şekilde değerlendirilir: TensorFlow.js tensörleriyle (PINN kaybı) ve sayılarla (referans çözücü).
'use strict';
(() => {
  const FONK = { sin: 1, cos: 1, tan: 1, exp: 1, log: 1, ln: 1, sqrt: 1, tanh: 1, sinh: 1, cosh: 1, abs: 1, atan: 1, arctan: 1 };
  const SABIT = { pi: Math.PI, e: Math.E };
  const TUREV = /^u_([xt]{1,4})$/;

  class DenklemHatasi extends Error {}
  const kanonik = (s) => 't'.repeat((s.match(/t/g) || []).length) + 'x'.repeat((s.match(/x/g) || []).length);

  function belirtecler(metin) {
    const s = metin.replace(/(\d),(\d)/g, '$1.$2').replace(/\*\*/g, '^');
    if (s.length > 300) throw new DenklemHatasi('İfade çok uzun (en fazla 300 karakter).');
    const kotu = s.match(/[^0-9A-Za-z_+\-*/^().= \t]/g);
    if (kotu) throw new DenklemHatasi('İzin verilmeyen karakter: ' + [...new Set(kotu)].join(' '));
    const out = [], re = /\s*(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/^()=])/y;
    let m, i = 0;
    while (i < s.length) {
      if (/^\s*$/.test(s.slice(i))) break;
      re.lastIndex = i;
      if (!(m = re.exec(s))) throw new DenklemHatasi('Okunamayan kısım: ' + s.slice(i).trim().slice(0, 12));
      out.push(m[1]); i = re.lastIndex;
    }
    return out;
  }

  // Özyinelemeli iniş: ifade := terim (± terim)* ; terim := üs ((*|/)? üs)* ; üs := tekli (^ üs)?
  function ayristir(metin, izinliDegisken) {
    const b = belirtecler(metin);
    let i = 0;
    const bak = () => b[i], al = () => b[i++];
    const bekle = (c) => { if (al() !== c) throw new DenklemHatasi(`'${c}' bekleniyordu.`); };
    function ifade() {
      let a = terim();
      while (bak() === '+' || bak() === '-') { const op = al(); a = { k: 'ikili', op, a, b: terim() }; }
      return a;
    }
    function terim() {
      let a = us();
      for (;;) {
        const c = bak();
        if (c === '*' || c === '/') { al(); a = { k: 'ikili', op: c, a, b: us() }; }
        else if (c !== undefined && (/^[\d.A-Za-z_(]/.test(c))) a = { k: 'ikili', op: '*', a, b: us() };  // örtük çarpım: 5u, 2 u_x
        else return a;
      }
    }
    function us() {
      const a = tekli();
      if (bak() === '^') { al(); return { k: 'ikili', op: '^', a, b: usTekli() }; }
      return a;
    }
    function usTekli() { if (bak() === '-') { al(); return { k: 'eksi', a: usTekli() }; } return us(); }
    function tekli() {
      if (bak() === '-') { al(); return { k: 'eksi', a: tekli() }; }
      if (bak() === '+') { al(); return tekli(); }
      return birincil();
    }
    function birincil() {
      const c = al();
      if (c === undefined) throw new DenklemHatasi('İfade eksik bitti.');
      if (c === '(') { const a = ifade(); bekle(')'); return a; }
      if (/^[\d.]/.test(c)) return { k: 'sayi', v: parseFloat(c) };
      if (/^[A-Za-z_]/.test(c)) {
        if (FONK[c]) { bekle('('); const a = ifade(); bekle(')'); return { k: 'fonk', ad: c === 'ln' ? 'log' : c === 'arctan' ? 'atan' : c, a }; }
        if (c in SABIT) return { k: 'sayi', v: SABIT[c], ad: c };
        const m = TUREV.exec(c);
        const ad = m ? 'u_' + kanonik(m[1]) : c;
        if (!izinliDegisken(ad)) throw new DenklemHatasi(`Tanınmayan ad: '${c}'. Kullanılabilir: x, t, u, u_t, u_tt, u_x, u_xx, u_xxx, ${Object.keys(FONK).join(', ')}, pi, e`);
        return { k: 'deg', ad };
      }
      throw new DenklemHatasi(`Beklenmeyen '${c}'.`);
    }
    const a = ifade();
    if (i < b.length) throw new DenklemHatasi(`Fazladan '${b[i]}'.`);
    return a;
  }

  function degiskenler(a, kume = new Set()) {
    if (a.k === 'deg') kume.add(a.ad);
    for (const c of [a.a, a.b]) if (c) degiskenler(c, kume);
    return kume;
  }

  // Okunur metin (üretilen kod panelinde gösterilir)
  const ONCELIK = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
  function yaz(a, ust = 0, sag = false) {
    let s, p;
    switch (a.k) {
      case 'sayi': return a.ad ? (a.ad === 'pi' ? 'Math.PI' : 'Math.E') : String(a.v);
      case 'deg': return a.ad;
      case 'fonk': return `Math.${a.ad}(${yaz(a.a)})`;
      case 'eksi': s = '-' + yaz(a.a, 2.5); p = 2.5; break;
      default:
        p = ONCELIK[a.op];
        if (a.op === '^') s = `${yaz(a.a, 4)} ** ${yaz(a.b, 3)}`;
        else s = `${yaz(a.a, p)} ${a.op} ${yaz(a.b, p, true)}`;
    }
    return p < ust || (sag && p === ust) ? `(${s})` : s;
  }

  // Genel değerlendirici: ops nesnesi işlemlerin nasıl yapılacağını belirler (sayı ya da tensör)
  function degerlendir(a, ortam, ops) {
    switch (a.k) {
      case 'sayi': return ops.sabit(a.v);
      case 'deg': if (!(a.ad in ortam)) throw new DenklemHatasi(`${a.ad} bu bağlamda kullanılamaz.`); return ortam[a.ad];
      case 'eksi': return ops.eksi(degerlendir(a.a, ortam, ops));
      case 'fonk': return ops.fonk(a.ad, degerlendir(a.a, ortam, ops));
      default: {
        const x = degerlendir(a.a, ortam, ops);
        if (a.op === '^' && a.b.k === 'sayi' && Number.isInteger(a.b.v) && Math.abs(a.b.v) <= 8) return ops.tamUs(x, a.b.v);
        return ops[a.op](x, degerlendir(a.b, ortam, ops));
      }
    }
  }

  // Sayılarla hızlı değerlendirme için ağacı bir kez kapanışlara (closure) derle
  const MF = { sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, sqrt: Math.sqrt, tanh: Math.tanh,
    sinh: Math.sinh, cosh: Math.cosh, abs: Math.abs, atan: Math.atan };
  function derle(a) {
    switch (a.k) {
      case 'sayi': { const v = a.v; return () => v; }
      case 'deg': { const ad = a.ad; return (o) => o[ad]; }
      case 'eksi': { const f = derle(a.a); return (o) => -f(o); }
      case 'fonk': { const f = derle(a.a), g = MF[a.ad]; return (o) => g(f(o)); }
      default: {
        const f = derle(a.a), g = derle(a.b);
        switch (a.op) {
          case '+': return (o) => f(o) + g(o);
          case '-': return (o) => f(o) - g(o);
          case '*': return (o) => f(o) * g(o);
          case '/': return (o) => f(o) / g(o);
          default: return (o) => f(o) ** g(o);
        }
      }
    }
  }

  class Denklem {
    constructor(metin) {
      metin = (metin || '').trim();
      if (!metin) throw new DenklemHatasi('Denklem boş.');
      const parca = metin.split('=');
      if (parca.length > 2) throw new DenklemHatasi("Denklemde en fazla bir '=' olabilir.");
      const izin = (ad) => ad === 'x' || ad === 't' || ad === 'u' || ad.startsWith('u_');
      const sol = ayristir(parca[0], izin);
      this.agac = parca.length === 2 && parca[1].trim() ? { k: 'ikili', op: '-', a: sol, b: ayristir(parca[1], izin) } : sol;
      if (parca.length === 2 && !parca[0].trim()) throw new DenklemHatasi("'=' işaretinin solu boş.");
      const d = [...degiskenler(this.agac)].filter((v) => v.startsWith('u_')).map((v) => v.slice(2));
      if (!d.length) throw new DenklemHatasi('Denklemde en az bir türev olmalı (ör. u_t, u_x, u_xx).');
      this.turevler = d.sort((p, q) => p.length - q.length || p.localeCompare(q));
      this.zamanMertebesi = Math.max(0, ...this.turevler.filter((s) => !s.includes('x')).map((s) => s.length));
      this.uzayMertebesi = Math.max(0, ...this.turevler.map((s) => (s.match(/x/g) || []).length));
      if (this.turevler.some((s) => s.includes('t') && s.includes('x') && s !== 'tx'))
        throw new DenklemHatasi('Karışık türevlerden yalnızca u_xt (u_tx) desteklenir.');
      if (this.turevler.some((s) => /^t{3,}$/.test(s))) throw new DenklemHatasi('Zamanda en fazla ikinci mertebe (u_tt) desteklenir.');
      if (this.zamanMertebesi === 0) throw new DenklemHatasi('Bu sürüm zamana bağlı denklemleri çözer: denklemde u_t ya da u_tt olmalı.');
      this.sayisal = derle(this.agac);
    }
    kod() {
      const imza = ['x', 't', 'u', ...this.turevler.map((d) => 'u_' + d)].join(', ');
      return `const rezidu = (${imza}) =>\n  ${yaz(this.agac)};`;
    }
  }

  class Fonksiyon {  // u içermeyen ifadeler: başlangıç/sınır koşulu, analitik çözüm
    constructor(metin, izinli) {
      metin = (metin || '').trim();
      if (!metin) throw new DenklemHatasi('Koşul ifadesi boş.');
      this.agac = ayristir(metin, (ad) => izinli.includes(ad));
      this.f = derle(this.agac);
    }
    deger(x, t) { return this.f({ x, t }); }
  }

  window.PINN_DENKLEM = { Denklem, Fonksiyon, DenklemHatasi, degerlendir, yaz };
})();
