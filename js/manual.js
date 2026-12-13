// Panduan ringkas (butang 📖 Panduan)
function openEmbeddedManual() {
  var isAdmin = document.body.getAttribute('data-role') === 'admin';
  var steps = isAdmin ? [
    ['Cipta sesi', 'Klik "+ Cipta Sesi Baharu" dan pilih jenis: Kuiz Live, Penilaian Pengetahuan (Pra/Pasca) atau Penilaian Kursus (skala 1–5).'],
    ['Tambah soalan', 'Tab "Urus Soalan": tambah manual atau import CSV (muat turun templat dahulu).'],
    ['Tetapan', 'Tab "Tetapan Sesi": mod Manual/Automatik/Individu, masa paparan Top 5, had masa ujian, set soalan Pasca, label skala.'],
    ['Jalankan', 'Kongsi PIN / Kod QR. Buka "Paparan Projektor" untuk skrin besar. Mod Kumpulan: biarkan halaman myKuiz terbuka sepanjang sesi (ia mengira markah).'],
    ['Keputusan', 'Klik "⬇ Muat Turun CSV" untuk membuka keputusan dalam Excel / Google Sheets.']
  ] : [
    ['Masukkan PIN', 'Taip 6 aksara PIN atau imbas Kod QR pada skrin.'],
    ['Isi nama', 'Kuiz Live: nama panggilan & avatar. Ujian: nama penuh & e-mel. Borang kursus: maklumat diri adalah pilihan.'],
    ['Jawab', 'Tekan jawapan sebelum masa tamat. Keputusan betul/salah dipaparkan bila masa tamat.'],
    ['Ujian Pra/Pasca', 'Anda boleh bertukar soalan & menukar jawapan sebelum menekan Hantar. Jawapan disimpan automatik.']
  ];
  var html = '<ol style="text-align:left;padding-left:18px;line-height:1.55;font-size:0.9rem;">' + steps.map(function (s) {
    return '<li style="margin-bottom:8px;"><strong>' + s[0] + '</strong><br><span style="color:var(--muted);">' + s[1] + '</span></li>';
  }).join('') + '</ol>';
  showModal({ icon: '📖', title: isAdmin ? 'Panduan myKuiz' : 'Panduan Peserta', message: '', extraHTML: html, confirmText: 'Faham' });
}
