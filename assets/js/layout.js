// =========================================================================
// SHARED LAYOUT: satu sumber untuk sidebar (desktop/tablet) & bottombar (mobile)
// Dirender sinkron sebelum app.js, tanpa fetch, sehingga tidak ada jeda.
// =========================================================================
// Ganti ikon sidebar cukup di baris ini (SVG, PNG, JPG, atau GIF).
// Huruf besar/kecil nama file harus sama persis.
const MONA_ICON = 'assets/images/MoNa-Icon.gif';
const MONA_ICON_DEFAULT = 'assets/images/MoNa-Icon.gif';

const MONA_PAGES = [
    { route: 'dashboard', tab: 'tab-daily', label: 'Dashboard', short: 'Home',
      icon: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>' },
    { route: 'catat', tab: 'tab-entry', label: 'Catat Transaksi', short: 'Catat',
      icon: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>' },
    { route: 'rekap', tab: 'tab-recap', label: 'Rekap Keuangan', short: 'Rekap',
      icon: '<path d="M21 12a9 9 0 1 1-9-9v9z"/><path d="M15.5 3.7A9 9 0 0 1 20.3 8.500H15.5z"/>' },
    { route: 'impian', tab: 'tab-goals', label: 'Tabungan Impian', short: 'Impian',
      icon: '<rect x="3" y="4" width="18" height="15" rx="2"/><circle cx="12" cy="11.5" r="3.5"/><path d="M12 8v1.5M12 13.5V15M8.500 11.500H10M14 11.500h1.500M6 19v2M18 19v2"/>' },
    { route: 'proyeksi', tab: 'tab-timeline', label: 'Proyeksi', short: 'Proyeksi',
      icon: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-7"/><path d="M15 7h5v5"/>' }
];

(function renderLayout() {
    const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const items = (isMobile) => MONA_PAGES.map((p) =>
        `<a class="mona-nav-item" href="#/${p.route}" data-tab="${p.tab}" aria-label="${p.label}">` +
        `<span class="mona-nav-icon">${icon(p.icon)}</span>` +
        `<span class="mona-nav-label">${isMobile ? p.short : p.label}</span></a>`
    ).join('');

    // Markup statis milik aplikasi (tidak memuat data pengguna).
    document.getElementById('appSidebar').innerHTML =
        '<div class="mona-side-brand"><img class="mona-brand-mark" alt="">' +
        '<div><strong>MoNa</strong><small>Financial</small></div></div>' +
        `<nav class="mona-side-links">${items(false)}</nav>` +
        '<div class="mona-side-foot">MoNa Financial · v0.1.0</div>';
    document.getElementById('appBottomNav').innerHTML = items(true);

    // Jika file ikon tidak bisa dimuat, pakai ikon bawaan agar tidak kosong.
    const mark = document.querySelector('.mona-brand-mark');
    mark.addEventListener('error', () => {
        console.warn(`Ikon tidak bisa dimuat: ${MONA_ICON}`);
        mark.src = MONA_ICON_DEFAULT;
    }, { once: true });
    mark.src = MONA_ICON;
})();
