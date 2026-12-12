import {
  apiFetch,
  escapeHtml,
  formatDuration,
  openModal,
  showToast,
  statusBadge
} from '../api.js';

export function createFacultyController({ user, setHeader }) {
  let activeQuizId = null;

  async function renderTab(tab) {
    if (tab === 'question-bank') return renderQuestionBank();
    if (tab === 'notices') return renderAnnouncementsTab();
    if (tab === 'quiz-builder' && activeQuizId) return renderQuizBuilder(activeQuizId);
    if (tab === 'quiz-results' && activeQuizId) return renderQuizSubmissions(activeQuizId);
    return renderOverview();
  }

  async function renderOverview() {
    setHeader('Faculty Workbench', `${user.department_code || 'Department'} • Create quizzes, manage question banks & grade submissions`);
    const content = document.getElementById('page-content');
    content.innerHTML = `<div class="card">Loading faculty dashboard...</div>`;

    const [dash, deptRes] = await Promise.all([
      apiFetch('/api/faculty/dashboard'),
      apiFetch('/api/meta/departments')
    ]);
    const { stats, quizzes, subjects } = dash;
    const departments = deptRes.departments || [];

    content.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">My Quizzes</div>
          <div class="kpi-value">${stats.total_quizzes}</div>
          <div class="kpi-sub">${stats.published_quizzes} currently live</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Student Submissions</div>
          <div class="kpi-value">${stats.total_submissions}</div>
          <div class="kpi-sub">Total graded attempts</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Class Average</div>
          <div class="kpi-value">${stats.avg_class_score}%</div>
          <div class="kpi-sub">Across active assessments</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Question Bank</div>
          <div class="kpi-value">${stats.question_bank_count}</div>
          <div class="kpi-sub">Reusable saved items</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Assessments &amp; Quizzes</h2>
            <p class="small muted">Build questions, publish to students, inspect item analysis, or export CSV grades.</p>
          </div>
          <button type="button" class="btn btn-primary" id="new-quiz-btn">+ Create New Quiz</button>
        </div>
        ${quizzes.length === 0 ? `<div class="empty-state">No quizzes yet. Click "Create New Quiz" to get started.</div>` : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Quiz Title &amp; Subject</th>
                  <th>Status</th>
                  <th>Target</th>
                  <th>Questions</th>
                  <th>Submissions</th>
                  <th>Avg Score</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${quizzes.map((q) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(q.title)}</strong>
                      <div class="small muted">${escapeHtml(q.subject_code || 'General')} • ${q.duration_minutes}m • Pass ${q.passing_percent}%</div>
                    </td>
                    <td>${statusBadge(q.status)}</td>
                    <td class="small">${escapeHtml(q.department_code || 'All')} ${q.semester ? `Sem ${q.semester}` : ''}</td>
                    <td class="mono">${q.question_count} Qs (${q.total_marks} pts)</td>
                    <td class="mono">
                      ${q.submission_count}
                      ${q.proctor_alerts > 0 ? `<span class="badge badge-amber" title="Tab-switch flags">${q.proctor_alerts} alert</span>` : ''}
                    </td>
                    <td class="mono">${q.avg_percentage !== null ? `${q.avg_percentage}%` : '—'}</td>
                    <td>
                      <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        <button type="button" class="btn btn-secondary btn-sm builder-btn" data-id="${q.id}">Questions</button>
                        <button type="button" class="btn btn-secondary btn-sm submissions-btn" data-id="${q.id}">Results</button>
                        ${q.status === 'draft' ? `<button type="button" class="btn btn-success btn-sm status-btn" data-id="${q.id}" data-status="published">Publish</button>` : ''}
                        ${q.status === 'published' ? `<button type="button" class="btn btn-secondary btn-sm status-btn" data-id="${q.id}" data-status="closed">Close</button>` : ''}
                        <button type="button" class="btn btn-ghost btn-sm clone-btn" data-id="${q.id}">Clone</button>
                        <button type="button" class="btn btn-danger btn-sm delete-quiz-btn" data-id="${q.id}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;

    document.getElementById('new-quiz-btn').addEventListener('click', () => {
      openCreateQuizModal(subjects, departments);
    });

    content.querySelectorAll('.builder-btn').forEach((b) => {
      b.addEventListener('click', () => {
        activeQuizId = Number(b.dataset.id);
        renderQuizBuilder(activeQuizId);
      });
    });

    content.querySelectorAll('.submissions-btn').forEach((b) => {
      b.addEventListener('click', () => {
        activeQuizId = Number(b.dataset.id);
        renderQuizSubmissions(activeQuizId);
      });
    });

    content.querySelectorAll('.status-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/faculty/quizzes/${b.dataset.id}`, {
            method: 'PATCH',
            body: { status: b.dataset.status }
          });
          showToast(`Quiz marked as ${b.dataset.status}`, 'success');
          renderOverview();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    content.querySelectorAll('.clone-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          const res = await apiFetch(`/api/faculty/quizzes/${b.dataset.id}/clone`, { method: 'POST' });
          showToast('Quiz cloned into a new Draft!', 'success');
          activeQuizId = res.quiz_id;
          renderQuizBuilder(activeQuizId);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    content.querySelectorAll('.delete-quiz-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('Delete this quiz and all associated submissions?')) return;
        try {
          await apiFetch(`/api/faculty/quizzes/${b.dataset.id}`, { method: 'DELETE' });
          showToast('Quiz deleted', 'success');
          renderOverview();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openCreateQuizModal(subjects, departments) {
    openModal({
      title: 'Create New Assessment Quiz',
      html: `
        <form id="create-quiz-form">
          <div class="form-group">
            <label>Quiz Title</label>
            <input type="text" id="cq-title" required placeholder="e.g., Operating Systems Unit 2 Quiz" />
          </div>
          <div class="form-group">
            <label>Instructions / Description</label>
            <textarea id="cq-desc" placeholder="Topics covered, marking scheme, or special instructions..."></textarea>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Subject</label>
              <select id="cq-subject">
                <option value="">General / Multi-Subject</option>
                ${subjects.map((s) => `<option value="${s.id}">${escapeHtml(s.code)} — ${escapeHtml(s.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Target Department</label>
              <select id="cq-dept">
                <option value="">All Departments</option>
                ${departments.map((d) => `<option value="${d.id}" ${d.id === user.department_id ? 'selected' : ''}>${escapeHtml(d.code)} — ${escapeHtml(d.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Target Semester</label>
              <select id="cq-sem">
                <option value="">All Semesters</option>
                ${[1,2,3,4,5,6,7,8].map((s) => `<option value="${s}" ${s === 4 ? 'selected' : ''}>Semester ${s}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Duration (minutes)</label>
              <input type="number" id="cq-dur" value="20" min="1" max="180" />
            </div>
            <div class="form-group">
              <label>Passing %</label>
              <input type="number" id="cq-pass" value="50" min="0" max="100" />
            </div>
            <div class="form-group">
              <label>Max Attempts</label>
              <input type="number" id="cq-attempts" value="1" min="1" max="10" />
            </div>
            <div class="form-group">
              <label>Negative Marking</label>
              <input type="number" id="cq-neg" value="0" min="0" max="5" step="0.25" />
            </div>
          </div>
          <div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:16px;">
            <label class="checkbox-line"><input type="checkbox" id="cq-shuffle" checked /> Shuffle questions &amp; options</label>
            <label class="checkbox-line"><input type="checkbox" id="cq-show" checked /> Show instant answers after submit</label>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="submit" class="btn btn-primary">Create Quiz &amp; Add Questions →</button>
          </div>
        </form>
      `,
      onMount({ close }) {
        document.getElementById('create-quiz-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const res = await apiFetch('/api/faculty/quizzes', {
              method: 'POST',
              body: {
                title: document.getElementById('cq-title').value,
                description: document.getElementById('cq-desc').value,
                subject_id: document.getElementById('cq-subject').value || null,
                department_id: document.getElementById('cq-dept').value || null,
                semester: document.getElementById('cq-sem').value || null,
                duration_minutes: Number(document.getElementById('cq-dur').value),
                passing_percent: Number(document.getElementById('cq-pass').value),
                max_attempts: Number(document.getElementById('cq-attempts').value),
                negative_marking: Number(document.getElementById('cq-neg').value),
                shuffle_questions: document.getElementById('cq-shuffle').checked,
                show_results_immediately: document.getElementById('cq-show').checked,
                status: 'draft'
              }
            });
            close();
            showToast('Quiz created! Now add your questions.', 'success');
            activeQuizId = res.quiz.id;
            renderQuizBuilder(activeQuizId);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });
  }

  async function renderQuizBuilder(quizId) {
    const content = document.getElementById('page-content');
    content.innerHTML = `<div class="card">Loading quiz builder...</div>`;

    const { quiz, questions } = await apiFetch(`/api/faculty/quizzes/${quizId}`);
    setHeader(`Builder: ${quiz.title}`, `${statusBadge(quiz.status)} • ${questions.length} questions`);

    content.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <button type="button" class="btn btn-secondary btn-sm" id="back-to-faculty">← Back to Quizzes</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="pick-from-bank-btn">📚 Add from Question Bank</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bulk-import-btn">📥 Bulk JSON Import</button>
          <button type="button" class="btn btn-secondary btn-sm" id="view-sub-from-builder">📊 View Submissions</button>
          ${quiz.status !== 'published' ? `<button type="button" class="btn btn-success btn-sm" id="publish-now-btn">🚀 Publish Quiz</button>` : `<button type="button" class="btn btn-secondary btn-sm" id="close-now-btn">Close Quiz</button>`}
        </div>
      </div>

      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Quiz Questions &amp; Item Analysis (${questions.length})</h2>
          </div>
          ${questions.length === 0 ? `<div class="empty-state">No questions yet. Add questions using the editor on the right or import from the Question Bank.</div>` : `
            <div style="display:flex;flex-direction:column;gap:12px;">
              ${questions.map((q, idx) => `
                <div class="notice-item">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:6px;">
                    <div>
                      <span class="badge badge-blue">${q.type.toUpperCase()}</span>
                      <span class="badge badge-slate">${q.marks} pts</span>
                      ${q.accuracy_pct !== null ? `<span class="badge ${q.accuracy_pct >= 60 ? 'badge-green' : 'badge-amber'}">Accuracy: ${q.accuracy_pct}% (${q.correct_count}/${q.answered_count})</span>` : ''}
                    </div>
                    <button type="button" class="btn btn-danger btn-sm del-q-btn" data-id="${q.id}">Remove</button>
                  </div>
                  <p style="font-weight:600;margin-bottom:6px;">Q${idx + 1}. ${escapeHtml(q.prompt)}</p>
                  ${q.options.length > 0 ? `
                    <div class="small" style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px;">
                      ${q.options.map((opt) => `
                        <div style="padding:4px 8px;border-radius:6px;background:${opt === q.correct_answer ? 'var(--success-soft)' : '#ffffff'};border:1px solid ${opt === q.correct_answer ? '#6ee7b7' : 'var(--border)'};">
                          ${opt === q.correct_answer ? '✓ ' : ''}${escapeHtml(opt)}
                        </div>
                      `).join('')}
                    </div>
                  ` : `<div class="small">Answer: <strong style="color:var(--success);">${escapeHtml(q.correct_answer)}</strong></div>`}
                  ${q.explanation ? `<div class="small muted">💡 ${escapeHtml(q.explanation)}</div>` : ''}
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Add Question</h2>
          </div>
          <form id="add-q-form">
            <div class="form-row">
              <div class="form-group">
                <label>Question Type</label>
                <select id="aq-type">
                  <option value="mcq">Multiple Choice (MCQ)</option>
                  <option value="tf">True / False</option>
                  <option value="short">Short Answer</option>
                </select>
              </div>
              <div class="form-group">
                <label>Marks</label>
                <input type="number" id="aq-marks" value="2" min="0.5" step="0.5" />
              </div>
            </div>
            <div class="form-group">
              <label>Question Prompt</label>
              <textarea id="aq-prompt" required placeholder="Enter the question statement..."></textarea>
            </div>
            <div id="aq-dynamic-slot"></div>
            <div class="form-group">
              <label>Explanation (shown in student review)</label>
              <input type="text" id="aq-exp" placeholder="Why is this answer correct?" />
            </div>
            <label class="checkbox-line" style="margin-bottom:14px;">
              <input type="checkbox" id="aq-bank" checked /> Also save to reusable Subject Question Bank
            </label>
            <button type="submit" class="btn btn-primary btn-block">+ Add Question to Quiz</button>
          </form>
        </div>
      </div>
    `;

    const typeSel = document.getElementById('aq-type');
    const dynSlot = document.getElementById('aq-dynamic-slot');

    function renderDynamicFields() {
      const t = typeSel.value;
      if (t === 'mcq') {
        dynSlot.innerHTML = `
          <div class="form-group">
            <label>Options (select the radio button for the correct answer)</label>
            ${[1, 2, 3, 4].map((n, i) => `
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <input type="radio" name="aq_correct_idx" value="${i}" ${i === 0 ? 'checked' : ''} />
                <input type="text" class="aq-opt-input" placeholder="Option ${String.fromCharCode(65 + i)}" ${i < 2 ? 'required' : ''} />
              </div>
            `).join('')}
          </div>
        `;
      } else if (t === 'tf') {
        dynSlot.innerHTML = `
          <div class="form-group">
            <label>Correct Answer</label>
            <select id="aq-tf-ans">
              <option value="True">True</option>
              <option value="False">False</option>
            </select>
          </div>
        `;
      } else {
        dynSlot.innerHTML = `
          <div class="form-group">
            <label>Expected Short Answer (case-insensitive match)</label>
            <input type="text" id="aq-short-ans" required placeholder="e.g., HAVING" />
          </div>
        `;
      }
    }

    renderDynamicFields();
    typeSel.addEventListener('change', renderDynamicFields);

    document.getElementById('add-q-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = typeSel.value;
      let options = [];
      let correctAnswer = '';

      if (t === 'mcq') {
        const inputs = [...document.querySelectorAll('.aq-opt-input')];
        options = inputs.map((el) => el.value.trim()).filter(Boolean);
        const idx = Number(document.querySelector('input[name="aq_correct_idx"]:checked').value);
        correctAnswer = (inputs[idx]?.value || '').trim();
        if (!correctAnswer) {
          showToast('Please fill in the selected correct option', 'error');
          return;
        }
      } else if (t === 'tf') {
        options = ['True', 'False'];
        correctAnswer = document.getElementById('aq-tf-ans').value;
      } else {
        correctAnswer = document.getElementById('aq-short-ans').value.trim();
      }

      try {
        await apiFetch(`/api/faculty/quizzes/${quizId}/questions`, {
          method: 'POST',
          body: {
            type: t,
            prompt: document.getElementById('aq-prompt').value,
            options,
            correct_answer: correctAnswer,
            marks: Number(document.getElementById('aq-marks').value),
            explanation: document.getElementById('aq-exp').value,
            in_bank: document.getElementById('aq-bank').checked
          }
        });
        showToast('Question added!', 'success');
        renderQuizBuilder(quizId);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('back-to-faculty').addEventListener('click', () => renderOverview());
    document.getElementById('view-sub-from-builder').addEventListener('click', () => renderQuizSubmissions(quizId));

    const pubBtn = document.getElementById('publish-now-btn');
    if (pubBtn) {
      pubBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/faculty/quizzes/${quizId}`, { method: 'PATCH', body: { status: 'published' } });
          showToast('Quiz is now LIVE for students!', 'success');
          renderQuizBuilder(quizId);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    const closeBtn = document.getElementById('close-now-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', async () => {
        await apiFetch(`/api/faculty/quizzes/${quizId}`, { method: 'PATCH', body: { status: 'closed' } });
        showToast('Quiz closed', 'info');
        renderQuizBuilder(quizId);
      });
    }

    content.querySelectorAll('.del-q-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/faculty/questions/${b.dataset.id}`, { method: 'DELETE' });
        showToast('Question removed', 'info');
        renderQuizBuilder(quizId);
      });
    });

    document.getElementById('pick-from-bank-btn').addEventListener('click', () => openBankPickerModal(quizId));
    document.getElementById('bulk-import-btn').addEventListener('click', () => openBulkImportModal(quizId));
  }

  async function openBankPickerModal(quizId) {
    const res = await apiFetch('/api/faculty/question-bank');
    const items = res.questions || [];
    openModal({
      title: 'Import from Subject Question Bank',
      html: items.length === 0 ? `<div class="empty-state">No questions in bank yet.</div>` : `
        <form id="bank-pick-form">
          <div style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto;margin-bottom:14px;">
            ${items.map((q) => `
              <label class="notice-item" style="display:flex;gap:10px;align-items:flex-start;cursor:pointer;">
                <input type="checkbox" name="bank_qid" value="${q.id}" style="margin-top:4px;" />
                <div>
                  <div class="small"><strong>${escapeHtml(q.subject_code || 'GEN')}</strong> • ${q.type.toUpperCase()} • ${q.marks} pts</div>
                  <div>${escapeHtml(q.prompt)}</div>
                </div>
              </label>
            `).join('')}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Add Selected Questions to Quiz</button>
        </form>
      `,
      onMount({ close }) {
        const form = document.getElementById('bank-pick-form');
        if (!form) return;
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ids = [...form.querySelectorAll('input[name="bank_qid"]:checked')].map((c) => Number(c.value));
          try {
            const out = await apiFetch(`/api/faculty/quizzes/${quizId}/questions/from-bank`, {
              method: 'POST',
              body: { question_ids: ids }
            });
            close();
            showToast(`Added ${out.added} question(s) from bank!`, 'success');
            renderQuizBuilder(quizId);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });
  }

  function openBulkImportModal(quizId) {
    const sample = JSON.stringify([
      {
        type: 'mcq',
        prompt: 'Which protocol operates at the Transport Layer and guarantees reliable delivery?',
        options: ['UDP', 'TCP', 'IP', 'ARP'],
        correct_answer: 'TCP',
        marks: 2,
        explanation: 'TCP uses acknowledgments and sequence numbers for reliable delivery.'
      }
    ], null, 2);

    openModal({
      title: 'Bulk Import Questions (JSON)',
      html: `
        <form id="bulk-json-form">
          <p class="small muted" style="margin-bottom:10px;">Paste a JSON array of questions. Supports <code>mcq</code>, <code>tf</code>, and <code>short</code>.</p>
          <div class="form-group">
            <textarea id="bulk-json-text" class="mono small" style="min-height:220px;">${escapeHtml(sample)}</textarea>
          </div>
          <button type="submit" class="btn btn-primary btn-block">Import Questions</button>
        </form>
      `,
      onMount({ close }) {
        document.getElementById('bulk-json-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const parsed = JSON.parse(document.getElementById('bulk-json-text').value);
            const res = await apiFetch(`/api/faculty/quizzes/${quizId}/questions`, {
              method: 'POST',
              body: { questions: parsed }
            });
            close();
            showToast(`Imported ${res.count} question(s)!`, 'success');
            renderQuizBuilder(quizId);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });
  }

  async function renderQuizSubmissions(quizId) {
    const content = document.getElementById('page-content');
    content.innerHTML = `<div class="card">Loading submissions...</div>`;
    const { quiz, attempts } = await apiFetch(`/api/faculty/quizzes/${quizId}/attempts`);
    setHeader(`Submissions: ${quiz.title}`, `${attempts.length} student attempt(s) recorded`);

    content.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <button type="button" class="btn btn-secondary btn-sm" id="back-sub-btn">← Back to Quizzes</button>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="go-builder-btn">Edit Questions</button>
          <a href="/api/faculty/quizzes/${quizId}/export.csv" class="btn btn-primary btn-sm">⬇ Export CSV Gradebook</a>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Student Gradebook (${attempts.length})</h2>
        </div>
        ${attempts.length === 0 ? `<div class="empty-state">No student submissions yet for this quiz.</div>` : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student Name</th>
                  <th>Score</th>
                  <th>Percentage</th>
                  <th>Outcome</th>
                  <th>Time Spent</th>
                  <th>Proctor Flags</th>
                  <th>Inspect / Grade</th>
                </tr>
              </thead>
              <tbody>
                ${attempts.map((a) => `
                  <tr>
                    <td class="mono">${escapeHtml(a.roll_no || '—')}</td>
                    <td>
                      <strong>${escapeHtml(a.student_name)}</strong>
                      <div class="small muted">${escapeHtml(a.department_code || '')} • ${escapeHtml(a.student_email)}</div>
                    </td>
                    <td class="mono">${a.score} / ${a.max_score}</td>
                    <td class="mono"><strong>${a.percentage}%</strong></td>
                    <td>${a.passed ? '<span class="badge badge-green">PASS</span>' : '<span class="badge badge-red">FAIL</span>'}</td>
                    <td class="mono small">${formatDuration(a.time_spent_seconds)}</td>
                    <td>${a.tab_switches >= 2 ? `<span class="badge badge-red">⚠ ${a.tab_switches} switches</span>` : a.tab_switches === 1 ? '<span class="badge badge-amber">1 switch</span>' : '<span class="badge badge-green">Clean</span>'}</td>
                    <td>
                      <button type="button" class="btn btn-secondary btn-sm inspect-att-btn" data-id="${a.id}">Inspect &amp; Grade</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;

    document.getElementById('back-sub-btn').addEventListener('click', () => renderOverview());
    document.getElementById('go-builder-btn').addEventListener('click', () => renderQuizBuilder(quizId));
    content.querySelectorAll('.inspect-att-btn').forEach((b) => {
      b.addEventListener('click', () => openInspectAttemptModal(Number(b.dataset.id), quizId));
    });
  }

  async function openInspectAttemptModal(attemptId, quizId) {
    const { attempt, answers } = await apiFetch(`/api/faculty/attempts/${attemptId}`);
    openModal({
      title: `Grade Sheet: ${attempt.student_name} (${attempt.roll_no || ''})`,
      html: `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;padding:10px 14px;background:var(--surface-muted);border-radius:8px;">
          <span>Score: <strong class="mono">${attempt.score} / ${attempt.max_score} (${attempt.percentage}%)</strong></span>
          <span>Tab Switches: <strong>${attempt.tab_switches}</strong></span>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${answers.map((a, idx) => `
            <div class="notice-item">
              <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                <strong>Q${idx + 1}. ${escapeHtml(a.prompt)}</strong>
                <span class="badge ${a.is_correct ? 'badge-green' : 'badge-red'}">${a.marks_awarded} / ${a.max_marks}</span>
              </div>
              <div class="small">Student Answer: <strong>${escapeHtml(a.selected_answer || 'Unanswered')}</strong></div>
              <div class="small muted" style="margin-bottom:8px;">Key: ${escapeHtml(a.correct_answer)}</div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <input type="number" step="0.25" class="override-marks" data-ans="${a.id}" value="${a.marks_awarded}" style="width:95px;" />
                <input type="text" class="override-note" data-ans="${a.id}" value="${escapeHtml(a.faculty_feedback || '')}" placeholder="Optional feedback..." style="flex:1;min-width:160px;" />
                <button type="button" class="btn btn-primary btn-sm save-override-btn" data-ans="${a.id}">Save Grade</button>
              </div>
            </div>
          `).join('')}
        </div>
      `,
      onMount({ body }) {
        body.querySelectorAll('.save-override-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const ansId = btn.dataset.ans;
            const marks = Number(body.querySelector(`.override-marks[data-ans="${ansId}"]`).value);
            const feedback = body.querySelector(`.override-note[data-ans="${ansId}"]`).value;
            try {
              const updated = await apiFetch(`/api/faculty/attempts/${attemptId}/answers/${ansId}`, {
                method: 'PATCH',
                body: { marks_awarded: marks, faculty_feedback: feedback }
              });
              showToast(`Updated! New attempt score: ${updated.percentage}%`, 'success');
              renderQuizSubmissions(quizId);
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      }
    });
  }

  async function renderQuestionBank() {
    setHeader('Subject Question Bank', 'Curate reusable questions across quizzes and semesters');
    const content = document.getElementById('page-content');
    const [bankRes, subjRes] = await Promise.all([
      apiFetch('/api/faculty/question-bank'),
      apiFetch('/api/subjects')
    ]);
    const questions = bankRes.questions || [];
    const subjects = subjRes.subjects || [];

    content.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Saved Bank Questions (${questions.length})</h2>
          <button type="button" class="btn btn-primary btn-sm" id="add-bank-q-btn">+ Add Bank Item</button>
        </div>
        ${questions.length === 0 ? `<div class="empty-state">No question bank items yet.</div>` : `
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${questions.map((q) => `
              <div class="notice-item">
                <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                  <div>
                    <span class="badge badge-blue">${escapeHtml(q.subject_code || 'GEN')}</span>
                    <span class="badge badge-slate">${q.type.toUpperCase()}</span>
                    <span class="badge badge-slate">${q.marks} pts</span>
                  </div>
                  <span class="small muted">By ${escapeHtml(q.author_name)}</span>
                </div>
                <strong>${escapeHtml(q.prompt)}</strong>
                <div class="small" style="color:var(--success);margin-top:4px;">Answer: ${escapeHtml(q.correct_answer)}</div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;

    document.getElementById('add-bank-q-btn').addEventListener('click', () => {
      openModal({
        title: 'Add Question to Bank',
        html: `
          <form id="new-bank-form">
            <div class="form-row">
              <div class="form-group">
                <label>Subject</label>
                <select id="nb-subj">
                  ${subjects.map((s) => `<option value="${s.id}">${escapeHtml(s.code)} — ${escapeHtml(s.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Type</label>
                <select id="nb-type">
                  <option value="mcq">MCQ</option>
                  <option value="tf">True / False</option>
                  <option value="short">Short Answer</option>
                </select>
              </div>
            </div>
            <div class="form-group">
              <label>Prompt</label>
              <textarea id="nb-prompt" required></textarea>
            </div>
            <div class="form-group">
              <label>Options (comma-separated for MCQ)</label>
              <input type="text" id="nb-opts" placeholder="Option A, Option B, Option C, Option D" />
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>Correct Answer</label>
                <input type="text" id="nb-correct" required placeholder="Exact matching option or True/False" />
              </div>
              <div class="form-group">
                <label>Marks</label>
                <input type="number" id="nb-marks" value="2" min="0.5" step="0.5" />
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-block">Save to Bank</button>
          </form>
        `,
        onMount({ close }) {
          document.getElementById('new-bank-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
              const rawOpts = document.getElementById('nb-opts').value;
              await apiFetch('/api/faculty/question-bank', {
                method: 'POST',
                body: {
                  subject_id: Number(document.getElementById('nb-subj').value),
                  type: document.getElementById('nb-type').value,
                  prompt: document.getElementById('nb-prompt').value,
                  options: rawOpts ? rawOpts.split(',').map((s) => s.trim()).filter(Boolean) : [],
                  correct_answer: document.getElementById('nb-correct').value,
                  marks: Number(document.getElementById('nb-marks').value)
                }
              });
              close();
              showToast('Added to Question Bank!', 'success');
              renderQuestionBank();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        }
      });
    });
  }

  async function renderAnnouncementsTab() {
    setHeader('Student Notices', `Post quiz reminders & updates for ${user.department_code || 'your department'}`);
    const content = document.getElementById('page-content');
    const { announcements } = await apiFetch('/api/announcements');

    content.innerHTML = `
      <div class="two-col">
        <div class="card">
          <div class="card-header"><h2 class="card-title">Recent Announcements</h2></div>
          <div class="notice-list">
            ${announcements.map((a) => `
              <div class="notice-item ${a.pinned ? 'pinned' : ''}">
                <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                  <strong>${a.pinned ? '📌 ' : ''}${escapeHtml(a.title)}</strong>
                  <span class="badge badge-slate">${escapeHtml(a.department_code || 'College-Wide')}</span>
                </div>
                <p class="small muted">${escapeHtml(a.body)}</p>
                <div class="small" style="color:var(--text-light);margin-top:4px;">${escapeHtml(a.author_name)} (${escapeHtml(a.author_role)})</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">Post Department Notice</h2></div>
          <form id="fac-notice-form">
            <div class="form-group">
              <label>Title</label>
              <input type="text" id="fn-title" required placeholder="e.g., Lab Quiz Schedule Update" />
            </div>
            <div class="form-group">
              <label>Message to Students</label>
              <textarea id="fn-body" required placeholder="Share syllabus coverage, timing, or guidelines..."></textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-block">Publish Notice</button>
          </form>
        </div>
      </div>
    `;

    document.getElementById('fac-notice-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/faculty/announcements', {
          method: 'POST',
          body: {
            title: document.getElementById('fn-title').value,
            body: document.getElementById('fn-body').value
          }
        });
        showToast('Notice posted to students!', 'success');
        renderAnnouncementsTab();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  return { renderTab };
}
