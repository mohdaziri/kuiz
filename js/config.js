/* =====================================================================
 * KuizLive MITI — TETAPAN
 * Nilai di bawah daripada Firebase Console (projek: kuiz-a85d2).
 * Jangan tambah baris "import" — fail ini bukan module.
 * ===================================================================== */
window.KUIZLIVE_CONFIG = {
  firebase: {
    apiKey: "AIzaSyCW-icTSS3alxhdi8fqcq9ruVJ2s2-Sg_Q",
    authDomain: "kuiz-a85d2.firebaseapp.com",
    databaseURL: "https://kuiz-a85d2-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "kuiz-a85d2",
    storageBucket: "kuiz-a85d2.firebasestorage.app",
    messagingSenderId: "990994554584",
    appId: "1:990994554584:web:6007608db4045976d9c1ad"
  },

  // Hanya akaun Google Workspace domain ini boleh membuka myKuiz (pentadbir).
  // PENTING: jika ditukar, tukar juga domain dalam database.rules.json.
  allowedDomain: "@miti.gov.my",

  // Tempoh lesen lalai (hari) bagi pentadbir baharu (maksimum 400)
  defaultLicenseDays: 365,

  // Had sesi Kuiz Live aktif serentak di seluruh agensi
  maxConcurrentSessions: 15
};
