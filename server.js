/**
 * Sowaka Performance Evaluation Tool
 * Zero-dependency Node.js backend (built-in http + fs only).
 *
 * Data model (see README.md for full rationale):
 *   companies        { id, name }
 *   users            { id, companyId, name, email, title, role, managerId }
 *                      role: 'employee' | 'manager' | 'hr'
 *                      a user can be BOTH someone's manager and someone else's report
 *                      (e.g. Priya is a manager to 6 people and a report to Rohan)
 *   parameters       { id, name, description }   -- global, fixed set of 5
 *   feedbackEntries  { id, companyId, employeeId, givenById, month, parameterId, score, comment }
 *                      one row per (employee, parameter, month) given by a specific manager
 *
 * "Submitted for a cycle" = an employee has all 5 parameter rows for that month
 * from their current manager.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, 'data', 'db.json');
const SEED_PATH = path.join(__dirname, 'data', 'db.seed.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;

// ---------- tiny file-backed "database" ----------
function loadDb() {
  if (!fs.existsSync(DB_PATH)) {
    fs.copyFileSync(SEED_PATH, DB_PATH);
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
}
function saveDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

// ---------- helpers ----------
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = '';
    req.on('data', (c) => (chunks += c));
    req.on('end', () => {
      if (!chunks) return resolve({});
      try {
        resolve(JSON.parse(chunks));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function directReports(db, managerId) {
  return db.users.filter((u) => u.managerId === managerId);
}

function userPublic(u) {
  if (!u) return null;
  const { name, id, companyId, title, role, managerId, email } = u;
  return { id, companyId, name, email, title, role, managerId };
}

// current + trailing months available for a company, derived from data (no hardcoded "today")
function monthsWithData(db, companyId) {
  const months = new Set(
    db.feedbackEntries.filter((f) => f.companyId === companyId).map((f) => f.month)
  );
  return Array.from(months).sort();
}

// Given a manager, for a given month, work out submitted / pending per direct report.
function cycleStatusForManager(db, managerId, month) {
  const reports = directReports(db, managerId);
  const parameterIds = db.parameters.map((p) => p.id);
  return reports.map((r) => {
    const entries = db.feedbackEntries.filter(
      (f) => f.employeeId === r.id && f.givenById === managerId && f.month === month
    );
    const coveredParams = new Set(entries.map((e) => e.parameterId));
    const submitted = parameterIds.every((pid) => coveredParams.has(pid));
    return {
      employee: userPublic(r),
      submitted,
      parametersDone: coveredParams.size,
      parametersTotal: parameterIds.length,
    };
  });
}

// ---------- route handlers ----------
const routes = [];
function route(method, matcher, handler) {
  routes.push({ method, matcher, handler });
}

route('POST', '/api/login', async (req, res, body) => {
  const db = loadDb();
  const email = (body.email || '').trim().toLowerCase();
  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user) return sendJson(res, 404, { error: 'No user found with that email in this pilot.' });
  const company = db.companies.find((c) => c.id === user.companyId);
  const reports = directReports(db, user.id);
  sendJson(res, 200, {
    user: userPublic(user),
    company,
    isManager: reports.length > 0,
    directReportCount: reports.length,
  });
});

route('GET', /^\/api\/parameters$/, async (req, res) => {
  const db = loadDb();
  sendJson(res, 200, db.parameters);
});

route('GET', /^\/api\/users\/(?<id>[^/]+)$/, async (req, res, body, params) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === params.id);
  if (!user) return sendJson(res, 404, { error: 'User not found' });
  sendJson(res, 200, userPublic(user));
});

// direct reports of a manager
route('GET', /^\/api\/users\/(?<id>[^/]+)\/reports$/, async (req, res, body, params) => {
  const db = loadDb();
  const reports = directReports(db, params.id).map(userPublic);
  sendJson(res, 200, reports);
});

// feedback an employee has received, grouped by month + parameter (for "my scores over time")
route('GET', /^\/api\/users\/(?<id>[^/]+)\/feedback-history$/, async (req, res, body, params) => {
  const db = loadDb();
  const entries = db.feedbackEntries
    .filter((f) => f.employeeId === params.id)
    .sort((a, b) => a.month.localeCompare(b.month));

  const byMonth = {};
  for (const e of entries) {
    if (!byMonth[e.month]) byMonth[e.month] = [];
    const param = db.parameters.find((p) => p.id === e.parameterId);
    byMonth[e.month].push({
      parameterId: e.parameterId,
      parameterName: param ? param.name : e.parameterId,
      score: e.score,
      comment: e.comment,
      givenById: e.givenById,
    });
  }
  const months = Object.keys(byMonth).sort();

  // trend per parameter, for simple sparkline rendering on the frontend
  const trendByParameter = {};
  for (const p of db.parameters) {
    trendByParameter[p.id] = months.map((m) => {
      const found = (byMonth[m] || []).find((x) => x.parameterId === p.id);
      return found ? found.score : null;
    });
  }

  sendJson(res, 200, { months, byMonth, trendByParameter, parameters: db.parameters });
});

// feedback a manager has ALREADY given to a specific report for a month (to prefill / show submitted state)
route(
  'GET',
  /^\/api\/feedback\/given$/,
  async (req, res, body, params, query) => {
    const db = loadDb();
    const { managerId, employeeId, month } = query;
    const entries = db.feedbackEntries.filter(
      (f) =>
        f.givenById === managerId &&
        f.employeeId === employeeId &&
        (!month || f.month === month)
    );
    sendJson(res, 200, entries);
  }
);

// submit/overwrite this month's feedback for one employee, all 5 parameters at once
route('POST', /^\/api\/feedback$/, async (req, res, body) => {
  const db = loadDb();
  const { employeeId, givenById, month, entries } = body;

  if (!employeeId || !givenById || !month || !Array.isArray(entries)) {
    return sendJson(res, 400, { error: 'employeeId, givenById, month and entries[] are required' });
  }
  const employee = db.users.find((u) => u.id === employeeId);
  const manager = db.users.find((u) => u.id === givenById);
  if (!employee || !manager) return sendJson(res, 404, { error: 'Employee or manager not found' });
  if (employee.managerId !== givenById) {
    return sendJson(res, 403, { error: 'You are not this person\'s current manager' });
  }
  const validParamIds = new Set(db.parameters.map((p) => p.id));
  for (const e of entries) {
    if (!validParamIds.has(e.parameterId)) {
      return sendJson(res, 400, { error: `Unknown parameter: ${e.parameterId}` });
    }
    if (typeof e.score !== 'number' || e.score < 1 || e.score > 5) {
      return sendJson(res, 400, { error: 'Scores must be a number between 1 and 5' });
    }
  }

  // remove any existing rows for this (employee, manager, month) then re-insert - keeps it idempotent
  db.feedbackEntries = db.feedbackEntries.filter(
    (f) => !(f.employeeId === employeeId && f.givenById === givenById && f.month === month)
  );
  for (const e of entries) {
    db.feedbackEntries.push({
      id: crypto.randomBytes(6).toString('hex'),
      companyId: employee.companyId,
      employeeId,
      givenById,
      month,
      parameterId: e.parameterId,
      score: e.score,
      comment: e.comment || '',
    });
  }
  saveDb(db);
  sendJson(res, 200, { ok: true });
});

// HR: full roster for a company
route('GET', /^\/api\/companies\/(?<id>[^/]+)\/users$/, async (req, res, body, params) => {
  const db = loadDb();
  sendJson(res, 200, db.users.filter((u) => u.companyId === params.id).map(userPublic));
});

// HR: which months have any data, for the month picker
route('GET', /^\/api\/companies\/(?<id>[^/]+)\/months$/, async (req, res, body, params) => {
  const db = loadDb();
  sendJson(res, 200, monthsWithData(db, params.id));
});

// HR: submission status for the whole company for a given month, grouped by manager
route(
  'GET',
  /^\/api\/companies\/(?<id>[^/]+)\/cycle-status$/,
  async (req, res, body, params, query) => {
    const db = loadDb();
    const month = query.month;
    if (!month) return sendJson(res, 400, { error: 'month query param required, e.g. 2026-06' });

    const managers = db.users.filter(
      (u) => u.companyId === params.id && directReports(db, u.id).length > 0
    );

    const result = managers.map((m) => {
      const statuses = cycleStatusForManager(db, m.id, month);
      const pendingCount = statuses.filter((s) => !s.submitted).length;
      return {
        manager: userPublic(m),
        reports: statuses,
        pendingCount,
        totalReports: statuses.length,
      };
    });

    sendJson(res, 200, { month, managers: result });
  }
);

// ---------- static file serving ----------
const MIME = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
};

function serveStatic(req, res) {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  try {
    const [urlPath, queryString] = req.url.split('?');
    const query = {};
    if (queryString) {
      for (const pair of queryString.split('&')) {
        const [k, v] = pair.split('=');
        if (k) query[decodeURIComponent(k)] = decodeURIComponent(v || '');
      }
    }

    if (urlPath.startsWith('/api/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        let params = {};
        let matched = false;
        if (r.matcher instanceof RegExp) {
          const m = urlPath.match(r.matcher);
          if (m) {
            matched = true;
            params = m.groups || {};
          }
        } else if (typeof r.matcher === 'string') {
          matched = r.matcher === urlPath;
        }
        if (matched) {
          const body = req.method === 'POST' ? await readBody(req) : {};
          return await r.handler(req, res, body, params, query);
        }
      }
      return sendJson(res, 404, { error: 'No such route' });
    }

    serveStatic(req, res);
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'Internal server error', detail: String(err) });
  }
});

server.listen(PORT, () => {
  console.log(`Sowaka feedback tool running at http://localhost:${PORT}`);
});
