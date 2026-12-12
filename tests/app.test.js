import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { initDb } from '../src/db.js';
import { handleApiRequest } from '../src/api.js';

function createTestClient(db) {
  let cookieJar = '';

  return async function req(path, { method = 'GET', body, cookie } = {}) {
    const payload = body ? JSON.stringify(body) : null;
    const mockReq = Readable.from(payload ? [Buffer.from(payload)] : []);
    mockReq.method = method;
    mockReq.url = path;
    mockReq.headers = {
      host: 'localhost',
      ...(cookie !== undefined ? { cookie } : cookieJar ? { cookie: cookieJar } : {})
    };

    let statusCode = 200;
    const headers = {};
    const chunks = [];

    const mockRes = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = v;
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
    };

    const url = new URL(path, 'http://localhost');
    await handleApiRequest(mockReq, mockRes, db, url);

    const rawBody = Buffer.concat(chunks).toString('utf8');
    const ct = headers['content-type'] || '';
    const data = ct.includes('application/json') && rawBody ? JSON.parse(rawBody) : rawBody;

    let nextCookie = cookie ?? cookieJar;
    if (headers['set-cookie']) {
      nextCookie = String(headers['set-cookie']).split(';')[0];
    }

    return { status: statusCode, data, cookie: nextCookie, headers };
  };
}

test('CampusQuiz end-to-end RBAC, Quiz Lifecycle, Grading, and Principal Governance', async (t) => {
  const db = initDb(':memory:');
  t.after(() => db.close());
  const req = createTestClient(db);

  // 1. Health & Departments
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.ok(health.data.users >= 10);

  // 2. Pending faculty cannot log in until Principal approves
  const pendingLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'siddharth.verma@college.edu', password: 'Password@123' }
  });
  assert.equal(pendingLogin.status, 403);

  // 3. Login as Principal, approve pending faculty
  const prinLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'principal@college.edu', password: 'Password@123' }
  });
  assert.equal(prinLogin.status, 200);
  assert.equal(prinLogin.data.user.role, 'principal');
  const prinCookie = prinLogin.cookie;

  const prinUsers = await req('/api/principal/users?status=pending', { cookie: prinCookie });
  assert.equal(prinUsers.status, 200);
  assert.equal(prinUsers.data.users.length, 1);
  const pendingFacId = prinUsers.data.users[0].id;

  const approveRes = await req(`/api/principal/users/${pendingFacId}`, {
    method: 'PATCH',
    cookie: prinCookie,
    body: { status: 'active' }
  });
  assert.equal(approveRes.status, 200);

  // Approved faculty can now log in
  const approvedLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'siddharth.verma@college.edu', password: 'Password@123' }
  });
  assert.equal(approvedLogin.status, 200);

  // 4. Faculty (Dr. Meera) creates a quiz, adds MCQ + TF + Short Answer, publishes it
  const facLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'meera.iyer@college.edu', password: 'Password@123' }
  });
  assert.equal(facLogin.status, 200);
  const facCookie = facLogin.cookie;

  // Faculty cannot access Principal dashboard
  const facForbidden = await req('/api/principal/dashboard', { cookie: facCookie });
  assert.equal(facForbidden.status, 403);

  const createQuiz = await req('/api/faculty/quizzes', {
    method: 'POST',
    cookie: facCookie,
    body: {
      title: 'Operating Systems Unit 1 Test',
      description: 'Processes and threads',
      department_id: 1,
      semester: 4,
      duration_minutes: 15,
      passing_percent: 50,
      max_attempts: 1,
      negative_marking: 0.5,
      shuffle_questions: false,
      show_results_immediately: true
    }
  });
  assert.equal(createQuiz.status, 201);
  const newQuizId = createQuiz.data.quiz.id;

  // Cannot publish empty quiz
  const emptyPub = await req(`/api/faculty/quizzes/${newQuizId}`, {
    method: 'PATCH',
    cookie: facCookie,
    body: { status: 'published' }
  });
  assert.equal(emptyPub.status, 400);

  // Add 3 questions (MCQ, TF, Short)
  const addQ = await req(`/api/faculty/quizzes/${newQuizId}/questions`, {
    method: 'POST',
    cookie: facCookie,
    body: {
      questions: [
        {
          type: 'mcq',
          prompt: 'Which memory is volatile?',
          options: ['ROM', 'RAM', 'SSD', 'HDD'],
          correct_answer: 'RAM',
          marks: 2,
          in_bank: true
        },
        {
          type: 'tf',
          prompt: 'Threads inside the same process share heap memory.',
          correct_answer: 'True',
          marks: 2
        },
        {
          type: 'short',
          prompt: 'Name the CPU scheduling algorithm using time slices.',
          correct_answer: 'Round Robin',
          marks: 2
        }
      ]
    }
  });
  assert.equal(addQ.status, 201);
  assert.equal(addQ.data.count, 3);

  const pubQuiz = await req(`/api/faculty/quizzes/${newQuizId}`, {
    method: 'PATCH',
    cookie: facCookie,
    body: { status: 'published' }
  });
  assert.equal(pubQuiz.status, 200);

  // 5. Student (Aarav) logs in, verifies RBAC, takes the quiz with 1 wrong answer (-0.5 negative marking) & 1 tab switch
  const stuLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'aarav.sharma@college.edu', password: 'Password@123' }
  });
  assert.equal(stuLogin.status, 200);
  const stuCookie = stuLogin.cookie;

  const stuForbidden = await req('/api/faculty/dashboard', { cookie: stuCookie });
  assert.equal(stuForbidden.status, 403);

  const stuDash = await req('/api/student/dashboard', { cookie: stuCookie });
  assert.equal(stuDash.status, 200);
  assert.ok(stuDash.data.quizzes.some((q) => q.id === newQuizId));

  const startAttempt = await req(`/api/student/quizzes/${newQuizId}/start`, {
    method: 'POST',
    cookie: stuCookie
  });
  assert.equal(startAttempt.status, 200);
  const attemptId = startAttempt.data.attempt.id;
  const qs = startAttempt.data.questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].correct_answer, undefined);

  const tabRes = await req(`/api/student/attempts/${attemptId}/tab-switch`, {
    method: 'POST',
    cookie: stuCookie
  });
  assert.equal(tabRes.status, 200);
  assert.equal(tabRes.data.tab_switches, 1);

  // Answer Q1 right (2), Q2 wrong (-0.5), Q3 right case-insensitive (2) => 3.5 / 6 = 58.3% (PASS >= 50%)
  const submitRes = await req(`/api/student/attempts/${attemptId}/submit`, {
    method: 'POST',
    cookie: stuCookie,
    body: {
      time_spent_seconds: 120,
      answers: {
        [qs[0].id]: 'RAM',
        [qs[1].id]: 'False',
        [qs[2].id]: 'round robin'
      }
    }
  });
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.data.score, 3.5);
  assert.equal(submitRes.data.max_score, 6);
  assert.equal(submitRes.data.passed, true);

  // Re-starting when max_attempts=1 should fail
  const retryFail = await req(`/api/student/quizzes/${newQuizId}/start`, {
    method: 'POST',
    cookie: stuCookie
  });
  assert.equal(retryFail.status, 400);

  // 6. Faculty inspects attempt, overrides Q2 grade to +1, exports CSV
  const attDetail = await req(`/api/faculty/attempts/${attemptId}`, { cookie: facCookie });
  assert.equal(attDetail.status, 200);
  const q2AnswerId = attDetail.data.answers[1].id;

  const overrideRes = await req(`/api/faculty/attempts/${attemptId}/answers/${q2AnswerId}`, {
    method: 'PATCH',
    cookie: facCookie,
    body: { marks_awarded: 1, faculty_feedback: 'Partial credit granted' }
  });
  assert.equal(overrideRes.status, 200);
  assert.equal(overrideRes.data.score, 5);

  const csvRes = await req(`/api/faculty/quizzes/${newQuizId}/export.csv`, { cookie: facCookie });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.data.includes('Aarav Sharma'));

  // 7. Principal dashboard & audit trail
  const prinDash = await req('/api/principal/dashboard', { cookie: prinCookie });
  assert.equal(prinDash.status, 200);
  assert.ok(prinDash.data.departmentMetrics.length >= 4);

  const auditRes = await req('/api/principal/audit-logs', { cookie: prinCookie });
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.data.logs.some((l) => l.action === 'GRADES_EXPORTED'));
});
