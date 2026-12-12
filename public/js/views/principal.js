import {
  apiFetch,
  escapeHtml,
  openModal,
  showToast,
  statusBadge
} from '../api.js';
import { renderDeptComparisonSvg } from '../charts.js';

export function createPrincipalController({ setHeader, refreshBadges }) {
  async function renderTab(tab) {
    if (tab === 'users') return renderUsersTab();
    if (tab === 'departments') return renderDepartmentsTab();
    if (tab === 'quizzes') return renderQuizzesOversightTab();
    if (tab === 'notices') return renderAnnouncementsTab();
    if (tab === 'audit') return renderAuditTab();
    return renderExecutiveOverview();
  }

  async function renderExecutiveOverview() {
    setHeader('Principal Command Center', 'College-wide academic performance, department benchmarks & integrity oversight');
    const content = document.getElementById('page-content');
    content.innerHTML = `<div class="card">Loading executive analytics...</div>`;

    const dash = await apiFetch('/api/principal/dashboard');
    const { stats, departmentMetrics, topStudents, atRiskStudents, proctorAlerts } = dash;
    if (refreshBadges) refreshBadges(stats.pending_approvals);

    content.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Active Students</div>
          <div class="kpi-value">${stats.total_students}</div>
          <div class="kpi-sub">${stats.active_faculty} active faculty</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pending Approvals</div>
          <div class="kpi-value" style="color:${stats.pending_approvals > 0 ? 'var(--warning)' : 'inherit'};">${stats.pending_approvals}</div>
          <div class="kpi-sub">Faculty requests awaiting review</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">College Pass Rate</div>
          <div class="kpi-value">${stats.pass_rate}%</div>
          <div class="kpi-sub">Avg Score: ${stats.avg_percentage}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Quiz Volume</div>
          <div class="kpi-value">${stats.total_attempts}</div>
          <div class="kpi-sub">${stats.live_quizzes} live / ${stats.total_quizzes} total quizzes</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Proctoring Flags</div>
          <div class="kpi-value" style="color:${stats.proctor_alerts > 0 ? 'var(--danger)' : 'var(--success)'};">${stats.proctor_alerts}</div>
          <div class="kpi-sub">Attempts with ≥ 2 tab switches</div>
        </div>
      </div>

      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Department Performance Comparison</h2>
          </div>
          ${renderDeptComparisonSvg(departmentMetrics)}
          <div class="table-wrap" style="margin-top:14px;">
            <table>
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Students</th>
                  <th>Quizzes</th>
                  <th>Attempts</th>
                  <th>Avg %</th>
                  <th>Pass %</th>
                </tr>
              </thead>
              <tbody>
                ${departmentMetrics.map((d) => `
                  <tr>
                    <td><strong>${escapeHtml(d.code)}</strong> <span class="small muted">${escapeHtml(d.head_name || '')}</span></td>
                    <td class="mono">${d.student_count}</td>
                    <td class="mono">${d.quiz_count}</td>
                    <td class="mono">${d.attempt_count}</td>
                    <td class="mono">${d.avg_percentage}%</td>
                    <td class="mono">${d.pass_rate}%</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Proctoring Integrity Alerts</h2>
          </div>
          ${proctorAlerts.length === 0 ? `<div class="empty-state small">No proctoring anomalies flagged.</div>` : `
            <div class="notice-list">
              ${proctorAlerts.map((p) => `
                <div class="notice-item" style="background:var(--danger-soft);border-color:#fecaca;">
                  <div style="display:flex;justify-content:space-between;gap:8px;">
                    <strong>${escapeHtml(p.student_name)} (${escapeHtml(p.roll_no || '')})</strong>
                    <span class="badge badge-red">${p.tab_switches} tab switches</span>
                  </div>
                  <div class="small muted">${escapeHtml(p.quiz_title)} • ${escapeHtml(p.department_code || '')} • Score: ${p.percentage}%</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>

      <div class="equal-col">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Top Academic Performers</h2>
          </div>
          ${topStudents.length === 0 ? `<div class="empty-state small">No student submissions yet.</div>` : `
            <div class="table-wrap">
              <table>
                <thead><tr><th>Student</th><th>Dept</th><th>Quizzes</th><th>Avg Score</th></tr></thead>
                <tbody>
                  ${topStudents.map((s) => `
                    <tr>
                      <td><strong>${escapeHtml(s.name)}</strong> <span class="mono small muted">${escapeHtml(s.roll_no || '')}</span></td>
                      <td>${escapeHtml(s.department_code || '—')}</td>
                      <td class="mono">${s.quizzes_taken}</td>
                      <td class="mono"><span class="badge badge-green">${s.avg_percentage}%</span></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Students Needing Attention (&lt;60% or Flagged)</h2>
          </div>
          ${atRiskStudents.length === 0 ? `<div class="empty-state small">All active students are performing above threshold!</div>` : `
            <div class="table-wrap">
              <table>
                <thead><tr><th>Student</th><th>Dept</th><th>Avg Score</th><th>Tab Flags</th></tr></thead>
                <tbody>
                  ${atRiskStudents.map((s) => `
                    <tr>
                      <td><strong>${escapeHtml(s.name)}</strong> <span class="mono small muted">${escapeHtml(s.roll_no || '')}</span></td>
                      <td>${escapeHtml(s.department_code || '—')}</td>
                      <td class="mono"><span class="badge ${s.avg_percentage < 50 ? 'badge-red' : 'badge-amber'}">${s.avg_percentage}%</span></td>
                      <td class="mono">${s.total_tab_switches}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;
  }

  async function renderUsersTab() {
    setHeader('User & Approval Directory', 'Approve pending faculty signups, provision accounts, and manage campus access');
    const content = document.getElementById('page-content');
    const [usersRes, deptRes] = await Promise.all([
      apiFetch('/api/principal/users'),
      apiFetch('/api/meta/departments')
    ]);
    const users = usersRes.users || [];
    const departments = deptRes.departments || [];
    const pendingCount = users.filter((u) => u.status === 'pending').length;
    if (refreshBadges) refreshBadges(pendingCount);

    content.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Campus Users (${users.length})</h2>
            <p class="small muted">${pendingCount} pending approval(s)</p>
          </div>
          <button type="button" class="btn btn-primary" id="add-user-btn">+ Add User Account</button>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name &amp; Email</th>
                <th>Role</th>
                <th>Department</th>
                <th>ID / Sem</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${users.map((u) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(u.name)}</strong>
                    <div class="small muted">${escapeHtml(u.email)}</div>
                  </td>
                  <td><span class="badge ${u.role === 'principal' ? 'badge-purple' : u.role === 'faculty' ? 'badge-blue' : 'badge-slate'}">${escapeHtml(u.role.toUpperCase())}</span></td>
                  <td>${escapeHtml(u.department_code || 'All / Admin')}</td>
                  <td class="mono small">${escapeHtml(u.roll_no || '—')} ${u.semester ? `• Sem ${u.semester}` : ''}</td>
                  <td>${statusBadge(u.status)}</td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${u.status === 'pending' ? `<button type="button" class="btn btn-success btn-sm user-status-btn" data-id="${u.id}" data-status="active">Approve</button>` : ''}
                      ${u.status === 'active' && u.role !== 'principal' ? `<button type="button" class="btn btn-danger btn-sm user-status-btn" data-id="${u.id}" data-status="suspended">Suspend</button>` : ''}
                      ${u.status === 'suspended' ? `<button type="button" class="btn btn-secondary btn-sm user-status-btn" data-id="${u.id}" data-status="active">Reactivate</button>` : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    content.querySelectorAll('.user-status-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/principal/users/${btn.dataset.id}`, {
            method: 'PATCH',
            body: { status: btn.dataset.status }
          });
          showToast(`Account updated to ${btn.dataset.status}`, 'success');
          renderUsersTab();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    document.getElementById('add-user-btn').addEventListener('click', () => {
      openModal({
        title: 'Create New College Account',
        html: `
          <form id="prin-add-user-form">
            <div class="form-row">
              <div class="form-group">
                <label>Role</label>
                <select id="pu-role">
                  <option value="faculty">Faculty</option>
                  <option value="student">Student</option>
                  <option value="principal">Principal</option>
                </select>
              </div>
              <div class="form-group">
                <label>Department</label>
                <select id="pu-dept">
                  <option value="">None (Admin)</option>
                  ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.code)} — ${escapeHtml(d.name)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="form-group"><label>Full Name</label><input type="text" id="pu-name" required /></div>
            <div class="form-group"><label>Email</label><input type="email" id="pu-email" required /></div>
            <div class="form-row">
              <div class="form-group"><label>Roll No / Employee ID</label><input type="text" id="pu-roll" /></div>
              <div class="form-group"><label>Semester (Students)</label><input type="number" id="pu-sem" value="4" min="1" max="8" /></div>
            </div>
            <div class="form-group"><label>Initial Password</label><input type="text" id="pu-pass" value="Password@123" required /></div>
            <button type="submit" class="btn btn-primary btn-block">Create Active Account</button>
          </form>
        `,
        onMount({ close }) {
          document.getElementById('prin-add-user-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
              const role = document.getElementById('pu-role').value;
              await apiFetch('/api/principal/users', {
                method: 'POST',
                body: {
                  role,
                  department_id: document.getElementById('pu-dept').value || null,
                  name: document.getElementById('pu-name').value,
                  email: document.getElementById('pu-email').value,
                  roll_no: document.getElementById('pu-roll').value,
                  semester: role === 'student' ? Number(document.getElementById('pu-sem').value) : null,
                  password: document.getElementById('pu-pass').value
                }
              });
              close();
              showToast('User account created!', 'success');
              renderUsersTab();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        }
      });
    });
  }

  async function renderDepartmentsTab() {
    setHeader('Departments & Subjects', 'Manage academic departments, HODs, and course subject mappings');
    const content = document.getElementById('page-content');
    const [deptRes, subjRes, usersRes] = await Promise.all([
      apiFetch('/api/principal/departments'),
      apiFetch('/api/subjects'),
      apiFetch('/api/principal/users?role=faculty')
    ]);
    const departments = deptRes.departments || [];
    const subjects = subjRes.subjects || [];
    const facultyList = usersRes.users || [];

    content.innerHTML = `
      <div class="equal-col">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Departments (${departments.length})</h2>
          </div>
          <div class="table-wrap" style="margin-bottom:16px;">
            <table>
              <thead><tr><th>Code</th><th>Department</th><th>HOD</th><th>Stats</th></tr></thead>
              <tbody>
                ${departments.map((d) => `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(d.code)}</strong></td>
                    <td>${escapeHtml(d.name)}</td>
                    <td class="small">${escapeHtml(d.head_name || '—')}</td>
                    <td class="small muted">${d.faculty_count} fac • ${d.student_count} stu • ${d.subject_count} subj</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <form id="add-dept-form" style="border-top:1px solid var(--border);padding-top:14px;">
            <h3 style="font-size:0.95rem;margin-bottom:10px;">Add New Department</h3>
            <div class="form-row">
              <div class="form-group"><label>Code</label><input type="text" id="nd-code" required placeholder="IT" /></div>
              <div class="form-group"><label>Head of Dept</label><input type="text" id="nd-head" placeholder="Dr. S. Rao" /></div>
            </div>
            <div class="form-group"><label>Department Name</label><input type="text" id="nd-name" required placeholder="Information Technology" /></div>
            <button type="submit" class="btn btn-primary btn-sm">Add Department</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Academic Subjects (${subjects.length})</h2>
          </div>
          <div class="table-wrap" style="margin-bottom:16px;">
            <table>
              <thead><tr><th>Code</th><th>Subject</th><th>Dept / Sem</th><th>Faculty</th></tr></thead>
              <tbody>
                ${subjects.map((s) => `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(s.code)}</strong></td>
                    <td>${escapeHtml(s.name)}</td>
                    <td class="small">${escapeHtml(s.department_code)} • Sem ${s.semester}</td>
                    <td class="small">${escapeHtml(s.faculty_name || 'Unassigned')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <form id="add-subj-form" style="border-top:1px solid var(--border);padding-top:14px;">
            <h3 style="font-size:0.95rem;margin-bottom:10px;">Add New Subject</h3>
            <div class="form-row">
              <div class="form-group"><label>Subject Code</label><input type="text" id="ns-code" required placeholder="CS405" /></div>
              <div class="form-group"><label>Semester</label><input type="number" id="ns-sem" value="4" min="1" max="8" /></div>
            </div>
            <div class="form-group"><label>Subject Name</label><input type="text" id="ns-name" required placeholder="Computer Networks" /></div>
            <div class="form-row">
              <div class="form-group">
                <label>Department</label>
                <select id="ns-dept">${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.code)}</option>`).join('')}</select>
              </div>
              <div class="form-group">
                <label>Assigned Faculty</label>
                <select id="ns-fac">
                  <option value="">Unassigned</option>
                  ${facultyList.map((f) => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('')}
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">Add Subject</button>
          </form>
        </div>
      </div>
    `;

    document.getElementById('add-dept-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/principal/departments', {
          method: 'POST',
          body: {
            code: document.getElementById('nd-code').value,
            name: document.getElementById('nd-name').value,
            head_name: document.getElementById('nd-head').value
          }
        });
        showToast('Department added!', 'success');
        renderDepartmentsTab();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('add-subj-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/principal/subjects', {
          method: 'POST',
          body: {
            code: document.getElementById('ns-code').value,
            name: document.getElementById('ns-name').value,
            department_id: Number(document.getElementById('ns-dept').value),
            semester: Number(document.getElementById('ns-sem').value),
            faculty_id: document.getElementById('ns-fac').value || null
          }
        });
        showToast('Subject added!', 'success');
        renderDepartmentsTab();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function renderQuizzesOversightTab() {
    setHeader('College Quiz Governance', 'Inspect, close, or flag assessments across all departments');
    const content = document.getElementById('page-content');
    const { quizzes } = await apiFetch('/api/principal/quizzes');

    content.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">All College Assessments (${quizzes.length})</h2></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Quiz Title</th>
                <th>Faculty</th>
                <th>Dept / Subj</th>
                <th>Status</th>
                <th>Submissions</th>
                <th>Avg %</th>
                <th>Governance</th>
              </tr>
            </thead>
            <tbody>
              ${quizzes.map((q) => `
                <tr>
                  <td><strong>${escapeHtml(q.title)}</strong><div class="small muted">${q.question_count} Qs • ${q.duration_minutes}m</div></td>
                  <td>${escapeHtml(q.faculty_name)}</td>
                  <td class="small">${escapeHtml(q.department_code || 'All')} • ${escapeHtml(q.subject_code || 'GEN')}</td>
                  <td>${statusBadge(q.status)}</td>
                  <td class="mono">${q.submission_count}</td>
                  <td class="mono">${q.avg_percentage !== null ? `${q.avg_percentage}%` : '—'}</td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${q.status !== 'published' ? `<button type="button" class="btn btn-success btn-sm gov-btn" data-id="${q.id}" data-status="published">Publish</button>` : ''}
                      ${q.status !== 'closed' ? `<button type="button" class="btn btn-secondary btn-sm gov-btn" data-id="${q.id}" data-status="closed">Close</button>` : ''}
                      ${q.status !== 'flagged' ? `<button type="button" class="btn btn-danger btn-sm gov-btn" data-id="${q.id}" data-status="flagged">Flag</button>` : ''}
                      <a href="/api/faculty/quizzes/${q.id}/export.csv" class="btn btn-ghost btn-sm">CSV</a>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    content.querySelectorAll('.gov-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/principal/quizzes/${b.dataset.id}/status`, {
            method: 'PATCH',
            body: { status: b.dataset.status }
          });
          showToast(`Quiz status updated to ${b.dataset.status}`, 'success');
          renderQuizzesOversightTab();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function renderAnnouncementsTab() {
    setHeader('College Broadcasts', 'Publish official pinned notices for students and faculty');
    const content = document.getElementById('page-content');
    const [annRes, deptRes] = await Promise.all([
      apiFetch('/api/announcements'),
      apiFetch('/api/meta/departments')
    ]);
    const announcements = annRes.announcements || [];
    const departments = deptRes.departments || [];

    content.innerHTML = `
      <div class="two-col">
        <div class="card">
          <div class="card-header"><h2 class="card-title">Active Notices (${announcements.length})</h2></div>
          <div class="notice-list">
            ${announcements.map((a) => `
              <div class="notice-item ${a.pinned ? 'pinned' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
                  <strong>${a.pinned ? '📌 ' : ''}${escapeHtml(a.title)}</strong>
                  <div style="display:flex;gap:6px;align-items:center;">
                    <span class="badge badge-slate">${escapeHtml(a.target_role.toUpperCase())}</span>
                    <button type="button" class="btn btn-danger btn-sm del-ann-btn" data-id="${a.id}">Delete</button>
                  </div>
                </div>
                <p class="small muted">${escapeHtml(a.body)}</p>
                <div class="small" style="color:var(--text-light);margin-top:4px;">${escapeHtml(a.author_name)} • ${escapeHtml(a.department_code || 'College-Wide')}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">Broadcast Official Notice</h2></div>
          <form id="prin-ann-form">
            <div class="form-group"><label>Notice Title</label><input type="text" id="pa-title" required /></div>
            <div class="form-row">
              <div class="form-group">
                <label>Audience</label>
                <select id="pa-role">
                  <option value="all">All Students &amp; Faculty</option>
                  <option value="student">Students Only</option>
                  <option value="faculty">Faculty Only</option>
                </select>
              </div>
              <div class="form-group">
                <label>Department</label>
                <select id="pa-dept">
                  <option value="">College-Wide</option>
                  ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.code)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="form-group"><label>Message</label><textarea id="pa-body" required></textarea></div>
            <label class="checkbox-line" style="margin-bottom:14px;"><input type="checkbox" id="pa-pin" checked /> Pin to top of dashboards</label>
            <button type="submit" class="btn btn-primary btn-block">Publish Broadcast</button>
          </form>
        </div>
      </div>
    `;

    document.getElementById('prin-ann-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/principal/announcements', {
          method: 'POST',
          body: {
            title: document.getElementById('pa-title').value,
            target_role: document.getElementById('pa-role').value,
            department_id: document.getElementById('pa-dept').value || null,
            body: document.getElementById('pa-body').value,
            pinned: document.getElementById('pa-pin').checked
          }
        });
        showToast('Broadcast published!', 'success');
        renderAnnouncementsTab();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    content.querySelectorAll('.del-ann-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/principal/announcements/${b.dataset.id}`, { method: 'DELETE' });
        showToast('Announcement removed', 'info');
        renderAnnouncementsTab();
      });
    });
  }

  async function renderAuditTab() {
    setHeader('System Audit Logs', 'Chronological governance trail of logins, quiz publications, approvals & exports');
    const content = document.getElementById('page-content');
    const { logs } = await apiFetch('/api/principal/audit-logs');

    content.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Recent Activity (${logs.length})</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
            <tbody>
              ${logs.map((l) => `
                <tr>
                  <td class="mono small muted">${escapeHtml(l.created_at)}</td>
                  <td><strong>${escapeHtml(l.user_name || 'System')}</strong> <span class="small muted">${escapeHtml(l.user_role || '')}</span></td>
                  <td><span class="badge badge-blue">${escapeHtml(l.action)}</span></td>
                  <td class="small">${escapeHtml(l.details || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  return { renderTab };
}
