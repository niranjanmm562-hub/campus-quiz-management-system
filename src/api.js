import {
  buildClearSessionCookie,
  buildSessionCookie,
  hashPassword,
  parseCookies,
  SESSION_COOKIE,
  signSessionToken,
  verifyPassword,
  verifySessionToken
} from './auth.js';
import { logAudit } from './db.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > 2 * 1024 * 1024) {
      throw new HttpError(413, 'Request payload too large');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON payload');
  }
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(body);
}

function sendCsv(res, filename, csvContent) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store'
  });
  res.end(csvContent);
}

function csvEscape(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeUser(row) {
  if (!row) return null;
  const { password_hash, ...rest } = row;
  return rest;
}

function getAuthenticatedUser(req, db) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  const session = verifySessionToken(token);
  if (!session || !session.userId) return null;

  const user = db.prepare(
    `SELECT u.*, d.code AS department_code, d.name AS department_name
     FROM users u
     LEFT JOIN departments d ON u.department_id = d.id
     WHERE u.id = ?`
  ).get(session.userId);

  if (!user || user.status !== 'active') return null;
  return sanitizeUser(user);
}

function requireAuth(req, db) {
  const user = getAuthenticatedUser(req, db);
  if (!user) throw new HttpError(401, 'Authentication required');
  return user;
}

function requireRole(user, ...roles) {
  if (!roles.includes(user.role)) {
    throw new HttpError(403, `Access restricted to: ${roles.join(', ')}`);
  }
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function recalculateAttemptScore(db, attemptId) {
  const attempt = db.prepare(
    `SELECT a.*, q.passing_percent
     FROM attempts a
     JOIN quizzes q ON a.quiz_id = q.id
     WHERE a.id = ?`
  ).get(attemptId);
  if (!attempt) return null;

  const sumRow = db.prepare(
    `SELECT COALESCE(SUM(marks_awarded), 0) AS total_awarded
     FROM attempt_answers
     WHERE attempt_id = ?`
  ).get(attemptId);

  const score = Math.max(0, Math.round(sumRow.total_awarded * 100) / 100);
  const maxScore = attempt.max_score || 1;
  const pct = Math.round((score / maxScore) * 1000) / 10;
  const passed = pct >= attempt.passing_percent ? 1 : 0;

  db.prepare(
    `UPDATE attempts SET score = ?, percentage = ?, passed = ? WHERE id = ?`
  ).run(score, pct, passed, attemptId);

  return { score, max_score: maxScore, percentage: pct, passed };
}

export async function handleApiRequest(req, res, db, url) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  try {
    // ---------------------------------------------------------
    // HEALTH & PUBLIC METADATA
    // ---------------------------------------------------------
    if (method === 'GET' && pathname === '/api/health') {
      const counts = db.prepare('SELECT COUNT(*) AS users FROM users').get();
      return sendJson(res, 200, { ok: true, users: counts.users });
    }

    if (method === 'GET' && pathname === '/api/meta/departments') {
      const departments = db.prepare(
        `SELECT id, code, name, head_name FROM departments ORDER BY name ASC`
      ).all();
      return sendJson(res, 200, { departments });
    }

    // ---------------------------------------------------------
    // AUTHENTICATION
    // ---------------------------------------------------------
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!email || !password) {
        throw new HttpError(400, 'Email and password are required');
      }

      const user = db.prepare(
        `SELECT u.*, d.code AS department_code, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE LOWER(u.email) = ?`
      ).get(email);

      if (!user || !verifyPassword(password, user.password_hash)) {
        throw new HttpError(401, 'Invalid email or password');
      }

      if (user.status === 'pending') {
        throw new HttpError(403, 'Account is pending Principal approval');
      }
      if (user.status === 'suspended') {
        throw new HttpError(403, 'Account has been suspended. Contact the Principal.');
      }

      const token = signSessionToken({ userId: user.id, role: user.role });
      logAudit(db, user.id, 'USER_LOGIN', 'user', user.id, `${user.role} logged in`);
      return sendJson(res, 200, { user: sanitizeUser(user) }, { 'Set-Cookie': buildSessionCookie(token) });
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const role = body.role === 'faculty' ? 'faculty' : 'student';
      const departmentId = body.department_id ? Number(body.department_id) : null;
      const rollNo = String(body.roll_no || '').trim() || null;
      const semester = body.semester ? Number(body.semester) : null;

      if (!name || !email || password.length < 6) {
        throw new HttpError(400, 'Name, valid email, and password (min 6 chars) are required');
      }
      if (!departmentId) {
        throw new HttpError(400, 'Please select a department');
      }
      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
      if (existing) {
        throw new HttpError(409, 'An account with this email already exists');
      }

      const status = role === 'faculty' ? 'pending' : 'active';
      const passwordHash = hashPassword(password);
      const result = db.prepare(
        `INSERT INTO users (name, email, password_hash, role, department_id, roll_no, semester, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(name, email, passwordHash, role, departmentId, rollNo, role === 'student' ? (semester || 1) : null, status);

      const newUserId = Number(result.lastInsertRowid);
      logAudit(db, newUserId, 'USER_REGISTERED', 'user', newUserId, `Registered as ${role} (${status})`);

      if (status === 'pending') {
        return sendJson(res, 201, {
          pendingApproval: true,
          message: 'Faculty registration submitted! Please wait for Principal approval before signing in.'
        });
      }

      const user = db.prepare(
        `SELECT u.*, d.code AS department_code, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE u.id = ?`
      ).get(newUserId);

      const token = signSessionToken({ userId: user.id, role: user.role });
      return sendJson(res, 201, { user: sanitizeUser(user) }, { 'Set-Cookie': buildSessionCookie(token) });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const user = getAuthenticatedUser(req, db);
      if (user) {
        logAudit(db, user.id, 'USER_LOGOUT', 'user', user.id, 'Signed out');
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearSessionCookie() });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = requireAuth(req, db);
      return sendJson(res, 200, { user });
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const user = requireAuth(req, db);
      const body = await readJsonBody(req);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');

      if (newPassword.length < 6) {
        throw new HttpError(400, 'New password must be at least 6 characters');
      }
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
      if (!verifyPassword(currentPassword, row.password_hash)) {
        throw new HttpError(400, 'Current password is incorrect');
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
      logAudit(db, user.id, 'PASSWORD_CHANGED', 'user', user.id, 'User updated password');
      return sendJson(res, 200, { ok: true, message: 'Password updated successfully' });
    }

    // ---------------------------------------------------------
    // SHARED AUTHENTICATED ROUTES
    // ---------------------------------------------------------
    if (method === 'GET' && pathname === '/api/announcements') {
      const user = requireAuth(req, db);
      const announcements = db.prepare(
        `SELECT a.*, u.name AS author_name, u.role AS author_role, d.code AS department_code
         FROM announcements a
         JOIN users u ON a.author_id = u.id
         LEFT JOIN departments d ON a.department_id = d.id
         WHERE (a.target_role = 'all' OR a.target_role = ? OR ? = 'principal')
           AND (a.department_id IS NULL OR a.department_id = ? OR ? = 'principal')
         ORDER BY a.pinned DESC, a.created_at DESC
         LIMIT 20`
      ).all(user.role, user.role, user.department_id ?? -1, user.role);
      return sendJson(res, 200, { announcements });
    }

    if (method === 'GET' && pathname === '/api/subjects') {
      requireAuth(req, db);
      const deptId = url.searchParams.get('department_id');
      const query = deptId
        ? `SELECT s.*, d.code AS department_code, d.name AS department_name, u.name AS faculty_name
           FROM subjects s
           JOIN departments d ON s.department_id = d.id
           LEFT JOIN users u ON s.faculty_id = u.id
           WHERE s.department_id = ?
           ORDER BY s.semester ASC, s.code ASC`
        : `SELECT s.*, d.code AS department_code, d.name AS department_name, u.name AS faculty_name
           FROM subjects s
           JOIN departments d ON s.department_id = d.id
           LEFT JOIN users u ON s.faculty_id = u.id
           ORDER BY d.code ASC, s.semester ASC, s.code ASC`;
      const subjects = deptId ? db.prepare(query).all(Number(deptId)) : db.prepare(query).all();
      return sendJson(res, 200, { subjects });
    }

    // ---------------------------------------------------------
    // STUDENT ROUTES
    // ---------------------------------------------------------
    if (method === 'GET' && pathname === '/api/student/dashboard') {
      const user = requireAuth(req, db);
      requireRole(user, 'student');

      const quizzes = db.prepare(
        `SELECT q.*, s.code AS subject_code, s.name AS subject_name,
                d.code AS department_code, u.name AS faculty_name,
                (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count,
                (SELECT COALESCE(SUM(marks), 0) FROM questions qs WHERE qs.quiz_id = q.id) AS total_marks,
                (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id AND a.student_id = ? AND a.status = 'submitted') AS attempts_used,
                (SELECT MAX(percentage) FROM attempts a WHERE a.quiz_id = q.id AND a.student_id = ? AND a.status = 'submitted') AS best_percentage,
                (SELECT id FROM attempts a WHERE a.quiz_id = q.id AND a.student_id = ? AND a.status = 'in_progress' ORDER BY id DESC LIMIT 1) AS in_progress_attempt_id
         FROM quizzes q
         LEFT JOIN subjects s ON q.subject_id = s.id
         LEFT JOIN departments d ON q.department_id = d.id
         JOIN users u ON q.faculty_id = u.id
         WHERE q.status = 'published'
           AND (q.department_id IS NULL OR q.department_id = ?)
           AND (q.semester IS NULL OR q.semester = ?)
         ORDER BY q.created_at DESC`
      ).all(user.id, user.id, user.id, user.department_id ?? -1, user.semester ?? -1);

      const history = db.prepare(
        `SELECT a.*, q.title AS quiz_title, q.passing_percent, q.show_results_immediately, q.status AS quiz_status,
                s.code AS subject_code, s.name AS subject_name
         FROM attempts a
         JOIN quizzes q ON a.quiz_id = q.id
         LEFT JOIN subjects s ON q.subject_id = s.id
         WHERE a.student_id = ? AND a.status = 'submitted'
         ORDER BY a.submitted_at DESC`
      ).all(user.id);

      const totalTaken = history.length;
      const passedCount = history.filter((h) => h.passed === 1).length;
      const avgPct = totalTaken
        ? Math.round((history.reduce((acc, h) => acc + h.percentage, 0) / totalTaken) * 10) / 10
        : 0;
      const bestPct = totalTaken ? Math.max(...history.map((h) => h.percentage)) : 0;

      // Subject-wise accuracy for student chart
      const subjectBreakdown = db.prepare(
        `SELECT COALESCE(s.code, 'GEN') AS subject_code,
                COALESCE(s.name, 'General / Orientation') AS subject_name,
                ROUND(AVG(a.percentage), 1) AS avg_percentage,
                COUNT(*) AS attempts_count
         FROM attempts a
         JOIN quizzes q ON a.quiz_id = q.id
         LEFT JOIN subjects s ON q.subject_id = s.id
         WHERE a.student_id = ? AND a.status = 'submitted'
         GROUP BY COALESCE(s.id, 0)`
      ).all(user.id);

      return sendJson(res, 200, {
        stats: {
          quizzes_taken: totalTaken,
          avg_percentage: avgPct,
          best_percentage: bestPct,
          pass_rate: totalTaken ? Math.round((passedCount / totalTaken) * 100) : 0,
          available_count: quizzes.filter((q) => q.attempts_used < q.max_attempts || q.in_progress_attempt_id).length
        },
        quizzes,
        history,
        subjectBreakdown
      });
    }

    const startQuizMatch = pathname.match(/^\/api\/student\/quizzes\/(\d+)\/start$/);
    if (method === 'POST' && startQuizMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'student');
      const quizId = Number(startQuizMatch[1]);

      const quiz = db.prepare(
        `SELECT q.*, s.code AS subject_code, s.name AS subject_name, u.name AS faculty_name
         FROM quizzes q
         LEFT JOIN subjects s ON q.subject_id = s.id
         JOIN users u ON q.faculty_id = u.id
         WHERE q.id = ?`
      ).get(quizId);

      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (quiz.status !== 'published') throw new HttpError(400, 'This quiz is not currently active');
      if (quiz.department_id && quiz.department_id !== user.department_id) {
        throw new HttpError(403, 'This quiz is restricted to another department');
      }
      if (quiz.semester && quiz.semester !== user.semester) {
        throw new HttpError(403, 'This quiz is restricted to a different semester');
      }

      const rawQuestions = db.prepare(
        `SELECT id, type, prompt, options_json, marks, order_index
         FROM questions WHERE quiz_id = ? ORDER BY order_index ASC, id ASC`
      ).all(quizId);

      if (rawQuestions.length === 0) {
        throw new HttpError(400, 'This quiz has no questions yet');
      }

      let attempt = db.prepare(
        `SELECT * FROM attempts WHERE quiz_id = ? AND student_id = ? AND status = 'in_progress' ORDER BY id DESC LIMIT 1`
      ).get(quizId, user.id);

      let orderedIds;
      if (!attempt) {
        const used = db.prepare(
          `SELECT COUNT(*) AS cnt FROM attempts WHERE quiz_id = ? AND student_id = ? AND status = 'submitted'`
        ).get(quizId, user.id).cnt;

        if (used >= quiz.max_attempts) {
          throw new HttpError(400, `Maximum attempts (${quiz.max_attempts}) reached for this quiz`);
        }

        const qList = quiz.shuffle_questions ? shuffleArray(rawQuestions) : rawQuestions;
        orderedIds = qList.map((q) => q.id);
        const maxScore = rawQuestions.reduce((sum, q) => sum + Number(q.marks), 0);

        const ins = db.prepare(
          `INSERT INTO attempts (quiz_id, student_id, max_score, status, question_order_json)
           VALUES (?, ?, ?, 'in_progress', ?)`
        ).run(quizId, user.id, maxScore, JSON.stringify(orderedIds));

        attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(ins.lastInsertRowid));
      } else {
        orderedIds = JSON.parse(attempt.question_order_json || '[]');
      }

      const qMap = new Map(rawQuestions.map((q) => [q.id, q]));
      const orderedQuestions = orderedIds
        .map((id) => qMap.get(id))
        .filter(Boolean)
        .map((q) => {
          let options = [];
          try {
            options = JSON.parse(q.options_json || '[]');
          } catch {
            options = [];
          }
          if (quiz.shuffle_questions && q.type === 'mcq') {
            options = shuffleArray(options);
          }
          return {
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            options,
            marks: q.marks
          };
        });

      const startedEpoch = new Date(attempt.started_at + 'Z').getTime();
      const elapsedSec = Math.max(0, Math.floor((Date.now() - startedEpoch) / 1000));
      const totalSec = quiz.duration_minutes * 60;
      const remainingSeconds = Math.max(5, totalSec - elapsedSec);

      return sendJson(res, 200, {
        attempt: {
          id: attempt.id,
          started_at: attempt.started_at,
          tab_switches: attempt.tab_switches,
          remaining_seconds: remainingSeconds
        },
        quiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          subject_code: quiz.subject_code,
          subject_name: quiz.subject_name,
          faculty_name: quiz.faculty_name,
          duration_minutes: quiz.duration_minutes,
          passing_percent: quiz.passing_percent,
          negative_marking: quiz.negative_marking,
          total_marks: rawQuestions.reduce((s, q) => s + Number(q.marks), 0)
        },
        questions: orderedQuestions
      });
    }

    const tabSwitchMatch = pathname.match(/^\/api\/student\/attempts\/(\d+)\/tab-switch$/);
    if (method === 'POST' && tabSwitchMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'student');
      const attemptId = Number(tabSwitchMatch[1]);
      const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND student_id = ?').get(attemptId, user.id);
      if (!attempt || attempt.status !== 'in_progress') {
        throw new HttpError(404, 'Active attempt not found');
      }
      db.prepare('UPDATE attempts SET tab_switches = tab_switches + 1 WHERE id = ?').run(attemptId);
      const updated = db.prepare('SELECT tab_switches FROM attempts WHERE id = ?').get(attemptId);
      return sendJson(res, 200, { tab_switches: updated.tab_switches });
    }

    const submitAttemptMatch = pathname.match(/^\/api\/student\/attempts\/(\d+)\/submit$/);
    if (method === 'POST' && submitAttemptMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'student');
      const attemptId = Number(submitAttemptMatch[1]);

      const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND student_id = ?').get(attemptId, user.id);
      if (!attempt) throw new HttpError(404, 'Attempt not found');
      if (attempt.status === 'submitted') {
        throw new HttpError(400, 'This attempt has already been submitted');
      }

      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(attempt.quiz_id);
      const questions = db.prepare('SELECT * FROM questions WHERE quiz_id = ?').all(quiz.id);
      const body = await readJsonBody(req);
      const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
      const clientDuration = Number(body.time_spent_seconds);

      const startedEpoch = new Date(attempt.started_at + 'Z').getTime();
      const serverElapsed = Math.max(1, Math.floor((Date.now() - startedEpoch) / 1000));
      const timeSpent = Number.isFinite(clientDuration) && clientDuration > 0
        ? Math.min(Math.round(clientDuration), quiz.duration_minutes * 60 + 30)
        : Math.min(serverElapsed, quiz.duration_minutes * 60);

      let rawScore = 0;
      let maxScore = 0;

      const insertAns = db.prepare(
        `INSERT INTO attempt_answers (attempt_id, question_id, selected_answer, is_correct, marks_awarded)
         VALUES (?, ?, ?, ?, ?)`
      );

      db.prepare('DELETE FROM attempt_answers WHERE attempt_id = ?').run(attemptId);

      for (const q of questions) {
        maxScore += Number(q.marks);
        const givenRaw = answers[String(q.id)] ?? answers[q.id] ?? '';
        const given = String(givenRaw).trim();
        const expected = String(q.correct_answer).trim();
        let isCorrect = 0;
        let awarded = 0;

        if (given.length > 0) {
          if (given.toLowerCase() === expected.toLowerCase()) {
            isCorrect = 1;
            awarded = Number(q.marks);
          } else if (quiz.negative_marking > 0) {
            awarded = -Number(quiz.negative_marking);
          }
        }
        rawScore += awarded;
        insertAns.run(attemptId, q.id, given || null, isCorrect, awarded);
      }

      const finalScore = Math.max(0, Math.round(rawScore * 100) / 100);
      const pct = maxScore > 0 ? Math.round((finalScore / maxScore) * 1000) / 10 : 0;
      const passed = pct >= quiz.passing_percent ? 1 : 0;

      db.prepare(
        `UPDATE attempts
         SET submitted_at = datetime('now'),
             time_spent_seconds = ?,
             score = ?,
             max_score = ?,
             percentage = ?,
             passed = ?,
             status = 'submitted'
         WHERE id = ?`
      ).run(timeSpent, finalScore, maxScore, pct, passed, attemptId);

      logAudit(db, user.id, 'QUIZ_SUBMITTED', 'attempt', attemptId, `Quiz #${quiz.id} scored ${finalScore}/${maxScore} (${pct}%)`);

      return sendJson(res, 200, {
        attempt_id: attemptId,
        score: finalScore,
        max_score: maxScore,
        percentage: pct,
        passed: passed === 1,
        show_results_immediately: quiz.show_results_immediately === 1
      });
    }

    const getAttemptMatch = pathname.match(/^\/api\/student\/attempts\/(\d+)$/);
    if (method === 'GET' && getAttemptMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'student');
      const attemptId = Number(getAttemptMatch[1]);

      const attempt = db.prepare(
        `SELECT a.*, q.title AS quiz_title, q.passing_percent, q.negative_marking,
                q.show_results_immediately, q.status AS quiz_status,
                s.code AS subject_code, s.name AS subject_name, u.name AS faculty_name
         FROM attempts a
         JOIN quizzes q ON a.quiz_id = q.id
         LEFT JOIN subjects s ON q.subject_id = s.id
         JOIN users u ON q.faculty_id = u.id
         WHERE a.id = ? AND a.student_id = ?`
      ).get(attemptId, user.id);

      if (!attempt) throw new HttpError(404, 'Attempt not found');

      const canViewReview = attempt.show_results_immediately === 1 || attempt.quiz_status === 'closed';
      let answers = [];
      if (canViewReview) {
        answers = db.prepare(
          `SELECT aa.*, q.type, q.prompt, q.options_json, q.correct_answer, q.marks, q.explanation
           FROM attempt_answers aa
           JOIN questions q ON aa.question_id = q.id
           WHERE aa.attempt_id = ?
           ORDER BY q.order_index ASC, q.id ASC`
        ).all(attemptId).map((row) => ({
          ...row,
          options: JSON.parse(row.options_json || '[]')
        }));
      }

      return sendJson(res, 200, { attempt, canViewReview, answers });
    }

    const leaderboardMatch = pathname.match(/^\/api\/student\/quizzes\/(\d+)\/leaderboard$/);
    if (method === 'GET' && leaderboardMatch) {
      const user = requireAuth(req, db);
      const quizId = Number(leaderboardMatch[1]);

      const quiz = db.prepare('SELECT id, title FROM quizzes WHERE id = ?').get(quizId);
      if (!quiz) throw new HttpError(404, 'Quiz not found');

      const rows = db.prepare(
        `SELECT u.id AS student_id, u.name AS student_name, u.roll_no, d.code AS department_code,
                MAX(a.percentage) AS best_percentage,
                MAX(a.score) AS best_score,
                MAX(a.max_score) AS max_score,
                MIN(a.time_spent_seconds) AS best_time_seconds
         FROM attempts a
         JOIN users u ON a.student_id = u.id
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE a.quiz_id = ? AND a.status = 'submitted'
         GROUP BY u.id
         ORDER BY best_percentage DESC, best_time_seconds ASC
         LIMIT 20`
      ).all(quizId);

      const ranked = rows.map((r, i) => ({ ...r, rank: i + 1, is_me: r.student_id === user.id }));
      return sendJson(res, 200, { quiz, leaderboard: ranked });
    }

    // ---------------------------------------------------------
    // FACULTY ROUTES
    // ---------------------------------------------------------
    if (method === 'GET' && pathname === '/api/faculty/dashboard') {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');

      const quizzes = db.prepare(
        `SELECT q.*, s.code AS subject_code, s.name AS subject_name, d.code AS department_code,
                (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count,
                (SELECT COALESCE(SUM(marks), 0) FROM questions qs WHERE qs.quiz_id = q.id) AS total_marks,
                (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id AND a.status = 'submitted') AS submission_count,
                (SELECT ROUND(AVG(a.percentage), 1) FROM attempts a WHERE a.quiz_id = q.id AND a.status = 'submitted') AS avg_percentage,
                (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id AND a.status = 'submitted' AND a.tab_switches >= 2) AS proctor_alerts
         FROM quizzes q
         LEFT JOIN subjects s ON q.subject_id = s.id
         LEFT JOIN departments d ON q.department_id = d.id
         WHERE q.faculty_id = ?
         ORDER BY q.updated_at DESC, q.id DESC`
      ).all(user.id);

      const bankCount = db.prepare(
        `SELECT COUNT(*) AS cnt FROM questions WHERE faculty_id = ? AND in_bank = 1`
      ).get(user.id).cnt;

      const totalSubmissions = quizzes.reduce((s, q) => s + q.submission_count, 0);
      const scoredQuizzes = quizzes.filter((q) => q.avg_percentage !== null);
      const avgClassScore = scoredQuizzes.length
        ? Math.round((scoredQuizzes.reduce((s, q) => s + q.avg_percentage, 0) / scoredQuizzes.length) * 10) / 10
        : 0;

      const subjects = db.prepare(
        `SELECT s.*, d.code AS department_code
         FROM subjects s
         JOIN departments d ON s.department_id = d.id
         WHERE s.faculty_id = ? OR s.department_id = ?
         ORDER BY s.semester ASC, s.code ASC`
      ).all(user.id, user.department_id ?? -1);

      return sendJson(res, 200, {
        stats: {
          total_quizzes: quizzes.length,
          published_quizzes: quizzes.filter((q) => q.status === 'published').length,
          total_submissions: totalSubmissions,
          avg_class_score: avgClassScore,
          question_bank_count: bankCount
        },
        quizzes,
        subjects
      });
    }

    if (method === 'POST' && pathname === '/api/faculty/quizzes') {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const body = await readJsonBody(req);

      const title = String(body.title || '').trim();
      if (!title) throw new HttpError(400, 'Quiz title is required');

      const subjectId = body.subject_id ? Number(body.subject_id) : null;
      const departmentId = body.department_id !== undefined && body.department_id !== '' && body.department_id !== null
        ? Number(body.department_id)
        : null;
      const semester = body.semester !== undefined && body.semester !== '' && body.semester !== null
        ? Number(body.semester)
        : null;
      const duration = Math.max(1, Math.min(180, Number(body.duration_minutes) || 20));
      const passingPercent = Math.max(0, Math.min(100, Number(body.passing_percent ?? 50)));
      const maxAttempts = Math.max(1, Math.min(10, Number(body.max_attempts) || 1));
      const negativeMarking = Math.max(0, Math.min(5, Number(body.negative_marking) || 0));
      const shuffleQuestions = body.shuffle_questions ? 1 : 0;
      const showResults = body.show_results_immediately === false ? 0 : 1;
      const status = ['draft', 'published'].includes(body.status) ? body.status : 'draft';

      const resInsert = db.prepare(
        `INSERT INTO quizzes (
          title, description, subject_id, department_id, semester, faculty_id,
          duration_minutes, passing_percent, max_attempts, negative_marking,
          shuffle_questions, show_results_immediately, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        title,
        String(body.description || '').trim(),
        subjectId,
        departmentId,
        semester,
        user.id,
        duration,
        passingPercent,
        maxAttempts,
        negativeMarking,
        shuffleQuestions,
        showResults,
        status
      );

      const quizId = Number(resInsert.lastInsertRowid);
      logAudit(db, user.id, 'QUIZ_CREATED', 'quiz', quizId, `Created quiz "${title}" (${status})`);

      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      return sendJson(res, 201, { quiz });
    }

    const facultyQuizMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)$/);
    if (facultyQuizMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(facultyQuizMatch[1]);
      const quiz = db.prepare(
        `SELECT q.*, s.code AS subject_code, s.name AS subject_name, d.code AS department_code, u.name AS faculty_name
         FROM quizzes q
         LEFT JOIN subjects s ON q.subject_id = s.id
         LEFT JOIN departments d ON q.department_id = d.id
         JOIN users u ON q.faculty_id = u.id
         WHERE q.id = ?`
      ).get(quizId);

      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && quiz.faculty_id !== user.id) {
        throw new HttpError(403, 'You can only manage your own quizzes');
      }

      if (method === 'GET') {
        const questions = db.prepare(
          `SELECT * FROM questions WHERE quiz_id = ? ORDER BY order_index ASC, id ASC`
        ).all(quizId).map((q) => {
          const itemStats = db.prepare(
            `SELECT COUNT(*) AS answered_count,
                    SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct_count
             FROM attempt_answers aa
             JOIN attempts a ON aa.attempt_id = a.id
             WHERE aa.question_id = ? AND a.status = 'submitted'`
          ).get(q.id);
          return {
            ...q,
            options: JSON.parse(q.options_json || '[]'),
            answered_count: itemStats.answered_count || 0,
            correct_count: itemStats.correct_count || 0,
            accuracy_pct: itemStats.answered_count
              ? Math.round((itemStats.correct_count / itemStats.answered_count) * 100)
              : null
          };
        });
        return sendJson(res, 200, { quiz, questions });
      }

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const fields = [];
        const vals = [];
        const allowed = {
          title: (v) => String(v).trim(),
          description: (v) => String(v).trim(),
          subject_id: (v) => (v ? Number(v) : null),
          department_id: (v) => (v ? Number(v) : null),
          semester: (v) => (v ? Number(v) : null),
          duration_minutes: (v) => Math.max(1, Math.min(180, Number(v))),
          passing_percent: (v) => Math.max(0, Math.min(100, Number(v))),
          max_attempts: (v) => Math.max(1, Math.min(10, Number(v))),
          negative_marking: (v) => Math.max(0, Math.min(5, Number(v))),
          shuffle_questions: (v) => (v ? 1 : 0),
          show_results_immediately: (v) => (v ? 1 : 0),
          status: (v) => {
            if (!['draft', 'published', 'closed'].includes(v)) throw new HttpError(400, 'Invalid quiz status');
            return v;
          }
        };

        for (const [k, transform] of Object.entries(allowed)) {
          if (body[k] !== undefined) {
            fields.push(`${k} = ?`);
            vals.push(transform(body[k]));
          }
        }
        if (body.status === 'published') {
          const qCount = db.prepare('SELECT COUNT(*) AS c FROM questions WHERE quiz_id = ?').get(quizId).c;
          if (qCount === 0) {
            throw new HttpError(400, 'Add at least 1 question before publishing the quiz');
          }
        }
        if (fields.length > 0) {
          fields.push(`updated_at = datetime('now')`);
          vals.push(quizId);
          db.prepare(`UPDATE quizzes SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
          logAudit(db, user.id, 'QUIZ_UPDATED', 'quiz', quizId, `Updated quiz #${quizId} (${body.status || 'settings'})`);
        }
        const updated = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
        return sendJson(res, 200, { quiz: updated });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM quizzes WHERE id = ?').run(quizId);
        logAudit(db, user.id, 'QUIZ_DELETED', 'quiz', quizId, `Deleted quiz "${quiz.title}"`);
        return sendJson(res, 200, { ok: true });
      }
    }

    const cloneQuizMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)\/clone$/);
    if (method === 'POST' && cloneQuizMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(cloneQuizMatch[1]);
      const src = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      if (!src) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && src.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const cloned = db.prepare(
        `INSERT INTO quizzes (
          title, description, subject_id, department_id, semester, faculty_id,
          duration_minutes, passing_percent, max_attempts, negative_marking,
          shuffle_questions, show_results_immediately, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`
      ).run(
        `${src.title} (Copy)`, src.description, src.subject_id, src.department_id, src.semester, user.id,
        src.duration_minutes, src.passing_percent, src.max_attempts, src.negative_marking,
        src.shuffle_questions, src.show_results_immediately
      );
      const newQuizId = Number(cloned.lastInsertRowid);
      const srcQuestions = db.prepare('SELECT * FROM questions WHERE quiz_id = ? ORDER BY order_index ASC, id ASC').all(quizId);
      const insQ = db.prepare(
        `INSERT INTO questions (quiz_id, subject_id, faculty_id, type, prompt, options_json, correct_answer, marks, explanation, in_bank, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      );
      for (const q of srcQuestions) {
        insQ.run(newQuizId, q.subject_id, user.id, q.type, q.prompt, q.options_json, q.correct_answer, q.marks, q.explanation, q.order_index);
      }
      logAudit(db, user.id, 'QUIZ_CLONED', 'quiz', newQuizId, `Cloned from quiz #${quizId}`);
      return sendJson(res, 201, { quiz_id: newQuizId });
    }

    const addQuestionMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)\/questions$/);
    if (method === 'POST' && addQuestionMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(addQuestionMatch[1]);
      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && quiz.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const body = await readJsonBody(req);
      const items = Array.isArray(body.questions) ? body.questions : [body];
      if (items.length === 0) throw new HttpError(400, 'At least one question is required');

      let maxOrder = db.prepare('SELECT COALESCE(MAX(order_index), 0) AS m FROM questions WHERE quiz_id = ?').get(quizId).m;
      const ins = db.prepare(
        `INSERT INTO questions (quiz_id, subject_id, faculty_id, type, prompt, options_json, correct_answer, marks, explanation, in_bank, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const created = [];
      for (const item of items) {
        const type = ['mcq', 'tf', 'short'].includes(item.type) ? item.type : 'mcq';
        const prompt = String(item.prompt || '').trim();
        const correct = String(item.correct_answer || '').trim();
        if (!prompt || !correct) {
          throw new HttpError(400, 'Each question must have a prompt and correct answer');
        }
        let options = Array.isArray(item.options) ? item.options.map((o) => String(o).trim()).filter(Boolean) : [];
        if (type === 'tf') options = ['True', 'False'];
        if (type === 'mcq' && options.length < 2) {
          throw new HttpError(400, 'MCQ questions require at least 2 options');
        }
        const marks = Math.max(0.5, Number(item.marks) || 1);
        const inBank = item.in_bank ? 1 : 0;
        maxOrder += 1;

        const r = ins.run(
          quizId,
          quiz.subject_id,
          user.id,
          type,
          prompt,
          JSON.stringify(options),
          correct,
          marks,
          String(item.explanation || '').trim() || null,
          inBank,
          maxOrder
        );
        created.push(Number(r.lastInsertRowid));
      }

      db.prepare(`UPDATE quizzes SET updated_at = datetime('now') WHERE id = ?`).run(quizId);
      return sendJson(res, 201, { created_ids: created, count: created.length });
    }

    const fromBankMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)\/questions\/from-bank$/);
    if (method === 'POST' && fromBankMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(fromBankMatch[1]);
      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && quiz.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const body = await readJsonBody(req);
      const ids = Array.isArray(body.question_ids) ? body.question_ids.map(Number).filter(Boolean) : [];
      if (ids.length === 0) throw new HttpError(400, 'Select at least one question from the bank');

      let maxOrder = db.prepare('SELECT COALESCE(MAX(order_index), 0) AS m FROM questions WHERE quiz_id = ?').get(quizId).m;
      const ins = db.prepare(
        `INSERT INTO questions (quiz_id, subject_id, faculty_id, type, prompt, options_json, correct_answer, marks, explanation, in_bank, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      );

      let added = 0;
      for (const qid of ids) {
        const src = db.prepare('SELECT * FROM questions WHERE id = ?').get(qid);
        if (!src) continue;
        maxOrder += 1;
        ins.run(quizId, src.subject_id ?? quiz.subject_id, user.id, src.type, src.prompt, src.options_json, src.correct_answer, src.marks, src.explanation, maxOrder);
        added += 1;
      }
      return sendJson(res, 201, { added });
    }

    const questionMatch = pathname.match(/^\/api\/faculty\/questions\/(\d+)$/);
    if (questionMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const qId = Number(questionMatch[1]);
      const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(qId);
      if (!existing) throw new HttpError(404, 'Question not found');
      if (user.role !== 'principal' && existing.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM questions WHERE id = ?').run(qId);
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const prompt = body.prompt !== undefined ? String(body.prompt).trim() : existing.prompt;
        const correct = body.correct_answer !== undefined ? String(body.correct_answer).trim() : existing.correct_answer;
        const marks = body.marks !== undefined ? Math.max(0.5, Number(body.marks)) : existing.marks;
        const explanation = body.explanation !== undefined ? String(body.explanation).trim() : existing.explanation;
        const inBank = body.in_bank !== undefined ? (body.in_bank ? 1 : 0) : existing.in_bank;
        const optionsJson = Array.isArray(body.options) ? JSON.stringify(body.options) : existing.options_json;

        db.prepare(
          `UPDATE questions SET prompt = ?, options_json = ?, correct_answer = ?, marks = ?, explanation = ?, in_bank = ? WHERE id = ?`
        ).run(prompt, optionsJson, correct, marks, explanation, inBank, qId);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (method === 'GET' && pathname === '/api/faculty/question-bank') {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const subjectId = url.searchParams.get('subject_id');
      const search = String(url.searchParams.get('q') || '').trim().toLowerCase();

      let rows = db.prepare(
        `SELECT q.*, s.code AS subject_code, s.name AS subject_name, u.name AS author_name
         FROM questions q
         LEFT JOIN subjects s ON q.subject_id = s.id
         JOIN users u ON q.faculty_id = u.id
         WHERE q.in_bank = 1
         ORDER BY q.created_at DESC`
      ).all();

      if (subjectId) {
        rows = rows.filter((r) => String(r.subject_id) === String(subjectId));
      }
      if (search) {
        rows = rows.filter((r) => r.prompt.toLowerCase().includes(search) || (r.subject_name || '').toLowerCase().includes(search));
      }
      return sendJson(res, 200, {
        questions: rows.map((r) => ({ ...r, options: JSON.parse(r.options_json || '[]') }))
      });
    }

    if (method === 'POST' && pathname === '/api/faculty/question-bank') {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const body = await readJsonBody(req);
      const type = ['mcq', 'tf', 'short'].includes(body.type) ? body.type : 'mcq';
      const prompt = String(body.prompt || '').trim();
      const correct = String(body.correct_answer || '').trim();
      if (!prompt || !correct) throw new HttpError(400, 'Prompt and correct answer are required');

      let options = Array.isArray(body.options) ? body.options.map((o) => String(o).trim()).filter(Boolean) : [];
      if (type === 'tf') options = ['True', 'False'];

      const r = db.prepare(
        `INSERT INTO questions (quiz_id, subject_id, faculty_id, type, prompt, options_json, correct_answer, marks, explanation, in_bank)
         VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        body.subject_id ? Number(body.subject_id) : null,
        user.id,
        type,
        prompt,
        JSON.stringify(options),
        correct,
        Math.max(0.5, Number(body.marks) || 1),
        String(body.explanation || '').trim() || null
      );
      return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
    }

    const quizAttemptsMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)\/attempts$/);
    if (method === 'GET' && quizAttemptsMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(quizAttemptsMatch[1]);
      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && quiz.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const attempts = db.prepare(
        `SELECT a.*, u.name AS student_name, u.email AS student_email, u.roll_no, d.code AS department_code
         FROM attempts a
         JOIN users u ON a.student_id = u.id
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE a.quiz_id = ? AND a.status = 'submitted'
         ORDER BY a.submitted_at DESC`
      ).all(quizId);

      return sendJson(res, 200, { quiz, attempts });
    }

    const exportCsvMatch = pathname.match(/^\/api\/faculty\/quizzes\/(\d+)\/export\.csv$/);
    if (method === 'GET' && exportCsvMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const quizId = Number(exportCsvMatch[1]);
      const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
      if (!quiz) throw new HttpError(404, 'Quiz not found');
      if (user.role !== 'principal' && quiz.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const attempts = db.prepare(
        `SELECT u.roll_no, u.name, u.email, d.code AS dept, a.score, a.max_score, a.percentage,
                CASE WHEN a.passed = 1 THEN 'PASS' ELSE 'FAIL' END AS result,
                a.time_spent_seconds, a.tab_switches, a.submitted_at
         FROM attempts a
         JOIN users u ON a.student_id = u.id
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE a.quiz_id = ? AND a.status = 'submitted'
         ORDER BY u.roll_no ASC, a.submitted_at DESC`
      ).all(quizId);

      const header = ['Roll No', 'Student Name', 'Email', 'Department', 'Score', 'Max Score', 'Percentage', 'Result', 'Time (s)', 'Tab Switches', 'Submitted At'];
      const lines = [header.map(csvEscape).join(',')];
      for (const r of attempts) {
        lines.push([
          r.roll_no, r.name, r.email, r.dept, r.score, r.max_score, r.percentage,
          r.result, r.time_spent_seconds, r.tab_switches, r.submitted_at
        ].map(csvEscape).join(','));
      }
      logAudit(db, user.id, 'GRADES_EXPORTED', 'quiz', quizId, `Exported CSV for "${quiz.title}"`);
      return sendCsv(res, `quiz-${quizId}-grades.csv`, lines.join('\r\n'));
    }

    const facultyAttemptMatch = pathname.match(/^\/api\/faculty\/attempts\/(\d+)$/);
    if (method === 'GET' && facultyAttemptMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const attemptId = Number(facultyAttemptMatch[1]);
      const attempt = db.prepare(
        `SELECT a.*, u.name AS student_name, u.roll_no, u.email AS student_email,
                q.title AS quiz_title, q.faculty_id, q.passing_percent
         FROM attempts a
         JOIN users u ON a.student_id = u.id
         JOIN quizzes q ON a.quiz_id = q.id
         WHERE a.id = ?`
      ).get(attemptId);
      if (!attempt) throw new HttpError(404, 'Attempt not found');
      if (user.role !== 'principal' && attempt.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const answers = db.prepare(
        `SELECT aa.*, q.type, q.prompt, q.correct_answer, q.marks AS max_marks
         FROM attempt_answers aa
         JOIN questions q ON aa.question_id = q.id
         WHERE aa.attempt_id = ?
         ORDER BY q.order_index ASC, q.id ASC`
      ).all(attemptId);

      return sendJson(res, 200, { attempt, answers });
    }

    const gradeOverrideMatch = pathname.match(/^\/api\/faculty\/attempts\/(\d+)\/answers\/(\d+)$/);
    if (method === 'PATCH' && gradeOverrideMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const attemptId = Number(gradeOverrideMatch[1]);
      const answerId = Number(gradeOverrideMatch[2]);

      const attempt = db.prepare(
        `SELECT a.*, q.faculty_id FROM attempts a JOIN quizzes q ON a.quiz_id = q.id WHERE a.id = ?`
      ).get(attemptId);
      if (!attempt) throw new HttpError(404, 'Attempt not found');
      if (user.role !== 'principal' && attempt.faculty_id !== user.id) {
        throw new HttpError(403, 'Forbidden');
      }

      const body = await readJsonBody(req);
      const marksAwarded = Number(body.marks_awarded);
      if (!Number.isFinite(marksAwarded)) throw new HttpError(400, 'Invalid marks value');

      const isCorrect = marksAwarded > 0 ? 1 : 0;
      db.prepare(
        `UPDATE attempt_answers
         SET marks_awarded = ?, is_correct = ?, manually_graded = 1, faculty_feedback = ?
         WHERE id = ? AND attempt_id = ?`
      ).run(marksAwarded, isCorrect, String(body.faculty_feedback || '').trim() || null, answerId, attemptId);

      const recalculated = recalculateAttemptScore(db, attemptId);
      logAudit(db, user.id, 'GRADE_OVERRIDDEN', 'attempt', attemptId, `Manual grade update on answer #${answerId}`);
      return sendJson(res, 200, { ok: true, ...recalculated });
    }

    if (method === 'POST' && pathname === '/api/faculty/announcements') {
      const user = requireAuth(req, db);
      requireRole(user, 'faculty', 'principal');
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      const msg = String(body.body || '').trim();
      if (!title || !msg) throw new HttpError(400, 'Title and message body are required');

      const deptId = user.role === 'principal' ? (body.department_id ? Number(body.department_id) : null) : user.department_id;
      const targetRole = user.role === 'principal' && ['all', 'student', 'faculty'].includes(body.target_role)
        ? body.target_role
        : 'student';

      const r = db.prepare(
        `INSERT INTO announcements (title, body, author_id, target_role, department_id, pinned)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(title, msg, user.id, targetRole, deptId, body.pinned ? 1 : 0);

      logAudit(db, user.id, 'ANNOUNCEMENT_POSTED', 'announcement', Number(r.lastInsertRowid), title);
      return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
    }

    // ---------------------------------------------------------
    // PRINCIPAL (COLLEGE ADMIN) ROUTES
    // ---------------------------------------------------------
    if (method === 'GET' && pathname === '/api/principal/dashboard') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');

      const counts = {
        total_students: db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active'`).get().c,
        active_faculty: db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'faculty' AND status = 'active'`).get().c,
        pending_approvals: db.prepare(`SELECT COUNT(*) AS c FROM users WHERE status = 'pending'`).get().c,
        total_quizzes: db.prepare(`SELECT COUNT(*) AS c FROM quizzes`).get().c,
        live_quizzes: db.prepare(`SELECT COUNT(*) AS c FROM quizzes WHERE status = 'published'`).get().c,
        total_attempts: db.prepare(`SELECT COUNT(*) AS c FROM attempts WHERE status = 'submitted'`).get().c,
        proctor_alerts: db.prepare(`SELECT COUNT(*) AS c FROM attempts WHERE status = 'submitted' AND tab_switches >= 2`).get().c
      };

      const overallStats = db.prepare(
        `SELECT ROUND(COALESCE(AVG(percentage), 0), 1) AS avg_percentage,
                ROUND(COALESCE(AVG(passed) * 100, 0), 1) AS pass_rate
         FROM attempts WHERE status = 'submitted'`
      ).get();

      const departmentMetrics = db.prepare(
        `SELECT d.id, d.code, d.name, d.head_name,
                (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.role = 'student' AND u.status = 'active') AS student_count,
                (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.role = 'faculty' AND u.status = 'active') AS faculty_count,
                (SELECT COUNT(*) FROM quizzes q WHERE q.department_id = d.id) AS quiz_count,
                COUNT(a.id) AS attempt_count,
                ROUND(COALESCE(AVG(a.percentage), 0), 1) AS avg_percentage,
                ROUND(COALESCE(AVG(a.passed) * 100, 0), 1) AS pass_rate
         FROM departments d
         LEFT JOIN users su ON su.department_id = d.id AND su.role = 'student'
         LEFT JOIN attempts a ON a.student_id = su.id AND a.status = 'submitted'
         GROUP BY d.id
         ORDER BY d.code ASC`
      ).all();

      const topStudents = db.prepare(
        `SELECT u.id, u.name, u.roll_no, d.code AS department_code,
                COUNT(a.id) AS quizzes_taken,
                ROUND(AVG(a.percentage), 1) AS avg_percentage
         FROM users u
         JOIN attempts a ON a.student_id = u.id AND a.status = 'submitted'
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE u.role = 'student'
         GROUP BY u.id
         ORDER BY avg_percentage DESC, quizzes_taken DESC
         LIMIT 5`
      ).all();

      const atRiskStudents = db.prepare(
        `SELECT u.id, u.name, u.roll_no, d.code AS department_code,
                COUNT(a.id) AS quizzes_taken,
                ROUND(AVG(a.percentage), 1) AS avg_percentage,
                SUM(a.tab_switches) AS total_tab_switches
         FROM users u
         JOIN attempts a ON a.student_id = u.id AND a.status = 'submitted'
         LEFT JOIN departments d ON u.department_id = d.id
         WHERE u.role = 'student'
         GROUP BY u.id
         HAVING avg_percentage < 60 OR total_tab_switches >= 2
         ORDER BY avg_percentage ASC
         LIMIT 8`
      ).all();

      const proctorAlertsList = db.prepare(
        `SELECT a.id AS attempt_id, a.tab_switches, a.percentage, a.submitted_at,
                u.name AS student_name, u.roll_no, d.code AS department_code,
                q.title AS quiz_title
         FROM attempts a
         JOIN users u ON a.student_id = u.id
         LEFT JOIN departments d ON u.department_id = d.id
         JOIN quizzes q ON a.quiz_id = q.id
         WHERE a.status = 'submitted' AND a.tab_switches >= 2
         ORDER BY a.tab_switches DESC, a.submitted_at DESC
         LIMIT 10`
      ).all();

      return sendJson(res, 200, {
        stats: { ...counts, ...overallStats },
        departmentMetrics,
        topStudents,
        atRiskStudents,
        proctorAlerts: proctorAlertsList
      });
    }

    if (method === 'GET' && pathname === '/api/principal/users') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const roleFilter = url.searchParams.get('role');
      const statusFilter = url.searchParams.get('status');

      let users = db.prepare(
        `SELECT u.id, u.name, u.email, u.role, u.department_id, u.roll_no, u.semester, u.status, u.created_at,
                d.code AS department_code, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON u.department_id = d.id
         ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, u.role ASC, u.name ASC`
      ).all();

      if (roleFilter) users = users.filter((u) => u.role === roleFilter);
      if (statusFilter) users = users.filter((u) => u.status === statusFilter);
      return sendJson(res, 200, { users });
    }

    if (method === 'POST' && pathname === '/api/principal/users') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const body = await readJsonBody(req);

      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || 'Password@123');
      const role = ['student', 'faculty', 'principal'].includes(body.role) ? body.role : 'student';
      const departmentId = body.department_id ? Number(body.department_id) : null;
      const rollNo = String(body.roll_no || '').trim() || null;
      const semester = body.semester ? Number(body.semester) : null;

      if (!name || !email) throw new HttpError(400, 'Name and email are required');
      if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
        throw new HttpError(409, 'Email already registered');
      }

      const r = db.prepare(
        `INSERT INTO users (name, email, password_hash, role, department_id, roll_no, semester, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`
      ).run(name, email, hashPassword(password), role, departmentId, rollNo, role === 'student' ? (semester || 1) : null);

      const newId = Number(r.lastInsertRowid);
      logAudit(db, user.id, 'USER_CREATED_BY_PRINCIPAL', 'user', newId, `Created ${role}: ${email}`);
      return sendJson(res, 201, { id: newId });
    }

    const principalUserMatch = pathname.match(/^\/api\/principal\/users\/(\d+)$/);
    if (method === 'PATCH' && principalUserMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const targetId = Number(principalUserMatch[1]);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
      if (!target) throw new HttpError(404, 'User not found');

      const body = await readJsonBody(req);
      if (body.status && !['active', 'pending', 'suspended'].includes(body.status)) {
        throw new HttpError(400, 'Invalid user status');
      }
      if (target.id === user.id && body.status === 'suspended') {
        throw new HttpError(400, 'You cannot suspend your own Principal account');
      }

      const nextStatus = body.status || target.status;
      const nextRole = body.role && ['student', 'faculty', 'principal'].includes(body.role) ? body.role : target.role;
      const nextDept = body.department_id !== undefined ? (body.department_id ? Number(body.department_id) : null) : target.department_id;

      db.prepare(`UPDATE users SET status = ?, role = ?, department_id = ? WHERE id = ?`)
        .run(nextStatus, nextRole, nextDept, targetId);

      if (body.reset_password) {
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
          .run(hashPassword(String(body.reset_password)), targetId);
      }

      logAudit(db, user.id, 'USER_UPDATED_BY_PRINCIPAL', 'user', targetId, `Updated ${target.email}: status=${nextStatus}, role=${nextRole}`);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/principal/departments') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const departments = db.prepare(
        `SELECT d.*,
                (SELECT COUNT(*) FROM subjects s WHERE s.department_id = d.id) AS subject_count,
                (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.role = 'student') AS student_count,
                (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.role = 'faculty') AS faculty_count
         FROM departments d ORDER BY d.code ASC`
      ).all();
      return sendJson(res, 200, { departments });
    }

    if (method === 'POST' && pathname === '/api/principal/departments') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      const name = String(body.name || '').trim();
      const headName = String(body.head_name || '').trim() || null;
      if (!code || !name) throw new HttpError(400, 'Department code and name are required');
      if (db.prepare('SELECT id FROM departments WHERE code = ?').get(code)) {
        throw new HttpError(409, 'Department code already exists');
      }
      const r = db.prepare('INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)').run(code, name, headName);
      logAudit(db, user.id, 'DEPARTMENT_CREATED', 'department', Number(r.lastInsertRowid), `${code} - ${name}`);
      return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
    }

    if (method === 'POST' && pathname === '/api/principal/subjects') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      const name = String(body.name || '').trim();
      const departmentId = Number(body.department_id);
      const semester = Math.max(1, Math.min(8, Number(body.semester) || 1));
      const facultyId = body.faculty_id ? Number(body.faculty_id) : null;

      if (!code || !name || !departmentId) {
        throw new HttpError(400, 'Subject code, name, and department are required');
      }
      if (db.prepare('SELECT id FROM subjects WHERE code = ?').get(code)) {
        throw new HttpError(409, 'Subject code already exists');
      }
      const r = db.prepare(
        `INSERT INTO subjects (code, name, department_id, semester, faculty_id) VALUES (?, ?, ?, ?, ?)`
      ).run(code, name, departmentId, semester, facultyId);
      logAudit(db, user.id, 'SUBJECT_CREATED', 'subject', Number(r.lastInsertRowid), `${code} - ${name}`);
      return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
    }

    if (method === 'GET' && pathname === '/api/principal/quizzes') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const quizzes = db.prepare(
        `SELECT q.*, u.name AS faculty_name, d.code AS department_code, s.code AS subject_code,
                (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count,
                (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id AND a.status = 'submitted') AS submission_count,
                (SELECT ROUND(AVG(a.percentage), 1) FROM attempts a WHERE a.quiz_id = q.id AND a.status = 'submitted') AS avg_percentage
         FROM quizzes q
         JOIN users u ON q.faculty_id = u.id
         LEFT JOIN departments d ON q.department_id = d.id
         LEFT JOIN subjects s ON q.subject_id = s.id
         ORDER BY q.created_at DESC`
      ).all();
      return sendJson(res, 200, { quizzes });
    }

    const principalQuizStatusMatch = pathname.match(/^\/api\/principal\/quizzes\/(\d+)\/status$/);
    if (method === 'PATCH' && principalQuizStatusMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const quizId = Number(principalQuizStatusMatch[1]);
      const body = await readJsonBody(req);
      if (!['draft', 'published', 'closed', 'flagged'].includes(body.status)) {
        throw new HttpError(400, 'Invalid status');
      }
      db.prepare(`UPDATE quizzes SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(body.status, quizId);
      logAudit(db, user.id, 'PRINCIPAL_QUIZ_STATUS', 'quiz', quizId, `Principal set quiz #${quizId} to ${body.status}`);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/principal/announcements') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      const msg = String(body.body || '').trim();
      if (!title || !msg) throw new HttpError(400, 'Title and body are required');
      const targetRole = ['all', 'student', 'faculty'].includes(body.target_role) ? body.target_role : 'all';
      const deptId = body.department_id ? Number(body.department_id) : null;
      const r = db.prepare(
        `INSERT INTO announcements (title, body, author_id, target_role, department_id, pinned) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(title, msg, user.id, targetRole, deptId, body.pinned ? 1 : 0);
      logAudit(db, user.id, 'ANNOUNCEMENT_POSTED', 'announcement', Number(r.lastInsertRowid), title);
      return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
    }

    const deleteAnnMatch = pathname.match(/^\/api\/principal\/announcements\/(\d+)$/);
    if (method === 'DELETE' && deleteAnnMatch) {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      db.prepare('DELETE FROM announcements WHERE id = ?').run(Number(deleteAnnMatch[1]));
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/principal/audit-logs') {
      const user = requireAuth(req, db);
      requireRole(user, 'principal');
      const logs = db.prepare(
        `SELECT l.*, u.name AS user_name, u.role AS user_role
         FROM audit_logs l
         LEFT JOIN users u ON l.user_id = u.id
         ORDER BY l.id DESC
         LIMIT 60`
      ).all();
      return sendJson(res, 200, { logs });
    }

    throw new HttpError(404, `API endpoint not found: ${method} ${pathname}`);
  } catch (err) {
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: err.message });
    }
    console.error('[API Error]', err);
    return sendJson(res, 500, { error: 'Internal server error' });
  }
}
