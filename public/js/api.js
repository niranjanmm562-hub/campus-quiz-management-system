export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function apiFetch(path, options = {}) {
  const config = {
    credentials: 'same-origin',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    ...options
  };
  if (config.body && typeof config.body !== 'string') {
    config.body = JSON.stringify(config.body);
  }

  const res = await fetch(path, config);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

export function openModal({ title, html, onMount }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="card-title">${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-ghost btn-sm" id="modal-close-btn">Close ✕</button>
        </div>
        <div class="modal-body" id="modal-body-slot">${html}</div>
      </div>
    </div>
  `;
  const close = () => {
    root.innerHTML = '';
  };
  document.getElementById('modal-close-btn').addEventListener('click', close);
  document.getElementById('active-modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'active-modal-backdrop') close();
  });
  if (onMount) onMount({ close, body: document.getElementById('modal-body-slot') });
  return close;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatCountdown(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function statusBadge(status) {
  const map = {
    published: '<span class="badge badge-green">Live</span>',
    draft: '<span class="badge badge-slate">Draft</span>',
    closed: '<span class="badge badge-amber">Closed</span>',
    flagged: '<span class="badge badge-red">Flagged</span>',
    active: '<span class="badge badge-green">Active</span>',
    pending: '<span class="badge badge-amber">Pending Approval</span>',
    suspended: '<span class="badge badge-red">Suspended</span>'
  };
  return map[status] || `<span class="badge badge-slate">${escapeHtml(status)}</span>`;
}
