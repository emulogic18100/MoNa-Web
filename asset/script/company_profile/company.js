// =========================================================================
// MONA COMPANY PROFILE - EXTERNAL THEME CONTROLLER (4 THEMES + RETRO SHADE)
// =========================================================================
(function () {
    const VALID_THEMES = ['light', 'dark', 'retro', 'retro-modern'];
    const VALID_SHADES = ['light', 'dark'];

    function readSavedTheme() {
        try {
            return localStorage.getItem('mona_theme') || 'light';
        } catch (e) {
            return 'light';
        }
    }

    function readSavedRetroShade() {
        try {
            return localStorage.getItem('mona_retro_modern_shade') || 'light';
        } catch (e) {
            return 'light';
        }
    }

    function saveThemePreference(theme, shade) {
        try {
            localStorage.setItem('mona_theme', theme);
            localStorage.setItem('mona_retro_modern_shade', shade);
        } catch (e) {
            // Tetap izinkan perubahan tema di memori meski storage diblokir browser
        }
    }

    function applyCompanyTheme(theme, shadeOverride = null) {
        const chosen = VALID_THEMES.includes(theme) ? theme : 'light';
        const currentShade = shadeOverride && VALID_SHADES.includes(shadeOverride)
            ? shadeOverride
            : readSavedRetroShade();

        document.body.classList.remove('dark-mode', 'retro-mode', 'retro-modern-light', 'retro-modern-dark');

        if (chosen === 'dark') {
            document.body.classList.add('dark-mode');
        } else if (chosen === 'retro') {
            document.body.classList.add('retro-mode');
        } else if (chosen === 'retro-modern') {
            document.body.classList.add(currentShade === 'dark' ? 'retro-modern-dark' : 'retro-modern-light');
        }

        saveThemePreference(chosen, currentShade);

        document.querySelectorAll('[data-cp-theme]').forEach((btn) => {
            const isActive = btn.dataset.cpTheme === chosen;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });

        const subSwitch = document.getElementById('cpRetroSubSwitch');
        if (subSwitch) {
            subSwitch.style.display = (chosen === 'retro-modern') ? 'inline-flex' : 'none';
        }

        document.querySelectorAll('[data-cp-retro-shade]').forEach((btn) => {
            const isActive = btn.dataset.cpRetroShade === currentShade;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-cp-theme]').forEach((btn) => {
            btn.addEventListener('click', () => applyCompanyTheme(btn.dataset.cpTheme));
        });

        document.querySelectorAll('[data-cp-retro-shade]').forEach((btn) => {
            btn.addEventListener('click', () => applyCompanyTheme('retro-modern', btn.dataset.cpRetroShade));
        });

        applyCompanyTheme(readSavedTheme(), readSavedRetroShade());
    });
})();
