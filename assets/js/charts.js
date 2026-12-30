// =========================================================================
// GRAFIK INTERAKTIF (tablet & desktop) - DOM murni, tanpa library
// Semua teks dari data pengguna dipasang lewat textContent.
// =========================================================================
const monaChartEl = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

function monaShowTip(target, text) {
    const tip = document.getElementById('chartTooltip');
    if (!tip) return;
    tip.textContent = text;
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    const x = Math.min(window.innerWidth - half - 8, Math.max(half + 8, box.left + box.width / 2));
    tip.style.left = `${x}px`;
    tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 8)}px`;
}

function monaBindTip(node, text) {
    node.tabIndex = 0;
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', text);
    ['pointerenter', 'focus', 'click'].forEach((ev) => node.addEventListener(ev, () => monaShowTip(node, text)));
    ['pointerleave', 'blur'].forEach((ev) => node.addEventListener(ev, () => {
        const tip = document.getElementById('chartTooltip');
        if (tip) tip.hidden = true;
    }));
}

// Grafik kolom: groups = [{ label, bars: [{ value, color, tip }] }]
function monaColumnChart(host, groups, limit = 0) {
    host.textContent = '';
    const peak = Math.max(limit, ...groups.flatMap((g) => g.bars.map((b) => b.value)), 1);
    const plot = monaChartEl('div', 'chart-columns');
    groups.forEach((group) => {
        const col = monaChartEl('div', 'chart-column');
        const bars = monaChartEl('div', 'chart-column-bars');
        group.bars.forEach((b) => {
            const bar = monaChartEl('div', 'chart-bar');
            bar.style.height = `${(b.value / peak) * 100}%`;
            bar.style.background = b.color;
            monaBindTip(bar, b.tip);
            bars.appendChild(bar);
        });
        col.append(bars, monaChartEl('span', 'chart-column-label', group.label));
        plot.appendChild(col);
    });
    if (limit > 0) {
        const track = monaChartEl('div', 'chart-limit-track');
        const line = monaChartEl('div', 'chart-limit');
        line.style.bottom = `${(limit / peak) * 100}%`;
        track.appendChild(line);
        plot.appendChild(track);
    }
    host.appendChild(plot);
}

// Grafik baris horizontal: rows = [{ label, value, color, tip }]
function monaRowChart(host, rows, emptyText) {
    host.textContent = '';
    if (rows.length === 0) {
        host.appendChild(monaChartEl('p', 'chart-empty', emptyText));
        return;
    }
    const peak = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
    rows.forEach((r) => {
        const row = monaChartEl('div', 'chart-row');
        const track = monaChartEl('div', 'chart-row-track');
        const fill = monaChartEl('div', 'chart-row-fill');
        fill.style.width = `${(Math.max(0, r.value) / peak) * 100}%`;
        fill.style.background = r.color;
        track.appendChild(fill);
        row.append(monaChartEl('span', 'chart-row-label', r.label), track,
            monaChartEl('strong', 'chart-row-value', formatRupiah(r.value, false)));
        monaBindTip(row, r.tip);
        host.appendChild(row);
    });
}
