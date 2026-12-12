import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.js';

export function initDb(
  dbPath = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'quiz_portal.db')
) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      head_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'faculty', 'principal')),
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      roll_no TEXT,
      semester INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'pending', 'suspended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      semester INTEGER NOT NULL DEFAULT 1,
      faculty_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      semester INTEGER,
      faculty_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      duration_minutes INTEGER NOT NULL DEFAULT 20,
      passing_percent INTEGER NOT NULL DEFAULT 50,
      max_attempts INTEGER NOT NULL DEFAULT 1,
      negative_marking REAL NOT NULL DEFAULT 0,
      shuffle_questions INTEGER NOT NULL DEFAULT 0,
      show_results_immediately INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'closed', 'flagged')),
      starts_at TEXT,
      ends_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER REFERENCES quizzes(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      faculty_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('mcq', 'tf', 'short')),
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      correct_answer TEXT NOT NULL,
      marks REAL NOT NULL DEFAULT 1,
      explanation TEXT,
      in_bank INTEGER NOT NULL DEFAULT 0,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      submitted_at TEXT,
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      score REAL NOT NULL DEFAULT 0,
      max_score REAL NOT NULL DEFAULT 0,
      percentage REAL NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      tab_switches INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress', 'submitted')),
      question_order_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS attempt_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      selected_answer TEXT,
      is_correct INTEGER NOT NULL DEFAULT 0,
      marks_awarded REAL NOT NULL DEFAULT 0,
      manually_graded INTEGER NOT NULL DEFAULT 0,
      faculty_feedback TEXT
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_role TEXT NOT NULL DEFAULT 'all' CHECK(target_role IN ('all', 'student', 'faculty')),
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount === 0) {
    seedDatabase(db);
  }

  return db;
}

export function logAudit(db, userId, action, entityType = null, entityId = null, details = null) {
  db.prepare(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(userId ?? null, action, entityType, entityId, details);
}

function seedDatabase(db) {
  const defaultPass = hashPassword('Password@123');

  // 1. Departments
  const insertDept = db.prepare(
    `INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)`
  );
  const cseId = insertDept.run('CSE', 'Computer Science & Engineering', 'Dr. Meera Iyer').lastInsertRowid;
  const eceId = insertDept.run('ECE', 'Electronics & Communication', 'Prof. Arvind Menon').lastInsertRowid;
  const mechId = insertDept.run('MECH', 'Mechanical Engineering', 'Dr. Vikram Rao').lastInsertRowid;
  const bbaId = insertDept.run('MBA', 'Management & Business Studies', 'Dr. Kavita Nair').lastInsertRowid;

  // 2. Users: Principal, Faculty, Students
  const insertUser = db.prepare(
    `INSERT INTO users (name, email, password_hash, role, department_id, roll_no, semester, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const principalId = insertUser.run(
    'Dr. Rajeshwari Kulkarni',
    'principal@college.edu',
    defaultPass,
    'principal',
    null,
    'PRIN-001',
    null,
    'active'
  ).lastInsertRowid;

  const facCseId = insertUser.run(
    'Dr. Meera Iyer',
    'meera.iyer@college.edu',
    defaultPass,
    'faculty',
    cseId,
    'FAC-CSE-01',
    null,
    'active'
  ).lastInsertRowid;

  const facEceId = insertUser.run(
    'Prof. Arvind Menon',
    'arvind.menon@college.edu',
    defaultPass,
    'faculty',
    eceId,
    'FAC-ECE-02',
    null,
    'active'
  ).lastInsertRowid;

  const facMbaId = insertUser.run(
    'Dr. Kavita Nair',
    'kavita.nair@college.edu',
    defaultPass,
    'faculty',
    bbaId,
    'FAC-MBA-03',
    null,
    'active'
  ).lastInsertRowid;

  // Pending faculty signup for Principal approval demo
  insertUser.run(
    'Prof. Siddharth Verma',
    'siddharth.verma@college.edu',
    defaultPass,
    'faculty',
    mechId,
    'FAC-MECH-04',
    null,
    'pending'
  );

  // Students
  const s1 = insertUser.run('Aarav Sharma', 'aarav.sharma@college.edu', defaultPass, 'student', cseId, '24CSE101', 4, 'active').lastInsertRowid;
  const s2 = insertUser.run('Diya Patel', 'diya.patel@college.edu', defaultPass, 'student', cseId, '24CSE102', 4, 'active').lastInsertRowid;
  const s3 = insertUser.run('Rohan Deshmukh', 'rohan.d@college.edu', defaultPass, 'student', cseId, '24CSE103', 4, 'active').lastInsertRowid;
  const s4 = insertUser.run('Ananya Krishnan', 'ananya.k@college.edu', defaultPass, 'student', cseId, '24CSE104', 4, 'active').lastInsertRowid;
  const s5 = insertUser.run('Karthik Reddy', 'karthik.r@college.edu', defaultPass, 'student', eceId, '24ECE201', 4, 'active').lastInsertRowid;
  const s6 = insertUser.run('Sneha Gupta', 'sneha.g@college.edu', defaultPass, 'student', eceId, '24ECE202', 4, 'active').lastInsertRowid;
  const s7 = insertUser.run('Aditya Joshi', 'aditya.j@college.edu', defaultPass, 'student', bbaId, '24MBA301', 2, 'active').lastInsertRowid;

  // 3. Subjects
  const insertSubj = db.prepare(
    `INSERT INTO subjects (code, name, department_id, semester, faculty_id) VALUES (?, ?, ?, ?, ?)`
  );
  const subDsId = insertSubj.run('CS401', 'Data Structures & Algorithms', cseId, 4, facCseId).lastInsertRowid;
  const subDbmsId = insertSubj.run('CS402', 'Database Management Systems', cseId, 4, facCseId).lastInsertRowid;
  const subSigId = insertSubj.run('EC401', 'Digital Signal Processing', eceId, 4, facEceId).lastInsertRowid;
  const subFinId = insertSubj.run('MB201', 'Corporate Finance & Analytics', bbaId, 2, facMbaId).lastInsertRowid;

  // 4. Quizzes
  const insertQuiz = db.prepare(
    `INSERT INTO quizzes (
      title, description, subject_id, department_id, semester, faculty_id,
      duration_minutes, passing_percent, max_attempts, negative_marking,
      shuffle_questions, show_results_immediately, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // Quiz 1: Published & Live (CSE Sem 4) - Aarav hasn't taken yet? Wait: let's have 1 taken and 2 live!
  const qDbmsId = insertQuiz.run(
    'DBMS Mid-Term Assessment: Normalization & SQL',
    'Covers 1NF through BCNF, relational algebra, transactions, and indexing concepts.',
    subDbmsId,
    cseId,
    4,
    facCseId,
    15,
    50,
    2,
    0.25,
    1,
    1,
    'published'
  ).lastInsertRowid;

  const qDsId = insertQuiz.run(
    'Trees, Graphs & Asymptotic Complexity',
    'Weekly formative assessment on binary search trees, BFS/DFS, and time-space bounds.',
    subDsId,
    cseId,
    4,
    facCseId,
    20,
    60,
    1,
    0,
    0,
    1,
    'published'
  ).lastInsertRowid;

  const qEceId = insertQuiz.run(
    'Discrete Fourier Transform & Z-Transform Quiz',
    'Evaluate frequency-domain properties and LTI system stability.',
    subSigId,
    eceId,
    4,
    facEceId,
    15,
    50,
    1,
    0,
    1,
    1,
    'published'
  ).lastInsertRowid;

  const qGeneralId = insertQuiz.run(
    'College-Wide Academic Integrity & Research Methods',
    'Mandatory orientation quiz open to all departments and semesters.',
    null,
    null,
    null,
    facMbaId,
    10,
    60,
    3,
    0,
    0,
    1,
    'published'
  ).lastInsertRowid;

  const qDraftId = insertQuiz.run(
    'OS Process Scheduling & Deadlocks (Draft)',
    'Upcoming module evaluation currently being finalized.',
    subDsId,
    cseId,
    4,
    facCseId,
    25,
    50,
    1,
    0,
    1,
    1,
    'draft'
  ).lastInsertRowid;

  // 5. Questions
  const insertQ = db.prepare(
    `INSERT INTO questions (quiz_id, subject_id, faculty_id, type, prompt, options_json, correct_answer, marks, explanation, in_bank, order_index)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // DBMS Quiz Questions
  const q1 = insertQ.run(
    qDbmsId, subDbmsId, facCseId, 'mcq',
    'Which normal form eliminates transitive functional dependencies of non-prime attributes on a candidate key?',
    JSON.stringify(['First Normal Form (1NF)', 'Second Normal Form (2NF)', 'Third Normal Form (3NF)', 'Fourth Normal Form (4NF)']),
    'Third Normal Form (3NF)', 2,
    '3NF requires that no non-prime attribute is transitively dependent on any candidate key.', 1, 1
  ).lastInsertRowid;

  const q2 = insertQ.run(
    qDbmsId, subDbmsId, facCseId, 'mcq',
    'In ACID properties of database transactions, what does Isolation guarantee?',
    JSON.stringify([
      'Committed changes survive power failure',
      'Concurrent transactions execute without interfering with each other’s intermediate state',
      'Every transaction leaves the database in a valid constraint state',
      'Either all operations succeed or none are applied'
    ]),
    'Concurrent transactions execute without interfering with each other’s intermediate state', 2,
    'Isolation ensures intermediate uncommitted states are hidden from other concurrent transactions.', 1, 2
  ).lastInsertRowid;

  const q3 = insertQ.run(
    qDbmsId, subDbmsId, facCseId, 'tf',
    'True or False: Every relation in Boyce-Codd Normal Form (BCNF) is automatically in Third Normal Form (3NF).',
    JSON.stringify(['True', 'False']),
    'True', 1,
    'BCNF is strictly stronger than 3NF; any BCNF schema satisfies 3NF.', 1, 3
  ).lastInsertRowid;

  const q4 = insertQ.run(
    qDbmsId, subDbmsId, facCseId, 'short',
    'Which SQL clause is used to filter groups created by a GROUP BY statement?',
    JSON.stringify([]),
    'HAVING', 2,
    'WHERE filters individual rows before grouping, whereas HAVING filters aggregated groups.', 1, 4
  ).lastInsertRowid;

  const q5 = insertQ.run(
    qDbmsId, subDbmsId, facCseId, 'mcq',
    'Which index structure is most commonly used by relational databases for efficient range queries?',
    JSON.stringify(['Hash Table', 'B+ Tree', 'Heap File', 'Bloom Filter']),
    'B+ Tree', 2,
    'B+ Trees keep keys sorted in leaf nodes linked sequentially, enabling fast range scans.', 1, 5
  ).lastInsertRowid;

  // DS Quiz Questions
  const ds1 = insertQ.run(
    qDsId, subDsId, facCseId, 'mcq',
    'What is the worst-case time complexity of searching for an element in a balanced Binary Search Tree (such as an AVL tree) with n nodes?',
    JSON.stringify(['O(1)', 'O(log n)', 'O(n)', 'O(n log n)']),
    'O(log n)', 2,
    'Height-balanced BSTs keep tree height bounded by O(log n).', 1, 1
  ).lastInsertRowid;

  const ds2 = insertQ.run(
    qDsId, subDsId, facCseId, 'mcq',
    'Which graph traversal algorithm guarantees finding the shortest path in terms of number of edges in an unweighted graph?',
    JSON.stringify(['Depth-First Search (DFS)', 'Breadth-First Search (BFS)', 'Prim’s Algorithm', 'Topological Sort']),
    'Breadth-First Search (BFS)', 2,
    'BFS explores vertices layer by layer in increasing order of edge distance.', 1, 2
  ).lastInsertRowid;

  const ds3 = insertQ.run(
    qDsId, subDsId, facCseId, 'tf',
    'True or False: Inorder traversal of a valid Binary Search Tree always produces keys in non-decreasing sorted order.',
    JSON.stringify(['True', 'False']),
    'True', 1,
    'Left subtree <= root <= right subtree yields sorted order during inorder traversal.', 1, 3
  ).lastInsertRowid;

  const ds4 = insertQ.run(
    qDsId, subDsId, facCseId, 'short',
    'What data structure (LIFO) is primarily used to implement iterative Depth-First Search?',
    JSON.stringify([]),
    'Stack', 2,
    'DFS uses a Last-In-First-Out Stack (explicitly or via the call stack).', 1, 4
  ).lastInsertRowid;

  // ECE Quiz Questions
  const ec1 = insertQ.run(
    qEceId, subSigId, facEceId, 'mcq',
    'An LTI discrete-time system is BIBO stable if and only if all poles of its Z-transform H(z) lie:',
    JSON.stringify([
      'Outside the unit circle',
      'Strictly inside the unit circle',
      'On the imaginary axis',
      'At the origin only'
    ]),
    'Strictly inside the unit circle', 2,
    'For causal LTI systems, poles must satisfy |z| < 1 for BIBO stability.', 1, 1
  ).lastInsertRowid;

  const ec2 = insertQ.run(
    qEceId, subSigId, facEceId, 'tf',
    'True or False: The Fast Fourier Transform (FFT) computes the N-point DFT in O(N log N) operations.',
    JSON.stringify(['True', 'False']),
    'True', 2,
    'Cooley-Tukey FFT reduces DFT complexity from O(N^2) to O(N log N).', 1, 2
  ).lastInsertRowid;

  // General Quiz Questions
  insertQ.run(
    qGeneralId, null, facMbaId, 'tf',
    'True or False: Paraphrasing another author’s argument without citation is still considered plagiarism.',
    JSON.stringify(['True', 'False']),
    'True', 2,
    'Ideas and arguments derived from external sources must always be cited.', 0, 1
  );
  insertQ.run(
    qGeneralId, null, facMbaId, 'mcq',
    'Which section of a research paper summarizes the methodology, key findings, and significance in 150-250 words?',
    JSON.stringify(['Literature Review', 'Abstract', 'Appendix', 'Bibliography']),
    'Abstract', 2,
    'The Abstract provides a concise overview of the study.', 0, 2
  );

  // Draft quiz question
  insertQ.run(
    qDraftId, subDsId, facCseId, 'mcq',
    'Which CPU scheduling algorithm can cause starvation for long processes?',
    JSON.stringify(['Round Robin', 'First-Come First-Served', 'Shortest Job First (SJF)', 'Fair Share']),
    'Shortest Job First (SJF)', 2,
    'Continuous arrival of shorter jobs can indefinitely delay longer processes.', 1, 1
  );

  // Extra question bank item (not attached to a quiz)
  insertQ.run(
    null, subDbmsId, facCseId, 'mcq',
    'Which SQL command removes all rows from a table without logging individual row deletions?',
    JSON.stringify(['DELETE', 'DROP', 'TRUNCATE', 'REMOVE']),
    'TRUNCATE', 2,
    'TRUNCATE deallocates data pages rapidly compared to row-by-row DELETE.', 1, 0
  );

  // 6. Seed realistic completed attempts for analytics & leaderboards
  const insertAttempt = db.prepare(
    `INSERT INTO attempts (quiz_id, student_id, started_at, submitted_at, time_spent_seconds, score, max_score, percentage, passed, tab_switches, status, question_order_json)
     VALUES (?, ?, datetime('now', ?), datetime('now', ?), ?, ?, ?, ?, ?, ?, 'submitted', ?)`
  );
  const insertAnswer = db.prepare(
    `INSERT INTO attempt_answers (attempt_id, question_id, selected_answer, is_correct, marks_awarded)
     VALUES (?, ?, ?, ?, ?)`
  );

  // Seed DS Quiz attempts for CSE students (Aarav, Diya, Rohan, Ananya)
  const dsQuestions = [
    { id: ds1, ans: 'O(log n)', marks: 2 },
    { id: ds2, ans: 'Breadth-First Search (BFS)', marks: 2 },
    { id: ds3, ans: 'True', marks: 1 },
    { id: ds4, ans: 'Stack', marks: 2 }
  ];
  const dsOrder = JSON.stringify(dsQuestions.map((x) => x.id));

  const studentDsPerf = [
    { sid: s1, offsetStart: '-2 days', offsetEnd: '-2 days', time: 420, tabs: 0, picks: ['O(log n)', 'Breadth-First Search (BFS)', 'True', 'Stack'] },
    { sid: s2, offsetStart: '-2 days', offsetEnd: '-2 days', time: 510, tabs: 0, picks: ['O(log n)', 'Breadth-First Search (BFS)', 'True', 'Queue'] },
    { sid: s3, offsetStart: '-1 day', offsetEnd: '-1 day', time: 690, tabs: 3, picks: ['O(n)', 'Depth-First Search (DFS)', 'True', 'Queue'] },
    { sid: s4, offsetStart: '-1 day', offsetEnd: '-1 day', time: 380, tabs: 0, picks: ['O(log n)', 'Breadth-First Search (BFS)', 'False', 'Stack'] }
  ];

  for (const row of studentDsPerf) {
    let score = 0;
    const maxScore = 7;
    const ansRows = dsQuestions.map((q, idx) => {
      const pick = row.picks[idx];
      const ok = pick.trim().toLowerCase() === q.ans.trim().toLowerCase();
      const awarded = ok ? q.marks : 0;
      score += awarded;
      return { qid: q.id, pick, ok: ok ? 1 : 0, awarded };
    });
    const pct = Math.round((score / maxScore) * 1000) / 10;
    const passed = pct >= 60 ? 1 : 0;
    const attId = insertAttempt.run(
      qDsId, row.sid, row.offsetStart, row.offsetEnd, row.time, score, maxScore, pct, passed, row.tabs, dsOrder
    ).lastInsertRowid;
    for (const a of ansRows) {
      insertAnswer.run(attId, a.qid, a.pick, a.ok, a.awarded);
    }
  }

  // Seed DBMS Quiz attempts for Diya and Rohan (leaving Aarav free to take DBMS live in demo!)
  const dbmsQuestions = [
    { id: q1, ans: 'Third Normal Form (3NF)', marks: 2 },
    { id: q2, ans: 'Concurrent transactions execute without interfering with each other’s intermediate state', marks: 2 },
    { id: q3, ans: 'True', marks: 1 },
    { id: q4, ans: 'HAVING', marks: 2 },
    { id: q5, ans: 'B+ Tree', marks: 2 }
  ];
  const dbmsOrder = JSON.stringify(dbmsQuestions.map((x) => x.id));
  const studentDbmsPerf = [
    { sid: s2, offsetStart: '-3 hours', offsetEnd: '-3 hours', time: 540, tabs: 0, picks: ['Third Normal Form (3NF)', 'Concurrent transactions execute without interfering with each other’s intermediate state', 'True', 'HAVING', 'B+ Tree'] },
    { sid: s3, offsetStart: '-2 hours', offsetEnd: '-2 hours', time: 710, tabs: 2, picks: ['Second Normal Form (2NF)', 'Either all operations succeed or none are applied', 'False', 'WHERE', 'Hash Table'] },
    { sid: s4, offsetStart: '-1 hour', offsetEnd: '-1 hour', time: 495, tabs: 1, picks: ['Third Normal Form (3NF)', 'Concurrent transactions execute without interfering with each other’s intermediate state', 'True', 'WHERE', 'B+ Tree'] }
  ];

  for (const row of studentDbmsPerf) {
    let score = 0;
    const maxScore = 9;
    const ansRows = dbmsQuestions.map((q, idx) => {
      const pick = row.picks[idx];
      const ok = pick.trim().toLowerCase() === q.ans.trim().toLowerCase();
      const awarded = ok ? q.marks : -0.25;
      score += awarded;
      return { qid: q.id, pick, ok: ok ? 1 : 0, awarded };
    });
    score = Math.max(0, Math.round(score * 100) / 100);
    const pct = Math.round((score / maxScore) * 1000) / 10;
    const passed = pct >= 50 ? 1 : 0;
    const attId = insertAttempt.run(
      qDbmsId, row.sid, row.offsetStart, row.offsetEnd, row.time, score, maxScore, pct, passed, row.tabs, dbmsOrder
    ).lastInsertRowid;
    for (const a of ansRows) {
      insertAnswer.run(attId, a.qid, a.pick, a.ok, a.awarded);
    }
  }

  // Seed ECE Quiz attempts for Karthik & Sneha
  const eceOrder = JSON.stringify([ec1, ec2]);
  const eceAtt1 = insertAttempt.run(qEceId, s5, '-5 hours', '-5 hours', 310, 4, 4, 100, 1, 0, eceOrder).lastInsertRowid;
  insertAnswer.run(eceAtt1, ec1, 'Strictly inside the unit circle', 1, 2);
  insertAnswer.run(eceAtt1, ec2, 'True', 1, 2);

  const eceAtt2 = insertAttempt.run(qEceId, s6, '-4 hours', '-4 hours', 415, 2, 4, 50, 1, 1, eceOrder).lastInsertRowid;
  insertAnswer.run(eceAtt2, ec1, 'Outside the unit circle', 0, 0);
  insertAnswer.run(eceAtt2, ec2, 'True', 1, 2);

  // Seed General Quiz attempt for Aditya (MBA)
  const genOrder = JSON.stringify([12, 13]);
  const genAtt = insertAttempt.run(qGeneralId, s7, '-1 day', '-1 day', 185, 4, 4, 100, 1, 0, genOrder).lastInsertRowid;
  insertAnswer.run(genAtt, 12, 'True', 1, 2);
  insertAnswer.run(genAtt, 13, 'Abstract', 1, 2);

  // 7. Announcements
  const insertAnn = db.prepare(
    `INSERT INTO announcements (title, body, author_id, target_role, department_id, pinned) VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertAnn.run(
    'Mid-Semester Internal Assessments Window Open',
    'All department quizzes for Semester 2 and Semester 4 are now live. Ensure stable internet and avoid switching browser tabs during timed assessments.',
    principalId, 'all', null, 1
  );
  insertAnn.run(
    'CS402 DBMS Quiz Negative Marking Reminder',
    'Note that the DBMS Mid-Term carries a -0.25 deduction for incorrect responses. Review the question palette carefully before final submission.',
    facCseId, 'student', cseId, 0
  );
  insertAnn.run(
    'Faculty Question Bank Standardization',
    'Please tag reusable items to the Subject Question Bank and include concise answer explanations for student post-quiz review.',
    principalId, 'faculty', null, 0
  );

  // 8. Audit logs
  logAudit(db, principalId, 'SYSTEM_INITIALIZED', 'system', null, 'College Quiz Portal initialized with 4 departments and academic data.');
  logAudit(db, facCseId, 'QUIZ_PUBLISHED', 'quiz', Number(qDbmsId), 'Published DBMS Mid-Term Assessment: Normalization & SQL');
  logAudit(db, facEceId, 'QUIZ_PUBLISHED', 'quiz', Number(qEceId), 'Published Discrete Fourier Transform & Z-Transform Quiz');
}
