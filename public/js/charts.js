import { escapeHtml } from './api.js';

export function renderHorizontalBarChart(items, { emptyText = 'No chart data yet', valueSuffix = '%', maxVal = 100 } = {}) {
  if (!items || items.length === 0) {
    return `<div class="empty-state small">${escapeHtml(emptyText)}</div>`;
  }

  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      ${items.map((item) => {
        const val = Number(item.value) || 0;
        const pct = Math.max(0, Math.min(100, (val / maxVal) * 100));
        const barColor = item.color || (val >= 75 ? '#059669' : val >= 50 ? '#2563eb' : '#d97706');
        return `
          <div>
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px;">
              <span style="font-size:0.86rem;font-weight:600;color:#0f172a;">${escapeHtml(item.label)}</span>
              <span class="mono" style="font-size:0.82rem;font-weight:700;color:#334155;">${val}${escapeHtml(valueSuffix)}${item.sub ? ` <span class="muted" style="font-weight:400;">(${escapeHtml(item.sub)})</span>` : ''}</span>
            </div>
            <div style="height:10px;border-radius:999px;background:#e2e8f0;overflow:hidden;">
              <div style="height:100%;width:${pct}%;background:${barColor};border-radius:999px;transition:width 0.35s ease;"></div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderDeptComparisonSvg(departments) {
  if (!departments || departments.length === 0) {
    return '<div class="empty-state small">No department data available</div>';
  }
  const width = 560;
  const height = 220;
  const padL = 44;
  const padB = 34;
  const padT = 18;
  const chartW = width - padL - 20;
  const chartH = height - padT - padB;
  const groupW = chartW / departments.length;
  const barW = Math.min(28, groupW * 0.28);

  const gridLines = [0, 25, 50, 75, 100].map((v) => {
    const y = padT + chartH - (v / 100) * chartH;
    return `
      <line x1="${padL}" y1="${y}" x2="${width - 12}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="3 3" />
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="#64748b">${v}%</text>
    `;
  }).join('');

  const bars = departments.map((d, i) => {
    const cx = padL + i * groupW + groupW / 2;
    const avg = Number(d.avg_percentage) || 0;
    const pass = Number(d.pass_rate) || 0;
    const avgH = (avg / 100) * chartH;
    const passH = (pass / 100) * chartH;
    return `
      <rect x="${cx - barW - 3}" y="${padT + chartH - avgH}" width="${barW}" height="${avgH}" rx="4" fill="#2563eb">
        <title>${escapeHtml(d.code)} Avg Score: ${avg}%</title>
      </rect>
      <rect x="${cx + 3}" y="${padT + chartH - passH}" width="${barW}" height="${passH}" rx="4" fill="#059669">
        <title>${escapeHtml(d.code)} Pass Rate: ${pass}%</title>
      </rect>
      <text x="${cx}" y="${height - 12}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">${escapeHtml(d.code)}</text>
    `;
  }).join('');

  return `
    <div>
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;">
        ${gridLines}
        ${bars}
      </svg>
      <div style="display:flex;gap:18px;justify-content:center;font-size:0.8rem;color:#475569;margin-top:6px;">
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;border-radius:2px;background:#2563eb;display:inline-block;"></span>Avg Score (%)</span>
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;border-radius:2px;background:#059669;display:inline-block;"></span>Pass Rate (%)</span>
      </div>
    </div>
  `;
}
