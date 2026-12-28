{
const COLORS = ['#e8553e', '#1f7a6d', '#6b4bd6', '#d99a00', '#0f6fb8', '#c2417a', '#4f7d1c', '#8a5a3c'];
const CATS = [
  { id: 'cafe', ic: '☕', label: 'Cà phê', q: 'nwr["amenity"="cafe"]["name"]' },
  { id: 'tea', ic: '🧋', label: 'Trà sữa', q: 'nwr["cuisine"~"bubble_tea|tea"]["name"];nwr["shop"="beverages"]["name"];nwr["amenity"="cafe"]["name"~"trà sữa|tea|milk",i]' },
  { id: 'food', ic: '🍜', label: 'Ăn uống', q: 'nwr["amenity"~"^(restaurant|fast_food|food_court)$"]["name"]' },
  { id: 'beer', ic: '🍺', label: 'Bia, nhậu', q: 'nwr["amenity"~"^(bar|pub|biergarten)$"]["name"];nwr["amenity"="restaurant"]["name"~"bia|nhậu|beer|nướng",i]' },
  { id: 'park', ic: '🌳', label: 'Công viên', q: 'nwr["leisure"="park"]["name"]' },
  { id: 'mall', ic: '🛍️', label: 'TTTM, rạp', q: 'nwr["shop"="mall"]["name"];nwr["amenity"="cinema"]["name"]' }
];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OSRM = 'https://router.project-osrm.org';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = n => (String(n || '').trim().charAt(0) || '?').toUpperCase();
const isDesk = () => matchMedia('(min-width: 820px)').matches;

let people = [], cat = 'cafe', picking = false, results = [], selected = 0;
try { const s = JSON.parse(localStorage.getItem('hgd') || '{}'); people = s.people || []; cat = s.cat || cat; } catch (e) {}
const save = () => { try { localStorage.setItem('hgd', JSON.stringify({ people, cat })); } catch (e) {} };

// ================= Bản đồ =================
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([21.0285, 105.8542], 12);
L.control.zoom({ position: 'topright' }).addTo(map);
const BASES = [
  ['Đường phố', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', 'Bản đồ &copy; Esri, HERE, Garmin, &copy; OpenStreetMap', {}],
  ['OpenStreetMap', 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png', '&copy; OpenStreetMap France &copy; OpenStreetMap', { subdomains: 'abc' }],
  ['Vệ tinh', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Ảnh &copy; Esri, Maxar', {}]
].map(([name, url, attribution, o]) => [name, L.tileLayer(url, Object.assign({ maxZoom: 19, attribution }, o))]);
let baseIdx = 0, tileErrs = 0;
BASES[0][1].addTo(map);
L.control.layers(Object.fromEntries(BASES), null, { position: 'topright' }).addTo(map);
BASES[0][1].on('tileerror', () => {
  if (baseIdx !== 0 || ++tileErrs < 6) return;
  map.removeLayer(BASES[0][1]); baseIdx = 1; BASES[1][1].addTo(map);
});
map.on('baselayerchange', e => { baseIdx = BASES.findIndex(b => b[1] === e.layer); });

const layerPeople = L.layerGroup().addTo(map), layerPlaces = L.layerGroup().addTo(map), layerRoutes = L.layerGroup().addTo(map);
const pinIcon = (i, name) => L.divIcon({ className: '', iconSize: [36, 36], iconAnchor: [18, 36],
  html: `<div class="pin" style="background:${COLORS[i % COLORS.length]}"><b>${esc(initial(name))}</b></div>` });
const placeIcon = (k, sel) => L.divIcon({ className: '', html: `<div class="place${sel ? ' sel' : ''}">${k + 1}</div>`,
  iconSize: sel ? [40, 40] : [28, 28], iconAnchor: sel ? [20, 20] : [14, 14] });

// Căn bản đồ chừa chỗ cho thanh trên + tấm trượt / cột trái
function fit(latlngs, maxZoom = 16) {
  if (!latlngs.length) return;
  const b = L.latLngBounds(latlngs);
  if (isDesk()) map.fitBounds(b, { paddingTopLeft: [430, 60], paddingBottomRight: [70, 40], maxZoom });
  else map.fitBounds(b, { paddingTopLeft: [30, 100], paddingBottomRight: [30, $('sheet').offsetHeight + 20], maxZoom });
}

map.on('click', e => {
  if (!picking) return;
  const p = addPerson(e.latlng.lat, e.latlng.lng, 'Điểm chọn trên bản đồ');
  setPicking(false); reverse(p);
});
function setPicking(on) {
  picking = on; $('pick').classList.toggle('on', on);
  $('pick').querySelector('span').textContent = on ? 'Chạm vào bản đồ…' : 'Chạm trên bản đồ';
  map.getContainer().style.cursor = on ? 'crosshair' : '';
  if (on && !isDesk()) setSheet('peek');
}
$('pick').onclick = () => setPicking(!picking);

// ================= Tìm địa chỉ (Nominatim: chỉ tìm khi bấm) =================
$('sform').onsubmit = async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('q').blur(); status('Đang tìm địa chỉ…');
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=vn&accept-language=vi&q=' + encodeURIComponent(q));
    const list = await r.json();
    $('results').innerHTML = list.length ? list.map((x, i) => {
      const [head, ...rest] = x.display_name.split(', ');
      return `<li tabindex="0" data-i="${i}"><b>${esc(head)}</b><small>${esc(rest.slice(0, 4).join(', '))}</small></li>`;
    }).join('') : '<li>Không thấy địa chỉ này. Thử ghi rõ hơn (phường, quận, tỉnh) hoặc chạm trên bản đồ.</li>';
    $('results').querySelectorAll('li[data-i]').forEach(li => {
      const pick = () => {
        const x = list[+li.dataset.i];
        addPerson(+x.lat, +x.lon, x.display_name);
        $('results').innerHTML = ''; $('q').value = '';
      };
      li.onclick = pick; li.onkeydown = ev => { if (ev.key === 'Enter') pick(); };
    });
    status('');
  } catch (err) { status('Không tìm được (mất mạng?). Thử lại hoặc chạm trên bản đồ.', true); }
};

async function reverse(p) {
  try {
    const x = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=vi&lat=${p.lat}&lon=${p.lon}`)).json();
    if (x.display_name) { p.addr = x.display_name; renderPeople(); save(); }
  } catch (e) {}
}

$('me').onclick = () => {
  if (!navigator.geolocation) return status('Máy này không cho lấy vị trí.', true);
  status('Đang lấy vị trí…');
  navigator.geolocation.getCurrentPosition(pos => {
    const p = addPerson(pos.coords.latitude, pos.coords.longitude, 'Vị trí hiện tại', 'Tôi');
    reverse(p); status('');
  }, () => status('Chưa lấy được vị trí. Hãy cho phép quyền vị trí hoặc gõ địa chỉ.', true), { enableHighAccuracy: true, timeout: 12000 });
};

function addPerson(lat, lon, addr, name) {
  const p = { name: name || 'Bạn ' + (people.length + 1), lat, lon, addr };
  people.push(p); save(); clearResults(); renderPeople();
  fit(people.map(x => [x.lat, x.lon]), 15);
  return p;
}

function renderPeople() {
  $('count').textContent = people.length || '';
  $('people').innerHTML = people.length ? people.map((p, i) => `
    <li><div class="av" style="background:${COLORS[i % COLORS.length]}">${esc(initial(p.name))}</div>
      <div class="nm"><input id="pn${i}" data-i="${i}" value="${esc(p.name)}" aria-label="Tên người ${i + 1}"><small>${esc(p.addr || '')}</small></div>
      <button class="x" data-x="${i}" aria-label="Xóa ${esc(p.name)}">×</button></li>`).join('')
    : '<li class="empty">Thêm ít nhất 2 người: gõ địa chỉ, dùng vị trí của bạn hoặc chạm trên bản đồ.</li>';
  $('people').querySelectorAll('input').forEach(inp => inp.oninput = () => {
    people[+inp.dataset.i].name = inp.value;
    inp.closest('li').querySelector('.av').textContent = initial(inp.value);
    save(); drawPeople();
  });
  $('people').querySelectorAll('[data-x]').forEach(b => b.onclick = () => { people.splice(+b.dataset.x, 1); save(); clearResults(); renderPeople(); });
  $('go').disabled = people.length < 2;
  drawPeople();
}
function drawPeople() {
  layerPeople.clearLayers();
  people.forEach((p, i) => L.marker([p.lat, p.lon], { icon: pinIcon(i, p.name), title: p.name, zIndexOffset: 800 }).addTo(layerPeople));
}

function renderCats() {
  $('cats').innerHTML = CATS.map(c => `<button type="button" data-c="${c.id}" class="${c.id === cat ? 'on' : ''}"><em>${c.ic}</em>${c.label}</button>`).join('');
  $('cats').querySelectorAll('button').forEach(b => b.onclick = () => { cat = b.dataset.c; save(); renderCats(); });
}

// ================= Tính chỗ hẹn =================
const R = 6371000, rad = d => d * Math.PI / 180;
function dist(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Tâm công bằng: điểm làm khoảng cách xa nhất tới mọi người là nhỏ nhất (Bădoiu–Clarkson)
function fairCenter(pts) {
  let c = { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length };
  for (let k = 1; k <= 300; k++) {
    let far = pts[0], fd = -1;
    for (const p of pts) { const d = dist(c, p); if (d > fd) { fd = d; far = p; } }
    c = { lat: c.lat + (far.lat - c.lat) / (k + 1), lon: c.lon + (far.lon - c.lon) / (k + 1) };
  }
  return c;
}

async function overpass(query) {
  let last;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), signal: ctl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; }
  }
  throw last || new Error('Overpass lỗi');
}

async function findPlaces(center, spread) {
  const c = CATS.find(x => x.id === cat);
  let radius = Math.min(Math.max(600, spread * 0.25), 4000), found = [];
  for (let tries = 0; tries < 3 && found.length < 6; tries++, radius *= 2) {
    status(`Đang tìm ${c.label.toLowerCase()} quanh điểm giữa (${(radius / 1000).toFixed(1)} km)…`);
    const parts = c.q.split(';').map(s => `${s}(around:${Math.round(radius)},${center.lat},${center.lon});`).join('');
    const data = await overpass(`[out:json][timeout:25];(${parts});out center tags 150;`);
    const seen = new Set();
    found = (data.elements || []).map(e => ({
      name: e.tags.name, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
      addr: [e.tags['addr:housenumber'], e.tags['addr:street'], e.tags['addr:district'] || e.tags['addr:city']].filter(Boolean).join(' ')
    })).filter(p => { const k = p.name + Math.round((p.lat || 0) * 1e4); return p.lat && p.name && !seen.has(k) && seen.add(k); });
  }
  return found.sort((a, b) => dist(center, a) - dist(center, b)).slice(0, 40);
}

async function travelTimes(places) {
  const coords = [...people, ...places].map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const src = people.map((_, i) => i).join(';'), dst = places.map((_, i) => i + people.length).join(';');
  try {
    const j = await (await fetch(`${OSRM}/table/v1/driving/${coords}?sources=${src}&destinations=${dst}&annotations=duration,distance`)).json();
    if (j.code !== 'Ok') throw new Error(j.code);
    return { t: j.durations, exact: true };
  } catch (e) {
    return { t: people.map(p => places.map(q => dist(p, q) * 1.35 / (22 / 3.6))), exact: false };
  }
}

$('go').onclick = async () => {
  if (people.length < 2) return;
  const go = $('go'); go.disabled = true; go.classList.add('busy'); go.textContent = 'Đang tìm…';
  clearResults();
  try {
    const center = fairCenter(people);
    const spread = Math.max(...people.map(p => dist(center, p)));
    layerPlaces.addLayer(L.marker([center.lat, center.lon], { icon: L.divIcon({ className: '', html: '<div class="mid"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), title: 'Điểm giữa' }));
    const places = await findPlaces(center, spread);
    if (!places.length) { status('Quanh điểm giữa chưa có quán loại này trên bản đồ. Thử loại khác nhé.', true); return; }
    status('Đang tính thời gian đi của từng người…');
    const tt = await travelTimes(places);
    results = places.map((p, j) => {
      const times = people.map((_, i) => tt.t[i][j] ?? Infinity);
      const max = Math.max(...times), min = Math.min(...times), avg = times.reduce((a, b) => a + b, 0) / times.length;
      return { ...p, times, max, gap: max - min, score: max + 0.25 * avg + 0.35 * (max - min) };
    }).filter(r => isFinite(r.max)).sort((a, b) => a.score - b.score).slice(0, 6);
    status('');
    $('rsum').textContent = tt.exact ? `${results.length} chỗ hợp nhất, xếp theo độ công bằng cho cả nhóm.`
      : 'Không lấy được đường đi, đang ước theo khoảng cách (khoảng 22 km/h).';
    renderResults(); showTab('res'); select(0);
  } catch (e) {
    status('Máy chủ bản đồ đang bận, thử lại sau ít phút nhé.', true);
  } finally {
    go.classList.remove('busy'); go.textContent = 'Tìm chỗ hẹn công bằng'; go.disabled = people.length < 2;
  }
};

const fmtMin = s => s < 90 ? '1 phút' : Math.round(s / 60) + ' phút';
function renderResults() {
  const worst = Math.max(...results.flatMap(r => r.times));
  $('rcount').textContent = results.length;
  $('tab-res').disabled = !results.length;
  $('out').innerHTML = results.map((r, k) => `
    <article class="card" data-k="${k}" tabindex="0">
      <h3><i>${k + 1}</i><span>${esc(r.name)}</span>${k === 0 ? '<span class="best">Công bằng nhất</span>' : ''}</h3>
      <div class="ad">${esc(r.addr || 'Chưa có số nhà trên bản đồ, bấm Chỉ đường để xem')}</div>
      <div class="bars">${people.map((p, i) => `
        <div class="bar"><span class="who">${esc(p.name)}</span><div class="t"><span style="width:${Math.max(4, r.times[i] / worst * 100).toFixed(0)}%;background:${COLORS[i % COLORS.length]}"></span></div><em>${fmtMin(r.times[i])}</em></div>`).join('')}
      </div>
      <div class="meta"><span>Xa nhất <b>${fmtMin(r.max)}</b></span><span>Chênh lệch <b>${fmtMin(r.gap)}</b></span></div>
      <div class="acts">
        <a href="https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lon}" target="_blank" rel="noopener">Chỉ đường</a>
        <button type="button" data-share="${k}">Gửi cho nhóm</button>
      </div>
    </article>`).join('');
  $('out').querySelectorAll('.card').forEach(c => {
    c.onclick = e => { if (!e.target.closest('a,button')) select(+c.dataset.k); };
    c.onkeydown = e => { if (e.key === 'Enter') select(+c.dataset.k); };
  });
  $('out').querySelectorAll('[data-share]').forEach(b => b.onclick = () => share(+b.dataset.share, b));
  results.forEach((r, k) => {
    r.marker = L.marker([r.lat, r.lon], { icon: placeIcon(k, false), title: r.name, zIndexOffset: 500 })
      .addTo(layerPlaces).on('click', () => { showTab('res'); select(k); });
  });
}

function select(k) {
  selected = k;
  results.forEach((r, i) => { r.marker.setIcon(placeIcon(i, i === k)); r.marker.setZIndexOffset(i === k ? 1000 : 500); });
  $('out').querySelectorAll('.card').forEach(c => c.classList.toggle('sel', +c.dataset.k === k));
  if (k === 0) $('p-res').scrollTop = 0;
  else $('out').querySelector(`.card[data-k="${k}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const r = results[k];
  fit([...people.map(p => [p.lat, p.lon]), [r.lat, r.lon]]);
  layerRoutes.clearLayers();
  people.forEach(async (p, i) => {
    let line = [[p.lat, p.lon], [r.lat, r.lon]], dashed = true;
    try {
      const j = await (await fetch(`${OSRM}/route/v1/driving/${p.lon},${p.lat};${r.lon},${r.lat}?overview=simplified&geometries=geojson`)).json();
      if (j.code === 'Ok') { line = j.routes[0].geometry.coordinates.map(([x, y]) => [y, x]); dashed = false; }
    } catch (e) {}
    if (selected !== k) return;
    L.polyline(line, { color: '#fff', weight: 9, opacity: .9 }).addTo(layerRoutes);
    L.polyline(line, { color: COLORS[i % COLORS.length], weight: 5, dashArray: dashed ? '6 8' : null }).addTo(layerRoutes);
  });
}

async function share(k, btn) {
  const r = results[k];
  const link = `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lon}`;
  const text = `Hẹn nhau ở ${r.name}${r.addr ? ' (' + r.addr + ')' : ''} nha! 📍\n` +
    people.map((p, i) => `• ${p.name}: khoảng ${fmtMin(r.times[i])}`).join('\n');
  if (navigator.share) {
    try { await navigator.share({ title: 'Hẹn giữa đường', text, url: link }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const full = text + '\n' + link;
  try { await navigator.clipboard.writeText(full); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = full; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  btn.textContent = '✅ Đã copy, dán vào Zalo';
  setTimeout(() => btn.textContent = 'Gửi cho nhóm', 2500);
}

function clearResults() {
  results = []; $('out').innerHTML = ''; $('rcount').textContent = ''; $('tab-res').disabled = true;
  layerPlaces.clearLayers(); layerRoutes.clearLayers(); showTab('group');
}
function status(t, err) { $('status').textContent = t; $('status').classList.toggle('err', !!err); }

// ================= Tab + tấm trượt (điện thoại) =================
function showTab(t) {
  const res = t === 'res';
  $('tab-group').classList.toggle('on', !res); $('tab-res').classList.toggle('on', res);
  $('tab-group').setAttribute('aria-selected', !res); $('tab-res').setAttribute('aria-selected', res);
  $('p-group').hidden = res; $('p-res').hidden = !res;
}
$('tab-group').onclick = () => showTab('group');
$('tab-res').onclick = () => showTab('res');

const SHEET = { peek: 0.30, mid: 0.52, full: 0.88 };
let sheetState = 'mid';
function setSheet(s) { sheetState = s; document.documentElement.style.setProperty('--sheet', Math.round(innerHeight * SHEET[s]) + 'px'); }
setSheet('mid');
addEventListener('resize', () => setSheet(sheetState));
{
  const h = $('handle'), sheet = $('sheet');
  let y0 = 0, hh0 = 0, moved = false;
  h.addEventListener('pointerdown', e => { y0 = e.clientY; hh0 = sheet.offsetHeight; moved = false; sheet.classList.add('drag'); h.setPointerCapture(e.pointerId); });
  h.addEventListener('pointermove', e => {
    if (!h.hasPointerCapture(e.pointerId)) return;
    const dy = y0 - e.clientY; if (Math.abs(dy) > 4) moved = true;
    document.documentElement.style.setProperty('--sheet', Math.min(innerHeight * .92, Math.max(innerHeight * .22, hh0 + dy)) + 'px');
  });
  h.addEventListener('pointerup', e => {
    sheet.classList.remove('drag');
    const f = sheet.offsetHeight / innerHeight;
    if (!moved) setSheet(sheetState === 'full' ? 'mid' : sheetState === 'mid' ? 'full' : 'mid');
    else setSheet(Object.entries(SHEET).sort((a, b) => Math.abs(a[1] - f) - Math.abs(b[1] - f))[0][0]);
  });
  h.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(sheetState === 'full' ? 'mid' : 'full'); } });
  $('q').addEventListener('focus', () => { if (!isDesk()) setSheet('full'); });
}

// ================= Cài app =================
let deferred = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('install').hidden = false; });
$('install').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('install').hidden = true; };
addEventListener('appinstalled', () => { $('install').hidden = true; });
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
try { if (ios && !standalone && !localStorage.getItem('hgd-tip')) $('ios-tip').hidden = false; } catch (e) {}
$('ios-x').onclick = () => { $('ios-tip').hidden = true; try { localStorage.setItem('hgd-tip', '1'); } catch (e) {} };
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// ================= Bắt đầu =================
renderCats(); renderPeople();
if (people.length) setTimeout(() => fit(people.map(p => [p.lat, p.lon]), 15), 50);
}
