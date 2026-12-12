import { apiFetch, escapeHtml, showToast } from '../api.js';

export async function renderAuthView(container, onAuthenticated) {
  let departments = [];
  try {
    const res = await apiFetch('/api/meta/departments');
    departments = res.departments || [];
  } catch {
    departments = [];
  }

  let mode = 'login';

  function draw() {
    container.innerHTML = `
      <div class="auth-page">
        <section class="auth-hero">
          <div>
            <div class="brand-mark">
              <div class="brand-badge">CQ</div>
              <span>CampusQuiz Portal</span>
            </div>
            <div class="auth-hero-copy">
              <h1>College Assessment &amp; Academic Analytics Platform</h1>
              <p>Unified quiz delivery, live proctoring telemetry, question banks, and department-wide executive governance for Students, Faculty, and the Principal.</p>
              <div class="feature-grid">
                <div class="feature-pill">
                  <strong>Student Portal</strong>
                  <span>Timed quizzes, question palette, instant scorecards, explanations &amp; class leaderboards.</span>
                </div>
                <div class="feature-pill">
                  <strong>Faculty Workbench</strong>
                  <span>MCQ, True/False &amp; Short Answer builder, Question Bank, item analysis &amp; CSV grade export.</span>
                </div>
                <div class="feature-pill">
                  <strong>Principal Command Center</strong>
                  <span>Department comparisons, faculty approvals, proctoring alerts, notices &amp; audit trails.</span>
                </div>
              </div>
            </div>
          </div>
          <div class="small" style="color:#94a3b8;">
            Academic Year 2026–27 • Role-Based Access Control • Offline-Ready SQLite Storage
          </div>
        </section>

        <section class="auth-panel">
          <div class="auth-card">
            <div class="auth-tabs">
              <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-mode="login">Sign In</button>
              <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" data-mode="register">Register Account</button>
            </div>

            ${mode === 'login' ? `
              <h2 style="font-size:1.35rem;margin-bottom:4px;">Welcome back</h2>
              <p class="muted small" style="margin-bottom:18px;">Sign in with your college email for Student, Faculty, or Principal access.</p>
              <form id="login-form">
                <div class="form-group">
                  <label for="login-email">College Email</label>
                  <input type="email" id="login-email" required placeholder="name@college.edu" />
                </div>
                <div class="form-group">
                  <label for="login-password">Password</label>
                  <input type="password" id="login-password" required placeholder="••••••••" />
                </div>
                <div id="auth-error" class="small" style="color:var(--danger);margin-bottom:10px;display:none;"></div>
                <button type="submit" class="btn btn-primary btn-block" id="login-submit">Sign In to Portal</button>
              </form>

              <div class="demo-box">
                <div class="demo-box-title">One-Click Demo Sign In (Password: Password@123)</div>
                <div class="demo-grid">
                  <button type="button" class="demo-btn" data-email="aarav.sharma@college.edu">
                    <strong>Student</strong>
                    <span>Aarav (CSE)</span>
                  </button>
                  <button type="button" class="demo-btn" data-email="meera.iyer@college.edu">
                    <strong>Faculty</strong>
                    <span>Dr. Meera</span>
                  </button>
                  <button type="button" class="demo-btn" data-email="principal@college.edu">
                    <strong>Principal</strong>
                    <span>Dr. Kulkarni</span>
                  </button>
                </div>
              </div>
            ` : `
              <h2 style="font-size:1.35rem;margin-bottom:4px;">Create College Account</h2>
              <p class="muted small" style="margin-bottom:16px;">Students get instant access; Faculty accounts require Principal approval.</p>
              <form id="register-form">
                <div class="form-row">
                  <div class="form-group">
                    <label for="reg-role">Account Role</label>
                    <select id="reg-role">
                      <option value="student">Student</option>
                      <option value="faculty">Faculty</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label for="reg-dept">Department</label>
                    <select id="reg-dept" required>
                      ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.code)} — ${escapeHtml(d.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>
                <div class="form-group">
                  <label for="reg-name">Full Name</label>
                  <input type="text" id="reg-name" required placeholder="e.g., Priya Nair" />
                </div>
                <div class="form-group">
                  <label for="reg-email">College Email</label>
                  <input type="email" id="reg-email" required placeholder="priya.nair@college.edu" />
                </div>
                <div class="form-row" id="student-extra-fields">
                  <div class="form-group">
                    <label for="reg-roll">Roll No / Employee ID</label>
                    <input type="text" id="reg-roll" placeholder="e.g., 24CSE120" />
                  </div>
                  <div class="form-group" id="reg-sem-wrap">
                    <label for="reg-sem">Semester</label>
                    <select id="reg-sem">
                      ${[1,2,3,4,5,6,7,8].map((s) => `<option value="${s}" ${s === 4 ? 'selected' : ''}>Semester ${s}</option>`).join('')}
                    </select>
                  </div>
                </div>
                <div class="form-group">
                  <label for="reg-password">Password (min 6 characters)</label>
                  <input type="password" id="reg-password" required minlength="6" placeholder="Create a strong password" />
                </div>
                <div id="auth-error" class="small" style="color:var(--danger);margin-bottom:10px;display:none;"></div>
                <button type="submit" class="btn btn-primary btn-block" id="reg-submit">Create Account</button>
              </form>
            `}
          </div>
        </section>
      </div>
    `;

    container.querySelectorAll('.auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.mode;
        draw();
      });
    });

    if (mode === 'login') {
      const form = document.getElementById('login-form');
      const errEl = document.getElementById('auth-error');

      async function doLogin(email, password) {
        errEl.style.display = 'none';
        try {
          const data = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: { email, password }
          });
          showToast(`Signed in as ${data.user.name}`, 'success');
          onAuthenticated(data.user);
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
      }

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        doLogin(
          document.getElementById('login-email').value,
          document.getElementById('login-password').value
        );
      });

      container.querySelectorAll('.demo-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          doLogin(btn.dataset.email, 'Password@123');
        });
      });
    } else {
      const roleSelect = document.getElementById('reg-role');
      const semWrap = document.getElementById('reg-sem-wrap');
      roleSelect.addEventListener('change', () => {
        semWrap.style.display = roleSelect.value === 'student' ? 'flex' : 'none';
      });

      const form = document.getElementById('register-form');
      const errEl = document.getElementById('auth-error');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          const role = roleSelect.value;
          const res = await apiFetch('/api/auth/register', {
            method: 'POST',
            body: {
              role,
              department_id: Number(document.getElementById('reg-dept').value),
              name: document.getElementById('reg-name').value,
              email: document.getElementById('reg-email').value,
              roll_no: document.getElementById('reg-roll').value,
              semester: role === 'student' ? Number(document.getElementById('reg-sem').value) : null,
              password: document.getElementById('reg-password').value
            }
          });
          if (res.pendingApproval) {
            showToast(res.message, 'warning');
            mode = 'login';
            draw();
            return;
          }
          showToast(`Welcome, ${res.user.name}!`, 'success');
          onAuthenticated(res.user);
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
      });
    }
  }

  draw();
}
