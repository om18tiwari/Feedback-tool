async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function saveSession(data) {
  sessionStorage.setItem('sowaka_session', JSON.stringify(data));
}
function getSession() {
  const raw = sessionStorage.getItem('sowaka_session');
  return raw ? JSON.parse(raw) : null;
}
function clearSession() {
  sessionStorage.removeItem('sowaka_session');
}
function requireSession(role) {
  const s = getSession();
  if (!s) { location.href = '/index.html'; return null; }
  if (role && s.user.role !== role && !(role === 'employee' && s.user.role === 'manager')) {
    location.href = '/index.html';
    return null;
  }
  return s;
}
function monthLabel(m) {
  // m = "2026-06"
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1, 1);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function initials(name) {
  return name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}
