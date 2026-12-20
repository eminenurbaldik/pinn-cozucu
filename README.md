# PINN Çözücü

Kısmi diferansiyel denkleminizi yazın; fizik bilgilendirmeli sinir ağı (PINN) doğrudan tarayıcıda (TensorFlow.js) eğitilsin, sonuçları grafiklerle görün.

- Sunucu gerekmez: statik dosyalardır, GitHub Pages ile yayınlanır.
- `denklem.js`: denklemi güvenli biçimde ayrıştırır ve rezidüyü üretir.
- `pinn.js`: genel PINN (türevler ağ içinde ileri yönde zincir kuralıyla taşınır).
- `referans.js`: sonlu farklar + uyarlamalı Runge-Kutta ile referans çözüm.
- `uygulama.js`, `index.html`, `stil.css`, `ornekler.js`: arayüz ve hazır örnekler.
