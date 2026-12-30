// =========================================================================
// MONA COMPANY PROFILE - TEMA (STANDAR & RETRO KLASIK)
// =========================================================================
(function () {
    function readSavedTheme() {
        try {
            return localStorage.getItem('mona_theme') || 'light';
        } catch (e) {
            return 'light';
        }
    }

    function applyCompanyTheme(theme) {
        const chosen = theme === 'retro' ? 'retro' : 'light';
        document.body.classList.toggle('retro-mode', chosen === 'retro');

        try {
            localStorage.setItem('mona_theme', chosen);
        } catch (e) {
            // Tema tetap berubah meski storage diblokir browser
        }

        document.querySelectorAll('[data-cp-theme]').forEach((btn) => {
            const isActive = btn.dataset.cpTheme === chosen;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', String(isActive));
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-cp-theme]').forEach((btn) => {
            btn.addEventListener('click', () => applyCompanyTheme(btn.dataset.cpTheme));
        });
        applyCompanyTheme(readSavedTheme());
    });
})();
