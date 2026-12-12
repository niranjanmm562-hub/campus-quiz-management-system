import {
  apiFetch,
  escapeHtml,
  formatCountdown,
  formatDuration,
  openModal,
  showToast
} from '../api.js';
import { renderHorizontalBarChart } from '../charts.js';

export function createStudentController({ user, setHeader }) {
  let activeCleanup = null;

  async function renderDashboard(subTab = 'overview') {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const content = document.getElementById('page-content');
    content.innerHTML = `<div class="card">Loading your academic dashboard...</div>`;

    const [dash, annRes] = await Promise.all([
      apiFetch('/api/student/dashboard'),
      apiFetch('/api/announcements')
    ]);

    const { stats, quizzes, history, subjectBreakdown } = dash;
    const announcements = annRes.announcements || [];

    if (subTab === 'results') {
      setHeader('My Quiz Results', 'Review past scores, grades, and question-by-question explanations');
      content.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Completed Assessments (${history.length})</h2>
          </div>
          ${history.length === 0 ? `<div class="empty-state">You haven't submitted any quizzes yet.</div>` : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Quiz &amp; Subject</th>
                    <th>Score</th>
                    <th>Percentage</th>
                    <th>Result</th>
                    <th>Time</th>
                    <th>Proctor</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${history.map((h) => `
                    <tr>
                      <td>
                        <strong>${escapeHtml(h.quiz_title)}</strong>
                        <div class="small muted">${escapeHtml(h.subject_code || 'GEN')} • ${escapeHtml(h.subject_name || 'General')}</div>
                      </td>
                      <td class="mono"><strong>${h.score}</strong> / ${h.max_score}</td>
                      <td class="mono">${h.percentage}%</td>
                      <td>${h.passed ? '<span class="badge badge-green">PASS</span>' : '<span class="badge badge-red">FAIL</span>'}</td>
                      <td class="mono small">${formatDuration(h.time_spent_seconds)}</td>
                      <td>${h.tab_switches > 0 ? `<span class="badge badge-amber">${h.tab_switches} tab switches</span>` : '<span class="badge badge-green">Clean</span>'}</td>
                      <td>
                        <div style="display:flex;gap:6px;">
                          <button type="button" class="btn btn-secondary btn-sm review-attempt-btn" data-id="${h.id}">Review</button>
                          <button type="button" class="btn btn-ghost btn-sm leaderboard-btn" data-quiz="${h.quiz_id}">Rank</button>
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
      bindResultButtons();
      return;
    }

    setHeader(
      `Welcome, ${user.name.split(' ')[0]}`,
      `${user.department_code || 'College'} • Semester ${user.semester || '-'} • Roll No: ${user.roll_no || 'N/A'}`
    );

    content.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Available Quizzes</div>
          <div class="kpi-value">${stats.available_count}</div>
          <div class="kpi-sub">Active for your semester</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Quizzes Taken</div>
          <div class="kpi-value">${stats.quizzes_taken}</div>
          <div class="kpi-sub">Submitted assessments</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Average Score</div>
          <div class="kpi-value">${stats.avg_percentage}%</div>
          <div class="kpi-sub">Best score: ${stats.best_percentage}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pass Rate</div>
          <div class="kpi-value">${stats.pass_rate}%</div>
          <div class="kpi-sub">Across completed quizzes</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Live &amp; Upcoming Quizzes</h2>
            <p class="small muted">Targeted to ${escapeHtml(user.department_code || 'All Departments')} • Semester ${user.semester || 'All'}</p>
          </div>
        </div>
        ${quizzes.length === 0 ? `<div class="empty-state">No active quizzes right now. Check back soon!</div>` : `
          <div class="quiz-grid">
            ${quizzes.map((q) => {
              const attemptsLeft = Math.max(0, q.max_attempts - q.attempts_used);
              const canTake = q.in_progress_attempt_id || attemptsLeft > 0;
              return `
                <div class="quiz-card">
                  <div>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                      <span class="badge badge-blue">${escapeHtml(q.subject_code || 'COLLEGE-WIDE')}</span>
                      ${q.in_progress_attempt_id
                        ? '<span class="badge badge-amber">In Progress</span>'
                        : attemptsLeft > 0
                          ? '<span class="badge badge-green">Open</span>'
                          : '<span class="badge badge-slate">Completed</span>'}
                    </div>
                    <h3 style="font-size:1rem;margin-bottom:5px;">${escapeHtml(q.title)}</h3>
                    <p class="small muted" style="margin-bottom:10px;">${escapeHtml(q.description || 'Assessment by ' + q.faculty_name)}</p>
                    <div class="quiz-meta-row">
                      <span>⏱ ${q.duration_minutes} mins</span>
                      <span>❓ ${q.question_count} Qs (${q.total_marks} pts)</span>
                      <span>🎯 Pass: ${q.passing_percent}%</span>
                      ${q.negative_marking > 0 ? `<span style="color:var(--danger);">⚠ -${q.negative_marking} negative</span>` : ''}
                    </div>
                  </div>
                  <div>
                    <div class="small muted" style="margin-bottom:10px;display:flex;justify-content:space-between;">
                      <span>Attempts: ${q.attempts_used} / ${q.max_attempts}</span>
                      ${q.best_percentage !== null ? `<strong>Best: ${q.best_percentage}%</strong>` : ''}
                    </div>
                    <div style="display:flex;gap:8px;">
                      ${canTake ? `
                        <button type="button" class="btn btn-primary btn-sm start-quiz-btn" style="flex:1;" data-id="${q.id}">
                          ${q.in_progress_attempt_id ? 'Resume Quiz' : 'Start Quiz'}
                        </button>
                      ` : `
                        <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" disabled>Max Attempts Used</button>
                      `}
                      <button type="button" class="btn btn-secondary btn-sm leaderboard-btn" data-quiz="${q.id}">Leaderboard</button>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>

      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Subject-Wise Performance</h2>
          </div>
          ${renderHorizontalBarChart(
            subjectBreakdown.map((s) => ({
              label: `${s.subject_code} — ${s.subject_name}`,
              value: s.avg_percentage,
              sub: `${s.attempts_count} quiz${s.attempts_count > 1 ? 'zes' : ''}`
            })),
            { emptyText: 'Complete a quiz to unlock subject analytics.' }
          )}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Campus &amp; Department Notices</h2>
          </div>
          <div class="notice-list">
            ${announcements.length === 0 ? `<div class="empty-state small">No announcements yet.</div>` : announcements.slice(0, 5).map((a) => `
              <div class="notice-item ${a.pinned ? 'pinned' : ''}">
                <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                  <strong style="font-size:0.9rem;">${a.pinned ? '📌 ' : ''}${escapeHtml(a.title)}</strong>
                  <span class="badge badge-slate">${escapeHtml(a.department_code || 'ALL')}</span>
                </div>
                <p class="small muted">${escapeHtml(a.body)}</p>
                <div class="small" style="color:var(--text-light);margin-top:4px;">By ${escapeHtml(a.author_name)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    content.querySelectorAll('.start-quiz-btn').forEach((btn) => {
      btn.addEventListener('click', () => launchQuizRunner(Number(btn.dataset.id)));
    });
    bindResultButtons();
  }

  function bindResultButtons() {
    const content = document.getElementById('page-content');
    content.querySelectorAll('.review-attempt-btn').forEach((btn) => {
      btn.addEventListener('click', () => showAttemptReviewModal(Number(btn.dataset.id)));
    });
    content.querySelectorAll('.leaderboard-btn').forEach((btn) => {
      btn.addEventListener('click', () => showLeaderboardModal(Number(btn.dataset.quiz)));
    });
  }

  async function launchQuizRunner(quizId) {
    try {
      const payload = await apiFetch(`/api/student/quizzes/${quizId}/start`, { method: 'POST' });
      renderLiveQuiz(payload);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderLiveQuiz({ attempt, quiz, questions }) {
    if (activeCleanup) activeCleanup();

    setHeader(quiz.title, `${quiz.subject_code || 'Assessment'} • Passing threshold: ${quiz.passing_percent}%`);
    const content = document.getElementById('page-content');

    let currentIdx = 0;
    let remainingSec = attempt.remaining_seconds;
    let tabSwitches = attempt.tab_switches || 0;
    const answers = {};
    const flagged = new Set();
    const startTs = Date.now();
    let submitted = false;

    const timerInterval = setInterval(() => {
      remainingSec -= 1;
      const timerEl = document.getElementById('quiz-timer-pill');
      if (timerEl) {
        timerEl.textContent = formatCountdown(remainingSec);
        if (remainingSec <= 60) timerEl.classList.add('urgent');
      }
      if (remainingSec <= 0 && !submitted) {
        submitNow(true);
      }
    }, 1000);

    const onVisibilityChange = async () => {
      if (document.hidden && !submitted) {
        try {
          const res = await apiFetch(`/api/student/attempts/${attempt.id}/tab-switch`, { method: 'POST' });
          tabSwitches = res.tab_switches;
          const badge = document.getElementById('proctor-tab-badge');
          if (badge) badge.textContent = `Tab Switches: ${tabSwitches}`;
          showToast(`Warning: Tab switch #${tabSwitches} recorded by proctoring monitor.`, 'warning');
        } catch {
          // ignore if attempt closed
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    activeCleanup = () => {
      clearInterval(timerInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };

    async function submitNow(auto = false) {
      if (submitted) return;
      if (!auto) {
        const unanswered = questions.filter((q) => !answers[q.id] || !String(answers[q.id]).trim()).length;
        if (unanswered > 0 && !confirm(`You still have ${unanswered} unanswered question(s). Submit quiz anyway?`)) {
          return;
        }
      }
      submitted = true;
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }

      const spent = Math.max(1, Math.round((Date.now() - startTs) / 1000));
      try {
        const result = await apiFetch(`/api/student/attempts/${attempt.id}/submit`, {
          method: 'POST',
          body: { answers, time_spent_seconds: spent }
        });
        showToast(
          result.passed
            ? `Quiz submitted! You scored ${result.percentage}% (PASS)`
            : `Quiz submitted. Score: ${result.percentage}%`,
          result.passed ? 'success' : 'warning'
        );
        await renderDashboard('results');
        if (result.show_results_immediately) {
          showAttemptReviewModal(attempt.id);
        }
      } catch (err) {
        submitted = false;
        showToast(err.message, 'error');
      }
    }

    function drawQuestion() {
      const q = questions[currentIdx];
      const currentVal = answers[q.id] || '';
      const isFlagged = flagged.has(q.id);
      const answeredCount = questions.filter((item) => answers[item.id] && String(answers[item.id]).trim()).length;

      content.innerHTML = `
        <div class="runner-header">
          <div>
            <div class="small" style="color:#94a3b8;">Question ${currentIdx + 1} of ${questions.length} • ${q.marks} mark(s)</div>
            <strong>${escapeHtml(quiz.title)}</strong>
          </div>
          <div style="display:flex;align-items:center;gap:12px;">
            <span class="badge ${tabSwitches > 0 ? 'badge-red' : 'badge-slate'}" id="proctor-tab-badge">Tab Switches: ${tabSwitches}</span>
            <div class="timer-pill ${remainingSec <= 60 ? 'urgent' : ''}" id="quiz-timer-pill">${formatCountdown(remainingSec)}</div>
          </div>
        </div>

        <div class="quiz-runner-shell">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <span class="badge badge-blue">${q.type === 'mcq' ? 'Multiple Choice' : q.type === 'tf' ? 'True / False' : 'Short Answer'}</span>
              <button type="button" class="btn btn-secondary btn-sm" id="flag-q-btn">
                ${isFlagged ? '⚑ Flagged for Review' : '⚐ Flag for Review'}
              </button>
            </div>
            <h2 style="font-size:1.12rem;line-height:1.45;margin-bottom:8px;">${escapeHtml(q.prompt)}</h2>
            ${quiz.negative_marking > 0 ? `<p class="small" style="color:var(--danger);">Wrong answer penalty: -${quiz.negative_marking} marks</p>` : ''}

            ${q.type === 'short' ? `
              <div class="form-group" style="margin-top:16px;">
                <label for="short-answer-input">Your Answer</label>
                <input type="text" id="short-answer-input" value="${escapeHtml(currentVal)}" placeholder="Type your concise answer here..." autocomplete="off" />
              </div>
            ` : `
              <div class="option-list">
                ${q.options.map((opt, idx) => {
                  const selected = currentVal === opt;
                  return `
                    <label class="option-card ${selected ? 'selected' : ''}">
                      <input type="radio" name="q_opt" value="${escapeHtml(opt)}" ${selected ? 'checked' : ''} />
                      <span><strong>${String.fromCharCode(65 + idx)}.</strong> ${escapeHtml(opt)}</span>
                    </label>
                  `;
                }).join('')}
              </div>
            `}

            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:22px;padding-top:16px;border-top:1px solid var(--border);">
              <button type="button" class="btn btn-secondary" id="prev-q-btn" ${currentIdx === 0 ? 'disabled' : ''}>← Previous</button>
              <div style="display:flex;gap:8px;">
                <button type="button" class="btn btn-ghost btn-sm" id="clear-q-btn">Clear Choice</button>
                ${currentIdx < questions.length - 1 ? `
                  <button type="button" class="btn btn-primary" id="next-q-btn">Next →</button>
                ` : `
                  <button type="button" class="btn btn-success" id="finish-q-btn">Submit Assessment</button>
                `}
              </div>
            </div>
          </div>

          <div class="card">
            <h3 class="card-title" style="margin-bottom:6px;">Question Palette</h3>
            <p class="small muted" style="margin-bottom:14px;">${answeredCount} of ${questions.length} answered</p>
            <div class="palette-grid">
              ${questions.map((item, idx) => {
                const cls = [
                  'palette-btn',
                  idx === currentIdx ? 'current' : '',
                  answers[item.id] && String(answers[item.id]).trim() ? 'answered' : '',
                  flagged.has(item.id) ? 'flagged' : ''
                ].filter(Boolean).join(' ');
                return `<button type="button" class="${cls}" data-idx="${idx}">${idx + 1}</button>`;
              }).join('')}
            </div>
            <div style="margin-top:16px;font-size:0.78rem;color:var(--text-muted);display:flex;flex-direction:column;gap:4px;">
              <span>🟩 Answered • 🟨 Flagged • ⬜ Unanswered</span>
            </div>
            <button type="button" class="btn btn-success btn-block" style="margin-top:18px;" id="sidebar-submit-btn">
              Submit Final Quiz
            </button>
          </div>
        </div>
      `;

      if (q.type === 'short') {
        const input = document.getElementById('short-answer-input');
        input.addEventListener('input', () => {
          answers[q.id] = input.value;
        });
      } else {
        content.querySelectorAll('input[name="q_opt"]').forEach((radio) => {
          radio.addEventListener('change', () => {
            answers[q.id] = radio.value;
            drawQuestion();
          });
        });
      }

      document.getElementById('flag-q-btn').addEventListener('click', () => {
        if (flagged.has(q.id)) flagged.delete(q.id);
        else flagged.add(q.id);
        drawQuestion();
      });

      document.getElementById('clear-q-btn').addEventListener('click', () => {
        delete answers[q.id];
        drawQuestion();
      });

      document.getElementById('prev-q-btn').addEventListener('click', () => {
        if (currentIdx > 0) {
          currentIdx -= 1;
          drawQuestion();
        }
      });

      const nextBtn = document.getElementById('next-q-btn');
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          currentIdx += 1;
          drawQuestion();
        });
      }

      const finishBtn = document.getElementById('finish-q-btn');
      if (finishBtn) finishBtn.addEventListener('click', () => submitNow(false));
      document.getElementById('sidebar-submit-btn').addEventListener('click', () => submitNow(false));

      content.querySelectorAll('.palette-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentIdx = Number(btn.dataset.idx);
          drawQuestion();
        });
      });
    }

    drawQuestion();
  }

  async function showAttemptReviewModal(attemptId) {
    try {
      const { attempt, canViewReview, answers } = await apiFetch(`/api/student/attempts/${attemptId}`);
      openModal({
        title: `Scorecard: ${attempt.quiz_title}`,
        html: `
          <div class="kpi-grid" style="margin-bottom:18px;">
            <div class="kpi-card">
              <div class="kpi-label">Final Score</div>
              <div class="kpi-value">${attempt.score} / ${attempt.max_score}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Percentage</div>
              <div class="kpi-value">${attempt.percentage}%</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Outcome</div>
              <div class="kpi-value" style="font-size:1.3rem;">${attempt.passed ? '✅ PASS' : '❌ FAIL'}</div>
            </div>
          </div>

          ${!canViewReview ? `
            <div class="notice-item">Detailed answer review will unlock after the faculty closes this assessment window.</div>
          ` : `
            <div style="display:flex;flex-direction:column;gap:12px;">
              ${answers.map((a, i) => `
                <div class="notice-item" style="background:${a.is_correct ? 'var(--success-soft)' : 'var(--danger-soft)'};border-color:${a.is_correct ? '#a7f3d0' : '#fecaca'};">
                  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;">
                    <strong>Q${i + 1}. ${escapeHtml(a.prompt)}</strong>
                    <span class="mono small"><strong>${a.marks_awarded}</strong> / ${a.marks}</span>
                  </div>
                  <div class="small">Your Answer: <strong>${escapeHtml(a.selected_answer || 'Unanswered')}</strong></div>
                  <div class="small">Correct Answer: <strong>${escapeHtml(a.correct_answer)}</strong></div>
                  ${a.explanation ? `<div class="small muted" style="margin-top:4px;">💡 ${escapeHtml(a.explanation)}</div>` : ''}
                  ${a.faculty_feedback ? `<div class="small" style="margin-top:4px;color:var(--primary);">Faculty Note: ${escapeHtml(a.faculty_feedback)}</div>` : ''}
                </div>
              `).join('')}
            </div>
          `}
        `
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function showLeaderboardModal(quizId) {
    try {
      const { quiz, leaderboard } = await apiFetch(`/api/student/quizzes/${quizId}/leaderboard`);
      openModal({
        title: `Class Leaderboard — ${quiz.title}`,
        html: leaderboard.length === 0 ? `<div class="empty-state">No submissions recorded yet.</div>` : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Student</th>
                  <th>Dept</th>
                  <th>Best Score</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                ${leaderboard.map((r) => `
                  <tr style="${r.is_me ? 'background:var(--primary-soft);font-weight:600;' : ''}">
                    <td class="mono">#${r.rank}</td>
                    <td>${escapeHtml(r.student_name)} ${r.is_me ? '<span class="badge badge-blue">You</span>' : ''}</td>
                    <td>${escapeHtml(r.department_code || '-')}</td>
                    <td class="mono">${r.best_percentage}% (${r.best_score}/${r.max_score})</td>
                    <td class="mono small">${formatDuration(r.best_time_seconds)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  return {
    renderTab(tab) {
      return renderDashboard(tab);
    },
    cleanup() {
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }
    }
  };
}
