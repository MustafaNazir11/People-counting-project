// @ts-check
// Kuwait has two locations (one without footfall), India one, Bahrain a store without a location.
const STORES = [
  { id: 1, name: 'Alpha', country_code: 'KW', location: 'Avenues' },
  { id: 2, name: 'Beta', country_code: 'KW', location: ' avenues ' },
  { id: 3, name: 'Gamma', country_code: 'KW', location: 'Marina' },
  { id: 4, name: 'Delta', country_code: 'IN', location: 'Pune' },
  { id: 5, name: 'Epsilon', country_code: 'BH', location: null },
].map((s) => ({ ...s, is_active: true }));
const PER_DAY = { 1: 10, 2: 20, 4: 5, 5: 1 }; // sensor id = store id; seven days are shown
const MALE_PER_DAY = { 1: 4, 2: 5, 4: 5, 5: 0 }; // null = the API gives no gender split

const days = (start, end) => {
  const list = [];
  for (let d = Date.parse(start); d <= Date.parse(end); d += 86400000) list.push(new Date(d).toISOString().slice(0, 10));
  return list;
};

function report({ start_date, end_date, line_keys, metrics }, male) {
  return {
    start_date, end_date, generated_at_local: `${end_date}T23:59:00`,
    lines: line_keys.map(({ sensor_id, line_uuid }) => {
      const n = PER_DAY[sensor_id] ?? 0;
      const entries = n * days(start_date, end_date).length;
      return {
        sensor_id, line_uuid, latest_reading_at: null,
        metrics: metrics.includes('daily_footfall') ? { daily: days(start_date, end_date).map((date) => ({ date, entries: n, readings: n ? 1 : 0 })) }
          : metrics.includes('hourly_footfall') ? { hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, entries: hour ? 0 : n })) }
            : { entries, male: male[sensor_id] === null ? null : (male[sensor_id] ?? 0) * days(start_date, end_date).length },
      };
    }),
  };
}

// Opens the organization Overview against a mocked API; returns the paths requested so far.
export async function openOverview(page, { language = 'en', male = MALE_PER_DAY } = {}) {
  const requests = [];
  await page.addInitScript((lang) => {
    sessionStorage.setItem('access_token', 'test');
    sessionStorage.setItem('auth_user', JSON.stringify({ id: 1, name: 'Admin', email: 'admin@example.com', role: 'org_admin' }));
    localStorage.setItem('language', lang);
  }, language);
  await page.route('http://127.0.0.1:8000/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    requests.push(path);
    const json = path === '/account/directory' ? { organization: 'Test Org', stores: STORES, users: [] }
      : path === '/sensors/' ? STORES.map((s) => ({ id: s.id, name: `S${s.id}`, store_id: s.id, status: 'online', is_enabled: true }))
        : path === '/reports/lines' ? { lines: STORES.map((s) => ({ sensor_id: s.id, line_uuid: 'a', line_name: 'Door' })) }
          : path === '/reports/preview' ? report(request.postDataJSON(), male)
            : { logs: [] };
    return route.fulfill({ json, headers });
  });
  await page.goto('/');
  return requests;
}
