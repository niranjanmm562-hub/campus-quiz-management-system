import { apiFetch, escapeHtml, openModal, showToast } from './api.js';
import { renderAuthView } from './views/auth.js';
import { createStudentController } from './views/student.js';
import { createFacultyController } from './views/faculty.js';
import { createPrincipalController } from './views/principal.js';

const appRoot = document.getElementById('app');

const NAV_BY_ROLE = {
  student: [
    { id: 'overview', label: '🏠 Dashboard & Quizzes' },
    { id: 'results', label: '📈 My Results & Reviews' }
  ],
  faculty: [
    { id: 'overview', label: '📝 Quizzes & Grading' },
    { id: 'question-bank', label: '📚 Question Bank' },
    { id: 'notices', label: '📢 Student Notices' }
  ],
  principal: [
    { id: 'overview', label: '🏛 Executive Overview' },
    { id: 'users', label: '👥 Users & Approvals', badgeKey: 'pending' },
    { id: 'departments', label: '🎓 Depts & Subjects' },
    { id: 'quizzes', label: '🛡 Quiz Governance' },
    { id: 'notices', label: '📢 Broadcast Notices' },
    { id: 'audit', label: '📜 Audit Trail' }
  ]
};

let currentController = null;

async function boot() {
  try {
    const { user } = await apiFetch('/api/auth/me');
    mountShell(user);
  } catch {
    renderAuthView(appRoot, (user) => mountShell(user));
  }
}

function mountShell(user) {
  if (currentController && currentController.cleanup) {
    currentController.cleanup();
  }

  const navItems = NAV_BY_ROLE[user.role] || [];
  let activeTab = navItems[0]?.id || 'overview';
  let pendingBadge = 0;

  appRoot.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="app-sidebar">
        <div class="sidebar-header">
          <div class="brand-mark">
            <div class="brand-badge">CQ</div>
            <span>CampusQuiz</span>
          </div>
          <span class="sidebar-role-pill">${escapeHtml(user.role)} Portal</span>
        </div>

        <nav class="nav-list" id="sidebar-nav"></nav>

        <div class="sidebar-footer">
          <div class="user-chip">
            <div class="user-chip-name">${escapeHtml(user.name)}</div>
            <div class="user-chip-meta">${escapeHtml(user.department_code || 'Administration')} ${user.roll_no ? `• ${escapeHtml(user.roll_no)}` : ''}</div>
          </div>
          <button type="button" class="nav-item" id="profile-btn">⚙ Account &amp; Password</button>
          <button type="button" class="nav-item" id="logout-btn" style="color:#fca5a5;">🚪 Sign Out</button>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div style="display:flex;align-items:center;gap:12px;">
            <button type="button" class="mobile-menu-btn" id="mobile-menu-btn">☰</button>
            <div class="topbar-title">
              <h1 id="topbar-title">Dashboard</h1>
              <p id="topbar-subtitle">CampusQuiz Portal</p>
            </div>
          </div>
          <div class="topbar-actions">
            <span class="badge badge-blue">${escapeHtml(user.email)}</span>
          </div>
        </header>

        <main class="page-content" id="page-content"></main>
      </div>
    </div>
  `;

  const setHeader = (title, subtitle) => {
    const t = document.getElementById('topbar-title');
    const s = document.getElementById('topbar-subtitle');
    if (t) t.textContent = title;
    if (s) s.textContent = subtitle;
  };

  function drawNav() {
    const navEl = document.getElementById('sidebar-nav');
    navEl.innerHTML = navItems.map((item) => `
      <button type="button" class="nav-item ${item.id === activeTab ? 'active' : ''}" data-tab="${item.id}">
        <span>${item.label}</span>
        ${item.badgeKey === 'pending' && pendingBadge > 0 ? `<span class="nav-badge">${pendingBadge}</span>` : ''}
      </button>
    `).join('');

    navEl.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        document.getElementById('app-sidebar').classList.remove('open');
        drawNav();
        currentController.renderTab(activeTab).catch((err) => showToast(err.message, 'error'));
      });
    });
  }

  if (user.role === 'student') {
    currentController = createStudentController({ user, setHeader });
  } else if (user.role === 'faculty') {
    currentController = createFacultyController({ user, setHeader });
  } else {
    currentController = createPrincipalController({
      user,
      setHeader,
      refreshBadges: (count) => {
        pendingBadge = count || 0;
        drawNav();
      }
    });
  }

  drawNav();
  currentController.renderTab(activeTab).catch((err) => showToast(err.message, 'error'));

  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.getElementById('app-sidebar').classList.toggle('open');
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    if (currentController && currentController.cleanup) currentController.cleanup();
    await apiFetch('/api/auth/logout', { method: 'POST' });
    showToast('Signed out cleanly', 'info');
    renderAuthView(appRoot, (nextUser) => mountShell(nextUser));
  });

  document.getElementById('profile-btn').addEventListener('click', () => {
    openModal({
      title: 'Account Profile & Security',
      html: `
        <div class="notice-item" style="margin-bottom:16px;">
          <div><strong>${escapeHtml(user.name)}</strong> (${escapeHtml(user.role.toUpperCase())})</div>
          <div class="small muted">${escapeHtml(user.email)} • ${escapeHtml(user.department_name || 'College Administration')}</div>
          ${user.roll_no ? `<div class="small mono">ID: ${escapeHtml(user.roll_no)} ${user.semester ? `• Semester ${user.semester}` : ''}</div>` : ''}
        </div>
        <form id="change-pw-form">
          <h4 style="margin-bottom:10px;">Change Password</h4>
          <div class="form-group"><label>Current Password</label><input type="password" id="cp-old" required /></div>
          <div class="form-group"><label>New Password (min 6 chars)</label><input type="password" id="cp-new" required minlength="6" /></div>
          <button type="submit" class="btn btn-primary btn-block">Update Password</button>
        </form>
      `,
      onMount({ close }) {
        document.getElementById('change-pw-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await apiFetch('/api/auth/change-password', {
              method: 'POST',
              body: {
                current_password: document.getElementById('cp-old').value,
                new_password: document.getElementById('cp-new').value
              }
            });
            close();
            showToast('Password updated!', 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });
  });
}

boot();
