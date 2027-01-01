/* ============== KONFIGURASI BACKEND API & CDN LAZY-LOAD ============== */
const GAS_API_URL = 'https://script.google.com/macros/s/AKfycbzp_nEluNgkn5DHfI-8tkX6B5fO_YBOg3eBFSNTXue_g91m1rsARl1uttZhJSZmMAHc/exec';

const CDN_LIBS = {
  leafletCss: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
  leafletJs: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  jspdf: 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
  jspdfAutoTable: 'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js'
};

const DEFAULT_FALLBACK_CATEGORIES = [
  'Sampah',
  'PKL yang Mengganggu Ketertiban',
  'Bangunan Liar',
  'Reklame Liar',
  'Parkir Sembarangan',
  'Pedagang Menggunakan Trotoar',
  'Aktivitas yang Mengganggu Ketertiban Umum',
  'Gangguan Fasilitas Umum',
  'Gangguan Keamanan Lingkungan',
  'Pelanggaran Perda Ketertiban Umum',
  'Pengaduan Trantib Lainnya'
];

function safeStorageGet_(storage, key, fallback) {
  try {
    const val = storage.getItem(key);
    return val === null ? fallback : val;
  } catch (e) {
    return fallback;
  }
}

function safeStorageSet_(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch (e) {}
}

function safeStorageRemove_(storage, key) {
  try {
    storage.removeItem(key);
  } catch (e) {}
}

function getReadTickets_() {
  try {
    const parsed = JSON.parse(safeStorageGet_(localStorage, 'sipm_read_tickets', '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveReadTickets_(list) {
  const unique = Array.from(new Set(Array.isArray(list) ? list : [])).slice(-500);
  safeStorageSet_(localStorage, 'sipm_read_tickets', JSON.stringify(unique));
}

const APP_STATE = {
  config: null,
  pendingCategory: '',
  token: safeStorageGet_(sessionStorage, 'sipm_token', ''),
  user: null,
  usersList: [],
  photoList: [],
  map: null,
  mapMarker: null,
  mapInitPromise: null,
  loadedAssets: {},
  lastTicket: '',
  opRows: [],
  opPage: 1,
  admRows: [],
  admPage: 1,
  pageSize: 10,
  tableReqSeq: { op: 0, adm: 0 },
  reportCache: { op: null, adm: null },
  pendingNotifications: { op: [], adm: [] },
  chartMonthly: null,
  opTrafficChart: null,
  publicChart: null,
  publicStats: null,
  publicChartMode: 'monthly',
  adminChartMode: 'complaint',
  adminStatsCache: null,
  knownPendingTickets: null,
  isHandlingSessionExpiry: false,
  refreshTimer: null
};

/* ============== KOMUNIKASI API BACKEND (FETCH TO GAS) ============== */
async function runServer(fnName, ...args) {
  const response = await fetch(GAS_API_URL, {
    method: 'POST',
    mode: 'cors',
    redirect: 'follow',
    headers: {
      // Wajib text/plain agar browser tidak mengirim preflight OPTIONS yang ditolak GAS
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify({ action: fnName, args: args })
  });

  if (!response.ok) {
    throw new Error('Koneksi server gagal (HTTP ' + response.status + ')');
  }

  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('Respons server tidak valid. Pastikan akses Web App GAS disetel ke "Anyone".');
  }
}

/* ============== LAZY LOADER SCRIPT & CSS ============== */
function loadExternalCss_(href) {
  if (APP_STATE.loadedAssets[href]) return APP_STATE.loadedAssets[href];
  APP_STATE.loadedAssets[href] = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => {
      delete APP_STATE.loadedAssets[href];
      reject(new Error('Gagal memuat stylesheet eksternal.'));
    };
    document.head.appendChild(link);
  });
  return APP_STATE.loadedAssets[href];
}

function loadExternalScript_(src) {
  if (APP_STATE.loadedAssets[src]) return APP_STATE.loadedAssets[src];
  APP_STATE.loadedAssets[src] = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      delete APP_STATE.loadedAssets[src];
      reject(new Error('Gagal memuat pustaka eksternal. Periksa koneksi internet Anda.'));
    };
    document.body.appendChild(script);
  });
  return APP_STATE.loadedAssets[src];
}

/* ============== HELPER KEAMANAN & UTILITAS ============== */
function closeAllOpenModals() {
  if (typeof bootstrap === 'undefined' || !bootstrap.Modal) return;
  ['modalDetailPengaduan', 'modalEditPengaduan', 'modalUserForm'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const inst = bootstrap.Modal.getInstance(el);
    if (inst) inst.hide();
  });
}

function clearAuthDataState() {
  safeStorageRemove_(sessionStorage, 'sipm_token');
  APP_STATE.token = '';
  APP_STATE.user = null;
  APP_STATE.usersList = [];
  APP_STATE.opRows = [];
  APP_STATE.opPage = 1;
  APP_STATE.admRows = [];
  APP_STATE.admPage = 1;
  APP_STATE.reportCache = { op: null, adm: null };
  APP_STATE.pendingNotifications = { op: [], adm: [] };
  APP_STATE.adminStatsCache = null;
  APP_STATE.knownPendingTickets = null;
  if (APP_STATE.chartMonthly) {
    APP_STATE.chartMonthly.destroy();
    APP_STATE.chartMonthly = null;
  }
  if (APP_STATE.opTrafficChart) {
    APP_STATE.opTrafficChart.destroy();
    APP_STATE.opTrafficChart = null;
  }
}

function handleSessionExpiredIfNeeded(res) {
  if (!res || res.success) return false;
  const msg = String(res.message || '');
  if (!/sesi tidak ditemukan|sesi telah berakhir|sesi telah dicabut|login kembali/i.test(msg)) {
    return false;
  }
  if (APP_STATE.isHandlingSessionExpiry) return true;
  APP_STATE.isHandlingSessionExpiry = true;

  closeAllOpenModals();
  clearAuthDataState();
  setNavAuthLabel('Login Petugas');
  hideAllWrappers();
  document.getElementById('login-wrapper').classList.remove('d-none');

  Swal.fire({
    icon: 'warning',
    title: 'Sesi Berakhir',
    text: msg || 'Sesi Anda telah berakhir. Silakan login kembali.',
    confirmButtonColor: '#0d8f9f'
  }).finally(() => {
    APP_STATE.isHandlingSessionExpiry = false;
  });
  return true;
}

function esc(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

function isStrongPasswordClient(pwd) {
  const p = String(pwd || '');
  return p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);
}

function setNavAuthLabel(text) {
  const el = document.getElementById('btn-nav-auth-text');
  if (el) el.textContent = text;
}

function getTodayLocalISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function statusBadge(status) {
  const map = {
    'Menunggu Verifikasi': 'st-menunggu',
    'Sedang Diproses': 'st-diproses',
    'Dalam Tindak Lanjut': 'st-tindaklanjut',
    'Selesai': 'st-selesai',
    'Ditolak': 'st-ditolak'
  };
  return `<span class="badge-status ${map[status] || 'st-menunggu'}">${esc(status)}</span>`;
}

function activityBadgeStyle(aksi) {
  const map = {
    'LOGIN': { bg: '#e0f2fe', color: '#0369a1', icon: 'bi-box-arrow-in-right' },
    'LOGOUT': { bg: '#f1f5f9', color: '#475569', icon: 'bi-box-arrow-right' },
    'LOGIN_GAGAL': { bg: '#ffedd5', color: '#c2410c', icon: 'bi-shield-exclamation' },
    'LOGIN_BLOCKED': { bg: '#fee2e2', color: '#b91c1c', icon: 'bi-shield-lock-fill' },
    'PENGADUAN_BARU': { bg: '#fef3c7', color: '#b45309', icon: 'bi-megaphone-fill' },
    'TINDAK_LANJUT': { bg: '#dcfce7', color: '#15803d', icon: 'bi-check2-square' },
    'EDIT_PENGADUAN': { bg: '#ede9fe', color: '#6d28d9', icon: 'bi-pencil-square' },
    'HAPUS_PENGADUAN': { bg: '#fee2e2', color: '#b91c1c', icon: 'bi-trash-fill' },
    'KELOLA_USER': { bg: '#e0e7ff', color: '#3730a3', icon: 'bi-people-fill' },
    'UBAH_PENGATURAN': { bg: '#e6f7f9', color: '#0d8f9f', icon: 'bi-sliders' },
    'BACKUP_DB': { bg: '#dcfce7', color: '#166534', icon: 'bi-cloud-check-fill' }
  };
  return map[aksi] || { bg: '#e6f7f9', color: '#0d8f9f', icon: 'bi-activity' };
}

function notify(icon, title, text) {
  Swal.fire({ icon, title, text, confirmButtonColor: '#0d8f9f' });
}

function toggleSidebar(sidebarId, backdropId) {
  const sidebar = document.getElementById(sidebarId);
  const backdrop = document.getElementById(backdropId);
  if (!sidebar) return;

  if (window.innerWidth >= 992) {
    sidebar.classList.remove('show');
    if (backdrop) backdrop.classList.remove('show');
    sidebar.classList.toggle('collapsed');
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  } else {
    sidebar.classList.remove('collapsed');
    const willShow = !sidebar.classList.contains('show');
    sidebar.classList.toggle('show', willShow);
    if (backdrop) backdrop.classList.toggle('show', willShow);
  }
}

function filterSidebarMenu(sidebarId, query) {
  const q = String(query || '').trim().toLowerCase();
  document.querySelectorAll('#' + sidebarId + ' .side-link').forEach(link => {
    link.classList.toggle('d-none', q !== '' && link.textContent.toLowerCase().indexOf(q) === -1);
  });
}

function toggleDashboardFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  else document.exitFullscreen().catch(() => {});
}

function togglePasswordVisibility(inputId, btnEl) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const isNowText = el.type === 'password';
  el.type = isNowText ? 'text' : 'password';

  const trigger = btnEl || (el.parentElement ? el.parentElement.querySelector('button') : null);
  if (trigger) {
    const icon = trigger.querySelector('i');
    if (icon) icon.className = isNowText ? 'bi bi-eye-slash' : 'bi bi-eye';
    trigger.setAttribute('aria-label', isNowText ? 'Sembunyikan password' : 'Tampilkan password');
  }
}

function renderAttachmentButtons(rawLinks, compact) {
  if (!rawLinks) return compact ? '-' : 'Tidak ada lampiran';
  const urls = String(rawLinks).split(/\r?\n/).map(s => s.trim()).filter(isSafeHttpUrl);
  if (urls.length === 0) return compact ? '-' : 'Tidak ada lampiran';
  if (compact) {
    return `<div class="d-flex flex-wrap gap-1">${urls.map((u, idx) =>
      `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-secondary btn-sm py-0 px-1" title="Foto ${idx + 1}"><i class="bi bi-image"></i> ${idx + 1}</a>`
    ).join('')}</div>`;
  }
  return `<div class="d-flex flex-wrap gap-2 mt-1">${urls.map((u, idx) =>
    `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline-primary py-0"><i class="bi bi-image me-1"></i>Foto ${idx + 1}</a>`
  ).join('')}</div>`;
}

function renderLocationWithMapLink(rawLoc) {
  const text = String(rawLoc || '-');
  const urlMatch = text.match(/https?:\/\/[^\s|]+/);
  if (!urlMatch || !isSafeHttpUrl(urlMatch[0])) return esc(text);
  const mapUrl = urlMatch[0];
  const desc = text.replace(mapUrl, '').replace(/\|/g, '').trim();
  return `${desc ? esc(desc) + ' ' : ''}<a href="${esc(mapUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline-success py-0 ms-1"><i class="bi bi-geo-alt-fill me-1"></i>Buka Google Maps</a>`;
}

/* ============== INISIALISASI APLIKASI ============== */
function setupDelegatedActions_() {
  document.addEventListener('click', ev => {
    const trigger = ev.target.closest('[data-action]');
    if (!trigger) return;
    const action = trigger.getAttribute('data-action');
    const ticket = trigger.getAttribute('data-ticket');
    const uid = trigger.getAttribute('data-uid');

    if (action === 'detail' && ticket !== null) {
      openDetailModal(ticket);
    } else if (action === 'edit-complaint' && ticket !== null) {
      openAdminEditModal(ticket);
    } else if (action === 'delete-complaint' && ticket !== null) {
      confirmDeleteComplaint(ticket);
    } else if (action === 'edit-user' && uid !== null) {
      openUserModalById(uid);
    } else if (action === 'reset-password' && uid !== null) {
      promptResetPasswordById(uid);
    } else if (action === 'toggle-user' && uid !== null) {
      handleToggleUser(uid);
    } else if (action === 'delete-user' && uid !== null) {
      handleDeleteUserById(uid);
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const yearEl = document.getElementById('footer-year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const tglPengaduanEl = document.getElementById('inp-tgl-pengaduan');
  if (tglPengaduanEl) tglPengaduanEl.value = getTodayLocalISO();

  // Deteksi parameter ?mode=operator, ?mode=admin, atau ?mode=login lebih awal agar tidak flash halaman publik
  const urlParams = new URLSearchParams(window.location.search);
  const mode = String(urlParams.get('mode') || '').toLowerCase();
  const isAuthMode = mode === 'operator' || mode === 'admin' || mode === 'login';

  if (isAuthMode) {
    hideAllWrappers();
    document.getElementById('login-wrapper').classList.remove('d-none');
  }

  setupDelegatedActions_();
  initLandingScrollSpy();
  setupLazyMapObserver();
  initCategorySlider();
  initPublicScrollReveal();

  // Catat Traffic Web sekali per sesi browser (hanya untuk pengunjung halaman publik)
  if (!isAuthMode && !safeStorageGet_(sessionStorage, 'sipm_visit_logged', '')) {
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 768;
    runServer('recordWebTraffic', {
      halaman: 'Beranda',
      perangkat: isMobile ? 'Mobile' : 'Desktop'
    }).then(() => safeStorageSet_(sessionStorage, 'sipm_visit_logged', '1')).catch(() => {});
  }

  // Pintasan keyboard Ctrl + Shift + L untuk membuka Login Petugas
  document.addEventListener('keydown', ev => {
    if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'l') {
      ev.preventDefault();
      openLoginOrDashboard();
    }
  });

  const searchMapInp = document.getElementById('inp-map-search');
  if (searchMapInp) {
    searchMapInp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        searchLocationOnMap();
      }
    });
  }

  [
    { id: 'op-flt-search', fn: () => loadComplaintTable('op') },
    { id: 'adm-flt-search', fn: () => loadComplaintTable('adm') },
    { id: 'adm-act-search', fn: () => loadActivityLogs('adm') }
  ].forEach(item => {
    const inp = document.getElementById(item.id);
    if (inp) {
      inp.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          item.fn();
        }
      });
    }
  });

  const initTasks = [loadPublicConfiguration()];
  if (!isAuthMode) initTasks.push(loadPublicStats());

  const sessionPromise = APP_STATE.token
    ? runServer('checkSession', APP_STATE.token).catch(() => ({ success: false }))
    : Promise.resolve(null);

  const [, sessionRes] = await Promise.all([
    Promise.all(initTasks),
    sessionPromise
  ]);

  if (sessionRes) {
    if (sessionRes.success && sessionRes.user) {
      APP_STATE.user = sessionRes.user;
      setNavAuthLabel('Dashboard (' + sessionRes.user.role + ')');
    } else {
      safeStorageRemove_(sessionStorage, 'sipm_token');
      APP_STATE.token = '';
    }
  }

  if (isAuthMode) {
    openLoginOrDashboard();
  }
});

/* ============== SCROLLSPY (THROTTLED rAF) & SLIDER ============== */
function initLandingScrollSpy() {
  let ticking = false;
  const updateActiveNav = () => {
    ticking = false;
    const pubWrap = document.getElementById('public-wrapper');
    if (!pubWrap || pubWrap.classList.contains('d-none')) return;

    const scrollPos = window.scrollY + 140;
    const pelaporanEl = document.getElementById('sec-pelaporan');
    const jenisEl = document.getElementById('sec-jenis-pengaduan');
    const formEl = document.getElementById('sec-form');
    const cekEl = document.getElementById('sec-cek-status');
    const kontakEl = document.getElementById('sec-kontak');

    let activeSec = 'sec-beranda';
    if (kontakEl && scrollPos >= kontakEl.offsetTop) activeSec = 'sec-kontak';
    else if (cekEl && scrollPos >= cekEl.offsetTop) activeSec = 'sec-cek-status';
    else if (formEl && scrollPos >= formEl.offsetTop) activeSec = 'sec-form';
    else if (jenisEl && scrollPos >= jenisEl.offsetTop) activeSec = 'sec-jenis-pengaduan';
    else if (pelaporanEl && scrollPos >= pelaporanEl.offsetTop) activeSec = 'sec-pelaporan';

    document.querySelectorAll('#pubNav .nav-link').forEach(l => {
      l.classList.toggle('active', l.getAttribute('data-sec') === activeSec);
    });
  };

  window.addEventListener('scroll', () => {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(updateActiveNav);
    }
  }, { passive: true });
}

const CAT_SLIDER = {
  pageCount: 1,
  timer: null,
  isHovered: false,
  isDragging: false,
  wasDragged: false,
  startX: 0,
  startScrollLeft: 0
};

function buildCategoryDots() {
  const track = document.getElementById('cat-slider-track');
  const dotsWrap = document.getElementById('cat-slider-dots');
  if (!track || !dotsWrap) return;

  const maxScroll = track.scrollWidth - track.clientWidth;
  CAT_SLIDER.pageCount = maxScroll <= 8 ? 1 : Math.max(2, Math.ceil(track.scrollWidth / track.clientWidth));

  dotsWrap.innerHTML = Array.from({ length: CAT_SLIDER.pageCount }, (_, i) =>
    `<button type="button" class="cat-dot ${i === 0 ? 'active' : ''}" aria-label="Slide ${i + 1}" onclick="goToCategorySlide(${i})"></button>`
  ).join('');
  syncCategoryDots();
}

function syncCategoryDots() {
  const track = document.getElementById('cat-slider-track');
  const dots = document.querySelectorAll('#cat-slider-dots .cat-dot');
  if (!track || !dots.length) return;
  const maxScroll = track.scrollWidth - track.clientWidth;
  if (maxScroll <= 0) return;

  const ratio = Math.min(1, Math.max(0, track.scrollLeft / maxScroll));
  const activeIdx = Math.round(ratio * (dots.length - 1));
  dots.forEach((d, idx) => d.classList.toggle('active', idx === activeIdx));
}

function startCategoryAutoPlay() {
  stopCategoryAutoPlay();
  CAT_SLIDER.timer = setInterval(() => {
    if (document.hidden) return;
    const pubWrap = document.getElementById('public-wrapper');
    if (!pubWrap || pubWrap.classList.contains('d-none')) return;
    if (CAT_SLIDER.isHovered || CAT_SLIDER.isDragging) return;
    slideCategories(1);
  }, 3200);
}

function stopCategoryAutoPlay() {
  if (CAT_SLIDER.timer) {
    clearInterval(CAT_SLIDER.timer);
    CAT_SLIDER.timer = null;
  }
}

function initCategorySlider() {
  const track = document.getElementById('cat-slider-track');
  const wrap = document.querySelector('.cat-slider-wrap');
  if (!track || !wrap) return;

  wrap.addEventListener('mouseenter', () => { CAT_SLIDER.isHovered = true; });
  wrap.addEventListener('mouseleave', () => { CAT_SLIDER.isHovered = false; });

  track.addEventListener('touchstart', () => { CAT_SLIDER.isHovered = true; }, { passive: true });
  track.addEventListener('touchend', () => {
    setTimeout(() => { CAT_SLIDER.isHovered = false; }, 2000);
  }, { passive: true });

  track.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    CAT_SLIDER.isDragging = true;
    CAT_SLIDER.wasDragged = false;
    CAT_SLIDER.startX = e.pageX - track.offsetLeft;
    CAT_SLIDER.startScrollLeft = track.scrollLeft;
    track.classList.add('dragging');
  });

  window.addEventListener('mousemove', e => {
    if (!CAT_SLIDER.isDragging) return;
    const x = e.pageX - track.offsetLeft;
    const walk = x - CAT_SLIDER.startX;
    if (Math.abs(walk) > 6) {
      CAT_SLIDER.wasDragged = true;
      e.preventDefault();
      track.scrollLeft = CAT_SLIDER.startScrollLeft - walk * 1.25;
    }
  });

  window.addEventListener('mouseup', () => {
    if (!CAT_SLIDER.isDragging) return;
    CAT_SLIDER.isDragging = false;
    track.classList.remove('dragging');
    setTimeout(() => { CAT_SLIDER.wasDragged = false; }, 60);
  });

  track.addEventListener('click', e => {
    if (CAT_SLIDER.wasDragged) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  track.addEventListener('scroll', syncCategoryDots, { passive: true });
  window.addEventListener('resize', buildCategoryDots);

  setTimeout(() => {
    buildCategoryDots();
    startCategoryAutoPlay();
  }, 200);
}

function goToCategorySlide(pageIndex) {
  const track = document.getElementById('cat-slider-track');
  if (!track) return;
  const maxScroll = track.scrollWidth - track.clientWidth;
  if (maxScroll <= 0 || CAT_SLIDER.pageCount <= 1) return;
  const targetLeft = (maxScroll / (CAT_SLIDER.pageCount - 1)) * pageIndex;
  track.scrollTo({ left: targetLeft, behavior: 'smooth' });
}

function slideCategories(step) {
  const track = document.getElementById('cat-slider-track');
  if (!track) return;
  const maxScroll = track.scrollWidth - track.clientWidth;
  if (maxScroll <= 4) return;

  if (step > 0 && track.scrollLeft >= maxScroll - 8) {
    track.scrollTo({ left: 0, behavior: 'smooth' });
    return;
  }
  if (step < 0 && track.scrollLeft <= 8) {
    track.scrollTo({ left: maxScroll, behavior: 'smooth' });
    return;
  }

  const firstItem = track.querySelector('.cat-slide-item');
  const gap = parseFloat(getComputedStyle(track).gap) || 20;
  const stepPx = firstItem ? (firstItem.getBoundingClientRect().width + gap) : (track.clientWidth * 0.8);
  track.scrollBy({ left: step * stepPx, behavior: 'smooth' });
}

/* ============== VALIDASI INPUT FORM ============== */
function validateFullNameInput(el) {
  el.value = el.value.replace(/[^A-Za-zÀ-ÿ\s.'-]/g, '').replace(/\s{2,}/g, ' ');
  const errEl = document.getElementById('err-nama');
  if (errEl) {
    const clean = el.value.trim();
    const invalid = clean.length > 0 && clean.length < 2;
    errEl.classList.toggle('d-none', !invalid);
  }
}

function validateWaDigitsInput(el) {
  el.value = el.value.replace(/[^0-9]/g, '').slice(0, 15);
  const errEl = document.getElementById('err-wa');
  if (errEl) {
    const invalid = el.value.length > 0 && (el.value.length < 8 || el.value.length > 15);
    errEl.classList.toggle('d-none', !invalid);
  }
}

/* ============== PETA TAG LOKASI GOOGLE MAPS (LAZY-LOADED) ============== */
function setupLazyMapObserver() {
  const mapContainer = document.getElementById('complaint-map');
  if (!mapContainer) return;

  if ('IntersectionObserver' in window) {
    const obs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        obs.disconnect();
        ensureLeafletReady().catch(() => {});
      }
    }, { rootMargin: '320px' });
    obs.observe(mapContainer);
  } else {
    ensureLeafletReady().catch(() => {});
  }
}

function ensureLeafletReady() {
  if (APP_STATE.map) return Promise.resolve(APP_STATE.map);
  if (APP_STATE.mapInitPromise) return APP_STATE.mapInitPromise;

  const mapContainer = document.getElementById('complaint-map');
  if (!mapContainer) return Promise.resolve(null);

  APP_STATE.mapInitPromise = (async () => {
    if (typeof L === 'undefined') {
      await Promise.all([
        loadExternalCss_(CDN_LIBS.leafletCss),
        loadExternalScript_(CDN_LIBS.leafletJs)
      ]);
    }
    const defaultLat = 1.1456;
    const defaultLng = 104.0124;

    APP_STATE.map = L.map('complaint-map').setView([defaultLat, defaultLng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(APP_STATE.map);

    APP_STATE.map.on('click', e => {
      setMapPin(e.latlng.lat, e.latlng.lng);
    });
    return APP_STATE.map;
  })().catch(err => {
    APP_STATE.mapInitPromise = null;
    throw err;
  });

  return APP_STATE.mapInitPromise;
}

function setMapPin(lat, lng, zoomLevel) {
  if (!APP_STATE.map || typeof L === 'undefined') return;
  const fixedLat = Number(lat).toFixed(6);
  const fixedLng = Number(lng).toFixed(6);
  const gmapsUrl = `https://www.google.com/maps?q=${fixedLat},${fixedLng}`;

  if (!APP_STATE.mapMarker) {
    APP_STATE.mapMarker = L.marker([fixedLat, fixedLng], { draggable: true }).addTo(APP_STATE.map);
    APP_STATE.mapMarker.on('dragend', ev => {
      const pos = ev.target.getLatLng();
      setMapPin(pos.lat, pos.lng);
    });
  } else {
    APP_STATE.mapMarker.setLatLng([fixedLat, fixedLng]);
  }

  if (zoomLevel) APP_STATE.map.setView([fixedLat, fixedLng], zoomLevel);
  else APP_STATE.map.panTo([fixedLat, fixedLng]);

  document.getElementById('inp-lokasi-map-url').value = gmapsUrl;
  document.getElementById('map-coord-badge').textContent = `${fixedLat}, ${fixedLng}`;
  document.getElementById('map-status-text').innerHTML =
    `<i class="bi bi-check-circle-fill me-1" style="color:var(--teal-primary);"></i>Titik lokasi ditandai (${fixedLat}, ${fixedLng})`;

  const previewLink = document.getElementById('map-preview-link');
  previewLink.href = gmapsUrl;
  previewLink.classList.remove('d-none');
}

async function detectMyLocationGPS() {
  if (!navigator.geolocation) {
    notify('warning', 'GPS Tidak Didukung', 'Browser Anda tidak mendukung GPS. Silakan klik langsung pada peta.');
    return;
  }
  const statusEl = document.getElementById('map-status-text');
  statusEl.innerHTML = '<span class="spinner-border spinner-border-sm me-1" style="color:var(--teal-primary);"></span>Menyiapkan peta &amp; mengambil titik GPS...';

  try {
    await ensureLeafletReady();
  } catch (err) {
    statusEl.innerHTML = '<i class="bi bi-exclamation-circle text-danger me-1"></i>Gagal memuat peta. Periksa koneksi internet Anda.';
    return;
  }

  navigator.geolocation.getCurrentPosition(
    pos => setMapPin(pos.coords.latitude, pos.coords.longitude, 16),
    err => {
      let msg = 'Gagal mendeteksi lokasi GPS. Silakan klik/geser pin pada peta secara manual.';
      if (err && err.code === err.PERMISSION_DENIED) {
        msg = 'Izin GPS ditolak. Silakan aktifkan izin lokasi atau klik/geser pin pada peta secara manual.';
      } else if (err && err.code === err.TIMEOUT) {
        msg = 'Waktu deteksi GPS habis (timeout). Silakan coba lagi atau klik/geser pin pada peta secara manual.';
      } else if (err && err.code === err.POSITION_UNAVAILABLE) {
        msg = 'Sinyal lokasi GPS tidak tersedia. Silakan klik/geser pin pada peta secara manual.';
      }
      statusEl.innerHTML = `<i class="bi bi-exclamation-circle text-warning me-1"></i>${esc(msg)}`;
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

async function searchLocationOnMap() {
  const query = document.getElementById('inp-map-search').value.trim();
  if (!query) return;

  const statusEl = document.getElementById('map-status-text');
  statusEl.innerHTML = '<span class="spinner-border spinner-border-sm me-1" style="color:var(--teal-primary);"></span>Mencari lokasi...';

  try {
    await ensureLeafletReady();
    const resp = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(query));
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const list = await resp.json();
    if (!list || list.length === 0) {
      statusEl.innerHTML = '<i class="bi bi-exclamation-circle text-warning me-1"></i>Lokasi tidak ditemukan. Coba kata kunci lain atau klik langsung di peta.';
      return;
    }
    const item = list[0];
    setMapPin(item.lat, item.lon, 16);
    const catatanEl = document.getElementById('inp-lokasi-catatan');
    if (catatanEl && !catatanEl.value.trim()) {
      catatanEl.value = item.display_name.split(',').slice(0, 3).join(', ');
    }
  } catch (err) {
    statusEl.innerHTML = '<i class="bi bi-exclamation-circle text-warning me-1"></i>Gagal mencari alamat. Silakan klik langsung pada peta.';
  }
}

/* ============== MULTI-UPLOAD 3-5 FOTO + KOMPRESI ============== */
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file ' + file.name));
    reader.onload = e => {
      const img = new Image();
      img.onerror = () => reject(new Error('File bukan gambar valid: ' + file.name));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1024;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
          else { w = Math.round(w * maxDim / h); h = maxDim; }
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        let quality = 0.65;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        let base64 = dataUrl.split(',')[1];
        let sizeKB = Math.round((base64.length * 3) / 4 / 1024);

        if (sizeKB > 220) {
          quality = 0.48;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
          base64 = dataUrl.split(',')[1];
          sizeKB = Math.round((base64.length * 3) / 4 / 1024);
        }

        resolve({ base64, mimeType: 'image/jpeg', name: file.name, previewUrl: dataUrl, sizeKB });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function handleMultiPhotoSelect(input) {
  const info = document.getElementById('lampiran-info');
  if (!input.files || input.files.length === 0) return;

  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  const selected = Array.from(input.files);

  if (APP_STATE.photoList.length + selected.length > 5) {
    notify('warning', 'Batas Maksimal 5 Foto', 'Total foto yang dapat diunggah maksimal 5 foto.');
    input.value = '';
    return;
  }

  info.innerHTML = '<span class="spinner-border spinner-border-sm me-1" style="color:var(--teal-primary);"></span>Mengompresi foto...';

  const invalidFiles = [];
  const failedFiles = [];

  try {
    for (const file of selected) {
      if (!allowed.includes(file.type)) {
        invalidFiles.push(file.name);
        continue;
      }
      try {
        const compressed = await compressImageFile(file);
        APP_STATE.photoList.push(compressed);
      } catch (fileErr) {
        failedFiles.push(file.name);
      }
    }
  } finally {
    renderPhotoPreviews();
    input.value = '';
  }

  if (invalidFiles.length > 0 || failedFiles.length > 0) {
    const msgs = [];
    if (invalidFiles.length > 0) {
      msgs.push('Format tidak didukung (harus JPG/PNG/WEBP): ' + invalidFiles.join(', '));
    }
    if (failedFiles.length > 0) {
      msgs.push('Gagal memproses/file rusak: ' + failedFiles.join(', '));
    }
    notify('error', 'Sebagian Foto Gagal Diproses', msgs.join('\n'));
  }
}

function removePhotoAt(index) {
  APP_STATE.photoList.splice(index, 1);
  renderPhotoPreviews();
}

function renderPhotoPreviews() {
  const grid = document.getElementById('photo-preview-grid');
  const badge = document.getElementById('photo-count-badge');
  const info = document.getElementById('lampiran-info');
  const count = APP_STATE.photoList.length;
  const totalKB = APP_STATE.photoList.reduce((acc, item) => acc + item.sizeKB, 0);

  badge.textContent = `${count} / 5 Foto (Min. 3)`;
  badge.className = 'badge rounded-pill ' + (count >= 3 ? 'bg-success' : 'bg-warning text-dark');

  if (count === 0) {
    info.textContent = '';
    grid.innerHTML = '';
    return;
  }

  info.innerHTML = count < 3
    ? `<span class="text-warning fw-semibold"><i class="bi bi-exclamation-triangle me-1"></i>Tambahkan ${3 - count} foto lagi agar memenuhi syarat minimal 3 foto (total saat ini: ${totalKB} KB).</span>`
    : `<span class="text-success fw-semibold"><i class="bi bi-check-circle me-1"></i>${count} foto siap diunggah &bull; Total ukuran terkompresi: ${totalKB} KB</span>`;

  grid.innerHTML = APP_STATE.photoList.map((item, idx) => `
    <div class="photo-thumb-item">
      <img src="${item.previewUrl}" alt="Foto ${idx + 1}" loading="lazy">
      <button type="button" class="photo-thumb-remove" title="Hapus foto" onclick="removePhotoAt(${idx})">&times;</button>
      <div class="photo-thumb-size">Foto ${idx + 1} (${item.sizeKB} KB)</div>
    </div>
  `).join('');
}

/* ============== KONFIGURASI & STATISTIK LANDING PAGE ============== */
function populateCategorySelects_(categories) {
  const list = Array.isArray(categories) && categories.length > 0 ? categories : DEFAULT_FALLBACK_CATEGORIES;
  const catSelectIds = [
    'inp-kategori', 'op-flt-kategori', 'op-rep-kategori',
    'adm-flt-kategori', 'adm-rep-kategori', 'ed-kategori'
  ];
  catSelectIds.forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prevVal = sel.value;
    const firstOpt = id === 'inp-kategori' ? '<option value="">-- Pilih Kategori Pengaduan --</option>' :
                     (id === 'ed-kategori' ? '' : '<option value="">Semua Kategori</option>');
    sel.innerHTML = firstOpt + list.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
    if (prevVal) selectCategoryOption_(sel, prevVal);
  });

  if (APP_STATE.pendingCategory) {
    const inpKat = document.getElementById('inp-kategori');
    if (inpKat && selectCategoryOption_(inpKat, APP_STATE.pendingCategory)) {
      APP_STATE.pendingCategory = '';
    }
  }
}

function selectCategoryOption_(sel, kategori) {
  if (!sel || !kategori) return false;
  const target = String(kategori).trim().toLowerCase();
  const match = Array.from(sel.options).find(opt => String(opt.value || '').trim().toLowerCase() === target);
  if (match) {
    sel.value = match.value;
    return true;
  }
  return false;
}

async function loadPublicConfiguration() {
  try {
    const res = await runServer('getPublicConfig');
    if (!res || !res.success || !res.data) {
      const inpKat = document.getElementById('inp-kategori');
      if (inpKat && inpKat.options.length <= 1) populateCategorySelects_(DEFAULT_FALLBACK_CATEGORIES);
      return;
    }
    APP_STATE.config = res.data;

    document.querySelectorAll('.app-agency-name').forEach(el => {
      el.textContent = res.data.namaInstansi || 'Sistem Informasi Pengaduan Masyarakat';
    });
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('info-alamat', res.data.alamat || '-');
    setTxt('footer-alamat', res.data.alamat || 'Kantor Layanan Pengaduan');

    const img = document.getElementById('pub-logo');
    const svgLogo = document.getElementById('pub-logo-svg');
    if (res.data.logo && isSafeHttpUrl(res.data.logo)) {
      if (img) {
        img.onerror = () => {
          img.classList.add('d-none');
          img.removeAttribute('src');
          if (svgLogo) svgLogo.classList.remove('d-none');
        };
        img.src = res.data.logo;
        img.classList.remove('d-none');
      }
      if (svgLogo) svgLogo.classList.add('d-none');
    } else {
      if (img) {
        img.onerror = null;
        img.removeAttribute('src');
        img.classList.add('d-none');
      }
      if (svgLogo) svgLogo.classList.remove('d-none');
    }

    populateCategorySelects_(res.data.kategori);

    const statusList = Array.isArray(res.data.statusList) ? res.data.statusList : [];
    const statusSelectIds = ['op-flt-status', 'op-rep-status', 'adm-flt-status', 'adm-rep-status', 'fu-status', 'ed-status'];
    statusSelectIds.forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prevVal = sel.value;
      const firstOpt = (id === 'fu-status' || id === 'ed-status') ? '' : '<option value="">Semua Status</option>';
      sel.innerHTML = firstOpt + statusList.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
      if (prevVal && Array.from(sel.options).some(o => o.value === prevVal)) sel.value = prevVal;
    });
  } catch (e) {
    console.error('Gagal memuat konfigurasi publik:', e);
    const inpKat = document.getElementById('inp-kategori');
    if (inpKat && inpKat.options.length <= 1) populateCategorySelects_(DEFAULT_FALLBACK_CATEGORIES);
  }
}

/* ============== SKELETON SHIMMER, COUNT-UP & SCROLL REVEAL ============== */
function setPublicStatsSkeleton(isLoading) {
  ['pub-st-total', 'pub-st-selesai', 'pub-st-proses', 'pub-st-rate'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('is-skeleton', isLoading);
  });

  const canvas = document.getElementById('public-bar-chart');
  if (canvas && canvas.parentElement) {
    canvas.parentElement.classList.add('chart-skeleton-wrap');
    canvas.parentElement.classList.toggle('is-loading', isLoading);
  }
}

function animateStatNumber(elId, targetValue, suffix) {
  const el = document.getElementById(elId);
  if (!el) return;
  const endVal = Math.max(0, Number(targetValue) || 0);
  const sfx = suffix || '';

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || endVal === 0) {
    el.textContent = endVal + sfx;
    return;
  }

  const duration = 550;
  const startTime = performance.now();
  const step = now => {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(eased * endVal) + sfx;
    if (progress < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function initPublicScrollReveal() {
  const ids = ['sec-pelaporan', 'sec-jenis-pengaduan', 'sec-form', 'sec-cek-status', 'sec-kontak'];
  const sections = ids.map(id => document.getElementById(id)).filter(Boolean);
  if (!sections.length || !('IntersectionObserver' in window)) return;

  const obs = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.06, rootMargin: '0px 0px -30px 0px' });

  sections.forEach(sec => {
    sec.classList.add('sipm-reveal');
    obs.observe(sec);
  });
}

async function loadPublicStats() {
  setPublicStatsSkeleton(true);
  try {
    const res = await runServer('getPublicStats');
    if (!res || !res.success || !res.data) return;
    APP_STATE.publicStats = res.data;

    const d = res.data;
    animateStatNumber('pub-st-total', d.total, '');
    animateStatNumber('pub-st-selesai', d.selesai, '');
    animateStatNumber('pub-st-proses', d.diproses, '');
    animateStatNumber('pub-st-rate', d.persentaseSelesai, '%');

    renderPublicBarChart(APP_STATE.publicChartMode);
  } catch (e) {
    console.error('Gagal memuat statistik publik:', e);
  } finally {
    setPublicStatsSkeleton(false);
  }
}

function switchPublicChart(mode) {
  APP_STATE.publicChartMode = mode;
  document.getElementById('btn-chart-monthly').classList.toggle('active', mode === 'monthly');
  document.getElementById('btn-chart-category').classList.toggle('active', mode === 'category');
  renderPublicBarChart(mode);
}

function renderPublicBarChart(mode) {
  const stats = APP_STATE.publicStats;
  const canvas = document.getElementById('public-bar-chart');
  if (!stats || !canvas || typeof Chart === 'undefined') return;

  if (APP_STATE.publicChart) APP_STATE.publicChart.destroy();

  const titleEl = document.getElementById('pub-chart-title');
  const subEl = document.getElementById('pub-chart-sub');

  let labels = [];
  let datasets = [];

  if (mode === 'category') {
    const byCat = stats.byCategory || {};
    const rawLabels = Array.isArray(byCat.labels) ? byCat.labels : [];
    const counts = Array.isArray(byCat.counts) ? byCat.counts : [];
    titleEl.textContent = 'Statistik Pengaduan Berdasarkan Kategori';
    subEl.textContent = 'Sebaran jumlah laporan masuk pada setiap bidang pelayanan';
    labels = rawLabels.map(l => {
      const s = String(l || '');
      return s.length > 22 ? s.substring(0, 22) + '...' : s;
    });
    datasets = [{
      label: 'Jumlah Laporan',
      data: counts,
      backgroundColor: ['#0d8f9f', '#10b981', '#8b5cf6', '#f59e0b', '#f43f5e', '#0284c7'],
      borderRadius: 8,
      maxBarThickness: 48
    }];
  } else {
    const monthly = stats.monthly || {};
    titleEl.textContent = 'Tren Pengaduan 6 Bulan Terakhir';
    subEl.textContent = 'Perbandingan jumlah pengaduan masuk dan yang telah selesai ditangani';
    labels = Array.isArray(monthly.labels) ? monthly.labels : [];
    datasets = [
      { label: 'Laporan Masuk', data: Array.isArray(monthly.totalCounts) ? monthly.totalCounts : [], backgroundColor: '#0d8f9f', borderRadius: 8, maxBarThickness: 38 },
      { label: 'Selesai Ditangani', data: Array.isArray(monthly.doneCounts) ? monthly.doneCounts : [], backgroundColor: '#34d399', borderRadius: 8, maxBarThickness: 38 }
    ];
  }

  APP_STATE.publicChart = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: mode === 'monthly', position: 'top', labels: { usePointStyle: true, boxWidth: 10 } }
      },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#edf4f6' } }
      }
    }
  });
}

function openFormWithCategory(kategori) {
  showPublicPage('sec-form');
  const sel = document.getElementById('inp-kategori');
  if (!sel) return;
  if (!selectCategoryOption_(sel, kategori)) {
    APP_STATE.pendingCategory = String(kategori || '');
  } else {
    APP_STATE.pendingCategory = '';
  }
}

/* ============== NAVIGASI HALAMAN ============== */
function hideAllWrappers() {
  ['public-wrapper', 'login-wrapper', 'operator-wrapper', 'admin-wrapper'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('d-none');
  });
  if (APP_STATE.refreshTimer) {
    clearInterval(APP_STATE.refreshTimer);
    APP_STATE.refreshTimer = null;
  }
}

function showPublicPage(sectionId) {
  const pubEl = document.getElementById('public-wrapper');
  const wasHidden = pubEl.classList.contains('d-none');
  hideAllWrappers();
  pubEl.classList.remove('d-none');

  if (wasHidden || !APP_STATE.publicStats) loadPublicStats();
  if (sectionId === 'sec-form') {
    ensureLeafletReady().then(map => {
      if (map) setTimeout(() => map.invalidateSize(), 250);
    }).catch(() => {});
  } else if (APP_STATE.map) {
    setTimeout(() => APP_STATE.map.invalidateSize(), 200);
  }

  setTimeout(() => {
    buildCategoryDots();
    startCategoryAutoPlay();
  }, 200);

  document.querySelectorAll('#pubNav .nav-link').forEach(l => {
    l.classList.toggle('active', l.getAttribute('data-sec') === sectionId);
  });

  const navCollapse = document.getElementById('pubNav');
  if (navCollapse && navCollapse.classList.contains('show')) {
    bootstrap.Collapse.getOrCreateInstance(navCollapse).hide();
  }

  if (!sectionId || sectionId === 'sec-beranda') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    setTimeout(() => {
      const target = document.getElementById(sectionId);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }
}

function openLoginOrDashboard() {
  if (APP_STATE.token && APP_STATE.user) {
    enterDashboard(APP_STATE.user);
  } else {
    hideAllWrappers();
    stopCategoryAutoPlay();
    document.getElementById('login-wrapper').classList.remove('d-none');
    window.scrollTo({ top: 0 });
  }
}

/* ============== KIRIM PENGADUAN PUBLIK ============== */
async function handleComplaintSubmit(e) {
  e.preventDefault();

  const nama = document.getElementById('inp-nama').value.trim();
  const wa = document.getElementById('inp-wa').value.trim();
  const kategori = document.getElementById('inp-kategori').value;
  const tanggalPengaduan = document.getElementById('inp-tgl-pengaduan').value;
  const lokasiMapUrl = document.getElementById('inp-lokasi-map-url').value.trim();
  const lokasiCatatan = document.getElementById('inp-lokasi-catatan').value.trim();
  const isi = document.getElementById('inp-isi').value.trim();
  const persetujuan = document.getElementById('inp-persetujuan').checked;

  if (!/^[A-Za-zÀ-ÿ\s.'-]{2,100}$/.test(nama) || !/[A-Za-zÀ-ÿ]{2}/.test(nama.replace(/[^A-Za-zÀ-ÿ]/g, ''))) {
    notify('warning', 'Nama Tidak Valid', 'Nama Lengkap wajib diisi minimal 2 huruf (hanya huruf dan spasi).');
    document.getElementById('inp-nama').focus();
    return;
  }
  if (!/^\d{8,15}$/.test(wa)) {
    notify('warning', 'Nomor WA Tidak Valid', 'Nomor WhatsApp pelapor wajib terdiri dari 8 sampai 15 digit angka.');
    document.getElementById('inp-wa').focus();
    return;
  }
  if (!kategori) {
    notify('warning', 'Kategori Kosong', 'Silakan pilih kategori pengaduan terlebih dahulu.');
    document.getElementById('inp-kategori').focus();
    return;
  }
  if (!tanggalPengaduan) {
    notify('warning', 'Tanggal Kosong', 'Silakan pilih tanggal pengaduan terlebih dahulu.');
    document.getElementById('inp-tgl-pengaduan').focus();
    return;
  }
  if (!lokasiMapUrl) {
    notify('warning', 'Lokasi Belum Ditandai', 'Klik peta atau tekan tombol "Gunakan Lokasi Saya (GPS)" untuk menandai lokasi kejadian.');
    return;
  }
  if (isi.length < 10) {
    notify('warning', 'Kronologi Terlalu Singkat', 'Mohon jelaskan isi kronologi/pengaduan minimal 10 karakter.');
    document.getElementById('inp-isi').focus();
    return;
  }
  if (APP_STATE.photoList.length < 3 || APP_STATE.photoList.length > 5) {
    notify('warning', 'Jumlah Foto Belum Sesuai', 'Wajib mengunggah minimal 3 foto dan maksimal 5 foto lokasi/kejadian.');
    return;
  }
  if (!persetujuan) {
    notify('warning', 'Persetujuan Wajib Dicentang', 'Silakan centang pernyataan persetujuan penggunaan data sebelum mengirim pengaduan.');
    document.getElementById('inp-persetujuan').focus();
    return;
  }

  const btn = document.getElementById('btn-submit-pengaduan');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Mengirim...</span>';

  try {
    const payload = {
      nama, whatsapp: wa, kategori, tanggalPengaduan, lokasiMapUrl, lokasiCatatan, isi, persetujuan,
      lampiranList: APP_STATE.photoList.map(p => ({ base64: p.base64, mimeType: p.mimeType, name: p.name }))
    };

    const res = await runServer('submitComplaint', payload);
    if (!res.success) {
      notify('error', 'Gagal Mengirim', res.message);
    } else {
      APP_STATE.lastTicket = res.data.nomorTiket;
      document.getElementById('res-ticket-number').textContent = res.data.nomorTiket;
      document.getElementById('ticket-success-box').classList.remove('d-none');
      document.getElementById('form-pengaduan').classList.add('d-none');
      notify('success', 'Pengaduan Terkirim', 'Nomor Tiket Anda: ' + res.data.nomorTiket);
      loadPublicStats();
    }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-send-fill"></i><span>Kirim Pengaduan</span>';
  }
}

function resetComplaintForm() {
  document.getElementById('form-pengaduan').reset();
  const tglPengaduanEl = document.getElementById('inp-tgl-pengaduan');
  if (tglPengaduanEl) tglPengaduanEl.value = getTodayLocalISO();

  const errNama = document.getElementById('err-nama');
  const errWa = document.getElementById('err-wa');
  if (errNama) errNama.classList.add('d-none');
  if (errWa) errWa.classList.add('d-none');

  APP_STATE.photoList = [];
  renderPhotoPreviews();

  document.getElementById('inp-lokasi-map-url').value = '';
  document.getElementById('map-coord-badge').textContent = '';
  document.getElementById('map-preview-link').classList.add('d-none');
  document.getElementById('map-status-text').innerHTML =
    '<i class="bi bi-geo-alt-fill me-1" style="color:var(--teal-primary);"></i>Klik atau geser pin di peta untuk menandai titik Google Maps.';
  if (APP_STATE.map && APP_STATE.mapMarker) {
    APP_STATE.map.removeLayer(APP_STATE.mapMarker);
    APP_STATE.mapMarker = null;
  }

  document.getElementById('ticket-success-box').classList.add('d-none');
  document.getElementById('form-pengaduan').classList.remove('d-none');
  if (APP_STATE.map) setTimeout(() => APP_STATE.map.invalidateSize(), 150);
}

function copyTicketNumber() {
  const text = APP_STATE.lastTicket || '';
  if (!text) return;
  const onCopied = () => Swal.fire({
    toast: true, position: 'top-end', icon: 'success',
    title: 'Nomor tiket disalin', showConfirmButton: false, timer: 1800
  });

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onCopied).catch(() => fallbackCopyText_(text, onCopied));
  } else {
    fallbackCopyText_(text, onCopied);
  }
}

function fallbackCopyText_(text, cb) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    if (cb) cb();
  } catch (e) {
    notify('info', 'Salin Manual', 'Nomor Tiket Anda: ' + text);
  } finally {
    document.body.removeChild(ta);
  }
}

function goCheckMyTicket() {
  showPublicPage('sec-cek-status');
  document.getElementById('cek-ticket-input').value = APP_STATE.lastTicket;
  toggleCekClearBtn();
  handleCheckStatus({ preventDefault: () => {} });
}

/* ============== CEK STATUS PUBLIK ============== */
function toggleCekClearBtn() {
  const inp = document.getElementById('cek-ticket-input');
  const clr = document.getElementById('btn-cek-clear');
  if (!inp || !clr) return;
  clr.classList.toggle('d-none', inp.value.trim().length === 0);
}

function clearCekStatusInput() {
  const inp = document.getElementById('cek-ticket-input');
  if (inp) { inp.value = ''; inp.focus(); }
  toggleCekClearBtn();
  const resultEl = document.getElementById('cek-status-result');
  if (resultEl) resultEl.classList.add('d-none');
}

async function handleCheckStatus(e) {
  e.preventDefault();
  const inp = document.getElementById('cek-ticket-input');
  const ticket = (inp ? inp.value : '').trim().toUpperCase();
  if (!ticket) {
    notify('warning', 'Nomor Tiket Kosong', 'Silakan masukkan nomor tiket pengaduan terlebih dahulu.');
    if (inp) inp.focus();
    return;
  }
  if (inp) inp.value = ticket;

  const btn = document.getElementById('btn-cek-status');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Mencari...</span>';

  try {
    const res = await runServer('checkComplaintStatus', ticket);
    if (!res.success || !res.data) {
      document.getElementById('cek-status-result').classList.add('d-none');
      notify('warning', 'Tidak Ditemukan', res.message || 'Data pengaduan tidak ditemukan.');
    } else {
      const d = res.data;
      document.getElementById('st-tiket').textContent = d.nomorTiket || '-';
      document.getElementById('st-badge').innerHTML = statusBadge(d.status);
      document.getElementById('st-nama').textContent = d.namaPelapor || '-';
      document.getElementById('st-tanggal').textContent = d.tanggalPengaduan || '-';
      document.getElementById('st-kategori').textContent = d.kategori || '-';
      document.getElementById('st-judul').textContent = d.judul || '-';
      document.getElementById('st-catatan').textContent = d.catatanTindakLanjut || '-';

      const riwayat = Array.isArray(d.riwayat) ? d.riwayat : [];
      document.getElementById('st-timeline').innerHTML = riwayat.length === 0
        ? '<div class="small text-muted">Belum ada riwayat perubahan status.</div>'
        : riwayat.map(r => `
            <div class="timeline-item">
              <div class="small text-muted">${esc(r.tanggal)} &bull; Petugas: <strong>${esc(r.operator)}</strong></div>
              <div class="my-1">${statusBadge(r.statusBaru)}</div>
              <div class="small">${esc(r.catatan)}</div>
            </div>
          `).join('');

      document.getElementById('cek-status-result').classList.remove('d-none');
    }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-search"></i><span>Cari Status Pengaduan</span>';
  }
}

/* ============== AUTENTIKASI & MASUK DASHBOARD ============== */
function resetPasswordFieldVisibility_(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  el.type = 'password';
  const trigger = el.parentElement ? el.parentElement.querySelector('button') : null;
  if (trigger) {
    const icon = trigger.querySelector('i');
    if (icon) icon.className = 'bi bi-eye';
    trigger.setAttribute('aria-label', 'Tampilkan password');
  }
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-login-submit');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Memverifikasi...';

  try {
    const u = document.getElementById('login-username').value.trim();
    const p = document.getElementById('login-password').value;
    const res = await runServer('loginUser', u, p);
    if (!res.success) {
      notify('error', 'Login Gagal', res.message);
    } else {
      APP_STATE.token = res.token;
      APP_STATE.user = res.user;
      safeStorageSet_(sessionStorage, 'sipm_token', res.token);
      setNavAuthLabel('Dashboard (' + res.user.role + ')');
      document.getElementById('login-password').value = '';
      resetPasswordFieldVisibility_('login-password');
      enterDashboard(res.user);
    }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-box-arrow-in-right me-2"></i>Masuk';
  }
}

async function handleLogout() {
  await runServer('logoutUser', APP_STATE.token).catch(() => {});
  closeAllOpenModals();
  clearAuthDataState();
  setNavAuthLabel('Login Petugas');

  hideAllWrappers();
  const userInp = document.getElementById('login-username');
  const passInp = document.getElementById('login-password');
  if (userInp) userInp.value = '';
  if (passInp) passInp.value = '';
  resetPasswordFieldVisibility_('login-password');

  document.getElementById('login-wrapper').classList.remove('d-none');
  window.scrollTo({ top: 0 });
  if (userInp) userInp.focus();
}

function setActiveTabUI_(tabSelector, sidebarId, tabId, el) {
  document.querySelectorAll(tabSelector).forEach(t => t.classList.add('d-none'));
  const tabEl = document.getElementById(tabId);
  if (tabEl) tabEl.classList.remove('d-none');
  document.querySelectorAll('#' + sidebarId + ' .side-link').forEach(a => a.classList.remove('active'));
  const activeLink = el || document.querySelector(`#${sidebarId} .side-link[data-tab="${tabId}"]`);
  if (activeLink) activeLink.classList.add('active');
}

function enterDashboard(user) {
  closeAllOpenModals();
  hideAllWrappers();
  stopCategoryAutoPlay();
  APP_STATE.knownPendingTickets = null;

  const initial = (user.nama || 'U').trim().charAt(0).toUpperCase();
  if (user.role === 'Admin') {
    document.getElementById('admin-wrapper').classList.remove('d-none');
    document.getElementById('adm-user-name').textContent = user.nama;
    const av = document.getElementById('adm-avatar-initial');
    if (av) av.textContent = initial;
    setActiveTabUI_('.adm-tab', 'adm-sidebar', 'adm-tab-stats');
    loadAdminStats();
    APP_STATE.refreshTimer = setInterval(() => {
      if (!document.hidden) loadAdminStats();
    }, 30000);
  } else {
    document.getElementById('operator-wrapper').classList.remove('d-none');
    document.getElementById('op-user-name').textContent = user.nama;
    const av = document.getElementById('op-avatar-initial');
    if (av) av.textContent = initial;
    setActiveTabUI_('.op-tab', 'op-sidebar', 'op-tab-stats');
    loadOperatorData();
    APP_STATE.refreshTimer = setInterval(() => {
      if (!document.hidden) loadOperatorStats();
    }, 30000);
  }
  window.scrollTo({ top: 0 });
}

/* ============== NOTIFIKASI HEADER, AKSI CEPAT & FEED AKTIVITAS ============== */
function openDashboardQuickSearch(rolePrefix, query) {
  const targetTab = rolePrefix === 'adm' ? 'adm-tab-complaints' : 'op-tab-data';
  const inp = document.getElementById(rolePrefix + '-flt-search');
  if (inp) inp.value = String(query || '').trim();
  if (rolePrefix === 'adm') switchAdmTab(targetTab);
  else switchOpTab(targetTab);
}

function exportDashboardQuick(rolePrefix) {
  if (rolePrefix === 'adm') switchAdmTab('adm-tab-report');
  else switchOpTab('op-tab-report');
}

function renderHeaderNotificationList_(rolePrefix, pendingList) {
  const list = Array.isArray(pendingList) ? pendingList : [];
  const readSet = getReadTickets_();
  const unread = list.filter(n => !readSet.includes(n.nomorTiket));

  const badge = document.getElementById(rolePrefix + '-notif-badge');
  if (badge) {
    badge.textContent = unread.length;
    badge.classList.toggle('d-none', unread.length === 0);
  }

  const sideBadge = document.getElementById(rolePrefix + '-side-pending');
  if (sideBadge) {
    sideBadge.textContent = list.length;
    sideBadge.classList.toggle('d-none', list.length === 0);
  }

  const listEl = document.getElementById(rolePrefix + '-notif-list');
  if (listEl) {
    listEl.innerHTML = list.length === 0
      ? '<div class="p-3 text-center text-muted">Tidak ada pengaduan baru menunggu.</div>'
      : list.map(n => `
          <a href="javascript:void(0)" class="list-group-item list-group-item-action ${readSet.includes(n.nomorTiket) ? '' : 'bg-info-subtle'}" data-action="detail" data-ticket="${esc(n.nomorTiket)}">
            <div class="d-flex justify-content-between align-items-center mb-1">
              <strong style="color:var(--teal-primary);">${esc(n.nomorTiket)}</strong>
              <span class="text-muted" style="font-size:0.72rem;">${esc(n.tanggal)}</span>
            </div>
            <div class="fw-semibold text-dark text-truncate">${esc(n.nama)} &bull; ${esc(n.kategori)}</div>
            <div class="text-muted text-truncate" style="font-size:0.78rem;">${esc(n.judul)}</div>
          </a>
        `).join('');
  }
}

function updateHeaderNotifications(rolePrefix, pendingList) {
  const list = Array.isArray(pendingList) ? pendingList : [];
  APP_STATE.pendingNotifications[rolePrefix] = list;
  const currentTickets = list.map(n => n.nomorTiket);

  if (APP_STATE.knownPendingTickets !== null) {
    const newlyArrived = list.filter(n => !APP_STATE.knownPendingTickets.includes(n.nomorTiket));
    if (newlyArrived.length > 0) {
      const bellBtn = document.getElementById(rolePrefix + '-notif-btn');
      if (bellBtn) {
        bellBtn.classList.remove('bell-ring');
        void bellBtn.offsetWidth;
        bellBtn.classList.add('bell-ring');
      }
      const first = newlyArrived[0];
      Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'info',
        title: 'Pengaduan Baru Masuk!',
        text: `${first.nomorTiket} - ${first.nama} (${first.kategori})`,
        showConfirmButton: false,
        timer: 5000,
        timerProgressBar: true
      });
    }
  }
  APP_STATE.knownPendingTickets = currentTickets;
  renderHeaderNotificationList_(rolePrefix, list);
}

function markAllNotifRead(rolePrefix) {
  const p = rolePrefix || (APP_STATE.user && APP_STATE.user.role === 'Admin' ? 'adm' : 'op');
  const cached = APP_STATE.pendingNotifications[p] || [];
  const items = cached.length > 0
    ? cached.map(n => n.nomorTiket).filter(Boolean)
    : Array.from(document.querySelectorAll('#' + p + '-notif-list [data-ticket]')).map(el => el.getAttribute('data-ticket'));
  const prev = getReadTickets_();
  saveReadTickets_(prev.concat(items));
  renderHeaderNotificationList_(p, cached);
}

function renderRecentActivityList(containerId, list) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!Array.isArray(list) || list.length === 0) {
    el.innerHTML = '<div class="text-center text-muted small py-3">Belum ada aktivitas tercatat.</div>';
    return;
  }
  el.innerHTML = list.map(a => {
    const aksiStr = String(a.aksi || '');
    const st = activityBadgeStyle(aksiStr);
    return `
      <div class="activity-row">
        <span class="activity-ico" style="background:${st.bg};color:${st.color};"><i class="bi ${st.icon}"></i></span>
        <div class="flex-grow-1 min-w-0">
          <div class="small text-dark lh-sm"><strong>${esc(a.pengguna)}</strong> <span class="text-muted">(${esc(aksiStr.replace(/_/g, ' '))})</span></div>
          <div class="text-muted text-truncate" style="font-size:0.77rem;">${esc(a.target)} &bull; ${esc(a.keterangan)}</div>
          <div class="text-secondary" style="font-size:0.71rem;">${esc(a.waktu)}</div>
        </div>
      </div>
    `;
  }).join('');
}

/* ============== DASHBOARD OPERATOR ============== */
function switchOpTab(tabId, el) {
  setActiveTabUI_('.op-tab', 'op-sidebar', tabId, el);
  if (window.innerWidth < 992 && document.getElementById('op-sidebar').classList.contains('show')) {
    toggleSidebar('op-sidebar', 'op-backdrop');
  }

  if (tabId === 'op-tab-stats') loadOperatorStats();
  if (tabId === 'op-tab-data') loadComplaintTable('op');
  if (tabId === 'op-tab-report') generateReport('op');
  if (tabId === 'op-tab-activity') loadActivityLogs('op');
}

async function loadOperatorData() {
  await loadOperatorStats();
  await loadComplaintTable('op');
}

async function loadOperatorStats() {
  try {
    const res = await runServer('getDashboardStats', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res) || !res.success || !res.data) return;
    const d = res.data;
    const traffic = d.traffic || { total: 0, today: 0, dailyLabels: [], dailyCounts: [] };
    const pendingList = Array.isArray(d.pendingNotifications) ? d.pendingNotifications : [];

    document.getElementById('op-st-total').textContent = d.total ?? 0;
    document.getElementById('op-st-baru').textContent = '+' + (d.baruHariIni ?? 0);
    document.getElementById('op-st-menunggu').textContent = d.menunggu ?? 0;
    document.getElementById('op-st-diproses').textContent = d.diproses ?? 0;
    document.getElementById('op-st-selesai').textContent = d.selesai ?? 0;
    document.getElementById('op-st-ditolak').textContent = d.ditolak ?? 0;
    document.getElementById('op-st-traffic').textContent = traffic.total ?? 0;
    document.getElementById('op-st-traffic-today').textContent = '+' + (traffic.today ?? 0) + ' hari ini';

    updateHeaderNotifications('op', pendingList);
    renderRecentActivityList('op-recent-activity', d.recentActivities);

    const opStatsTab = document.getElementById('op-tab-stats');
    const isStatsVisible = opStatsTab && !opStatsTab.classList.contains('d-none');
    const canvas = document.getElementById('op-traffic-chart');
    if (isStatsVisible && canvas && typeof Chart !== 'undefined') {
      if (APP_STATE.opTrafficChart) APP_STATE.opTrafficChart.destroy();
      const ctx = canvas.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 0, 240);
      grad.addColorStop(0, 'rgba(13, 143, 159, 0.25)');
      grad.addColorStop(1, 'rgba(13, 143, 159, 0.01)');

      APP_STATE.opTrafficChart = new Chart(canvas, {
        type: 'line',
        data: {
          labels: Array.isArray(traffic.dailyLabels) ? traffic.dailyLabels : [],
          datasets: [{
            label: 'Kunjungan Web',
            data: Array.isArray(traffic.dailyCounts) ? traffic.dailyCounts : [],
            borderColor: '#0d8f9f',
            backgroundColor: grad,
            fill: true,
            tension: 0.35,
            pointRadius: 3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#f1f5f9' } }
          }
        }
      });
    }

    document.getElementById('op-pending-tbody').innerHTML = pendingList.length === 0
      ? '<tr><td colspan="6" class="text-center text-muted py-4">Seluruh pengaduan sudah diverifikasi.</td></tr>'
      : pendingList.map(n => `
          <tr>
            <td class="fw-bold" style="color:var(--teal-primary);">${esc(n.nomorTiket)}</td>
            <td>${esc(n.tanggal)}</td>
            <td>${esc(n.nama)}</td>
            <td>${esc(n.kategori)}</td>
            <td>${esc(n.judul)}</td>
            <td><button type="button" class="btn btn-gov btn-sm py-1 px-2" data-action="detail" data-ticket="${esc(n.nomorTiket)}">Tindak Lanjut</button></td>
          </tr>
        `).join('');
  } catch (err) {
    console.error('Gagal memuat statistik operator:', err);
  }
}

/* ============== DASHBOARD ADMIN ============== */
function switchAdmTab(tabId, el) {
  setActiveTabUI_('.adm-tab', 'adm-sidebar', tabId, el);
  if (window.innerWidth < 992 && document.getElementById('adm-sidebar').classList.contains('show')) {
    toggleSidebar('adm-sidebar', 'adm-backdrop');
  }

  if (tabId === 'adm-tab-stats') loadAdminStats();
  if (tabId === 'adm-tab-complaints') loadComplaintTable('adm');
  if (tabId === 'adm-tab-users') loadUsersTable();
  if (tabId === 'adm-tab-report') generateReport('adm');
  if (tabId === 'adm-tab-activity') loadActivityLogs('adm');
  if (tabId === 'adm-tab-settings') loadAdminSettings();
  if (tabId === 'adm-tab-logs') loadWaLogs();
}

async function loadAdminStats() {
  try {
    const res = await runServer('getDashboardStats', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res) || !res.success || !res.data) return;
    const d = res.data;
    const traffic = d.traffic || { total: 0, today: 0, mobile: 0, desktop: 0, dailyLabels: [], dailyCounts: [] };
    const pendingList = Array.isArray(d.pendingNotifications) ? d.pendingNotifications : [];
    const operatorNames = Array.isArray(d.operatorNames) ? d.operatorNames : [];
    const recentComplaints = Array.isArray(d.recentComplaints) ? d.recentComplaints : [];
    APP_STATE.adminStatsCache = d;

    document.getElementById('adm-st-total').textContent = d.total ?? 0;
    document.getElementById('adm-st-belum').textContent = d.belumDiproses ?? 0;
    document.getElementById('adm-st-selesai').textContent = d.selesai ?? 0;
    document.getElementById('adm-st-operator').textContent = d.totalOperator ?? 0;
    document.getElementById('adm-st-traffic').textContent = traffic.total ?? 0;
    document.getElementById('adm-st-traffic-today').textContent = '+' + (traffic.today ?? 0) + ' hari ini';
    document.getElementById('adm-st-menunggu-txt').textContent = (d.menunggu ?? 0) + ' menunggu verifikasi';
    document.getElementById('adm-st-rate-txt').textContent = (d.persenSelesai ?? 0) + '%';

    const gEl = document.getElementById('adm-st-growth');
    const gVal = Number(d.complaintsGrowthPct) || 0;
    gEl.textContent = (gVal >= 0 ? '↑ ' : '↓ ') + Math.abs(gVal) + '%';
    gEl.className = gVal >= 0 ? 'kpi-trend-up' : 'kpi-trend-down';

    const opSel = document.getElementById('adm-rep-operator');
    if (opSel) {
      const prevOp = opSel.value;
      opSel.innerHTML = '<option value="">Semua Operator</option>' +
        operatorNames.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      if (prevOp && operatorNames.includes(prevOp)) {
        opSel.value = prevOp;
      }
    }

    updateHeaderNotifications('adm', pendingList);

    const admStatsTab = document.getElementById('adm-tab-stats');
    if (admStatsTab && !admStatsTab.classList.contains('d-none')) {
      renderAdminMainChart(APP_STATE.adminChartMode);
    }

    renderAdminSideChannels(d);
    renderRecentActivityList('adm-recent-activity', d.recentActivities);

    const rcEl = document.getElementById('adm-recent-complaints');
    if (rcEl) {
      rcEl.innerHTML = recentComplaints.length === 0
        ? '<tr><td colspan="5" class="text-center text-muted py-4">Belum ada data pengaduan.</td></tr>'
        : recentComplaints.map(r => `
            <tr style="cursor:pointer;" data-action="detail" data-ticket="${esc(r.nomorTiket)}">
              <td><a href="javascript:void(0)" class="fw-semibold text-decoration-none" style="color:var(--teal-primary);">${esc(r.nomorTiket)}</a></td>
              <td>${esc(r.nama)}</td>
              <td class="text-muted">${esc(String(r.tanggal || '').substring(0, 10))}</td>
              <td>${statusBadge(r.status)}</td>
              <td class="text-truncate" style="max-width:170px;">${esc(r.kategori)}</td>
            </tr>
          `).join('');
    }
  } catch (err) {
    console.error('Gagal memuat statistik admin:', err);
  }
}

function switchAdminChart(mode) {
  APP_STATE.adminChartMode = mode;
  document.getElementById('adm-btn-ch-complaint').classList.toggle('active', mode === 'complaint');
  document.getElementById('adm-btn-ch-traffic').classList.toggle('active', mode === 'traffic');
  renderAdminMainChart(mode);
}

function renderAdminMainChart(mode) {
  const d = APP_STATE.adminStatsCache;
  const canvas = document.getElementById('chart-monthly');
  if (!d || !canvas || typeof Chart === 'undefined') return;
  if (APP_STATE.chartMonthly) APP_STATE.chartMonthly.destroy();

  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 285);
  grad.addColorStop(0, 'rgba(13, 143, 159, 0.24)');
  grad.addColorStop(1, 'rgba(13, 143, 159, 0.01)');

  const titleEl = document.getElementById('adm-main-chart-title');
  const subEl = document.getElementById('adm-main-chart-sub');
  const traffic = d.traffic || {};
  const charts = d.charts || {};

  let labels = [];
  let datasets = [];

  if (mode === 'traffic') {
    titleEl.textContent = 'Traffic Kunjungan Web (14 Hari Terakhir)';
    subEl.textContent = 'Jumlah kunjungan harian pada portal masyarakat';
    labels = Array.isArray(traffic.dailyLabels) ? traffic.dailyLabels : [];
    datasets = [{
      label: 'Kunjungan Web',
      data: Array.isArray(traffic.dailyCounts) ? traffic.dailyCounts : [],
      borderColor: '#0284c7',
      backgroundColor: grad,
      fill: true,
      tension: 0.38,
      borderWidth: 2.4,
      pointRadius: 3
    }];
  } else {
    titleEl.textContent = 'Tren Pengaduan per Bulan';
    subEl.textContent = 'Perbandingan laporan masuk dan selesai (6 bulan terakhir)';
    labels = Array.isArray(charts.months) ? charts.months : [];
    datasets = [
      {
        label: 'Laporan Masuk',
        data: Array.isArray(charts.monthlyCounts) ? charts.monthlyCounts : [],
        borderColor: '#0d8f9f',
        backgroundColor: grad,
        fill: true,
        tension: 0.38,
        borderWidth: 2.4,
        pointRadius: 3
      },
      {
        label: 'Selesai',
        data: Array.isArray(charts.monthlyDoneCounts) ? charts.monthlyDoneCounts : [],
        borderColor: '#64748b',
        backgroundColor: 'transparent',
        fill: false,
        tension: 0.38,
        borderWidth: 2,
        pointRadius: 2.5
      }
    ];
  }

  APP_STATE.chartMonthly = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } } },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#f1f5f9' } }
      }
    }
  });
}

function renderAdminSideChannels(d) {
  const traffic = (d && d.traffic) || { mobile: 0, desktop: 0 };
  const mobileCount = Number(traffic.mobile) || 0;
  const desktopCount = Number(traffic.desktop) || 0;
  const devEl = document.getElementById('adm-traffic-devices');
  if (devEl) {
    const tot = Math.max(1, mobileCount + desktopCount);
    const mobPct = Math.round((mobileCount / tot) * 100);
    const deskPct = Math.round((desktopCount / tot) * 100);
    devEl.innerHTML = `
      <div class="channel-item">
        <div class="channel-meta">
          <span class="channel-name"><i class="bi bi-phone me-1 text-info"></i>Mobile</span>
          <span class="channel-val">${mobileCount} <span class="text-muted fw-normal">&bull; ${mobPct}%</span></span>
        </div>
        <div class="channel-bar"><div class="channel-bar-fill" style="width:${mobPct}%;background:#0284c7;"></div></div>
      </div>
      <div class="channel-item">
        <div class="channel-meta">
          <span class="channel-name"><i class="bi bi-laptop me-1 text-primary"></i>Desktop</span>
          <span class="channel-val">${desktopCount} <span class="text-muted fw-normal">&bull; ${deskPct}%</span></span>
        </div>
        <div class="channel-bar"><div class="channel-bar-fill" style="width:${deskPct}%;background:#0d8f9f;"></div></div>
      </div>
    `;
  }

  const catEl = document.getElementById('adm-top-categories');
  if (catEl) {
    const totalAll = Math.max(1, Number(d && d.total) || 0);
    const topCats = Array.isArray(d && d.topCategories) ? d.topCategories : [];
    catEl.innerHTML = topCats.length === 0
      ? '<div class="small text-muted">Belum ada data kategori.</div>'
      : topCats.map(c => {
          const pct = Math.round(((Number(c.count) || 0) / totalAll) * 100);
          return `
            <div class="channel-item">
              <div class="channel-meta">
                <span class="channel-name" title="${esc(c.name)}">${esc(c.name)}</span>
                <span class="channel-val">${Number(c.count) || 0} <span class="text-muted fw-normal">&bull; ${pct}%</span></span>
              </div>
              <div class="channel-bar"><div class="channel-bar-fill" style="width:${pct}%;"></div></div>
            </div>
          `;
        }).join('');
  }
}

/* ============== LOG AKTIVITAS ============== */
async function loadActivityLogs(rolePrefix) {
  const p = rolePrefix || 'adm';
  const tbody = document.getElementById(p + '-activity-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="text-center py-3 text-muted">Memuat log aktivitas...</td></tr>';

  try {
    const filter = p === 'adm' ? {
      search: (document.getElementById('adm-act-search') || {}).value || '',
      aksi: (document.getElementById('adm-act-filter') || {}).value || ''
    } : {};

    const res = await runServer('getActivityLogs', APP_STATE.token, filter);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-3">${esc(res.message || 'Gagal memuat log aktivitas.')}</td></tr>`;
      return;
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="6" class="text-center text-muted py-4">Belum ada catatan aktivitas.</td></tr>'
      : rows.map(l => {
          const st = activityBadgeStyle(l['Aksi']);
          return `
            <tr>
              <td class="text-muted text-nowrap">${esc(l['Waktu'])}</td>
              <td class="fw-semibold">${esc(l['Pengguna'])}</td>
              <td><span class="badge bg-light text-dark border">${esc(l['Role'])}</span></td>
              <td><span class="badge rounded-pill" style="background:${st.bg};color:${st.color};">${esc(l['Aksi'])}</span></td>
              <td><code>${esc(l['Target'])}</code></td>
              <td>${esc(l['Keterangan'])}</td>
            </tr>
          `;
        }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-3">${esc(err.message)}</td></tr>`;
  }
}

/* ============== TABEL PENGADUAN & PAGINATION ============== */
async function loadComplaintTable(prefix) {
  const tbody = document.getElementById(prefix + '-table-tbody');
  if (!tbody) return;
  const reqId = ++APP_STATE.tableReqSeq[prefix];
  tbody.innerHTML = '<tr><td colspan="8" class="text-center py-3 text-muted">Memuat data...</td></tr>';

  try {
    const filters = {
      search: document.getElementById(prefix + '-flt-search').value.trim(),
      kategori: document.getElementById(prefix + '-flt-kategori').value,
      status: document.getElementById(prefix + '-flt-status').value,
      startDate: document.getElementById(prefix + '-flt-start').value,
      endDate: document.getElementById(prefix + '-flt-end').value
    };

    const res = await runServer('getComplaints', APP_STATE.token, filters);
    if (reqId !== APP_STATE.tableReqSeq[prefix]) return;
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-3 text-danger">${esc(res.message || 'Gagal memuat data pengaduan.')}</td></tr>`;
      notify('error', 'Gagal Memuat Data', res.message || 'Gagal memuat data pengaduan.');
      return;
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    if (prefix === 'op') { APP_STATE.opRows = rows; APP_STATE.opPage = 1; }
    else { APP_STATE.admRows = rows; APP_STATE.admPage = 1; }
    renderComplaintPage(prefix);
  } catch (err) {
    if (reqId !== APP_STATE.tableReqSeq[prefix]) return;
    tbody.innerHTML = `<tr><td colspan="8" class="text-center py-3 text-danger">${esc(err.message)}</td></tr>`;
  }
}

function renderComplaintPage(prefix) {
  const rows = prefix === 'op' ? APP_STATE.opRows : APP_STATE.admRows;
  const page = prefix === 'op' ? APP_STATE.opPage : APP_STATE.admPage;
  const totalPages = Math.max(1, Math.ceil(rows.length / APP_STATE.pageSize));
  const start = (page - 1) * APP_STATE.pageSize;
  const slice = rows.slice(start, start + APP_STATE.pageSize);
  const tbody = document.getElementById(prefix + '-table-tbody');

  if (slice.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted">Tidak ada data pengaduan sesuai filter.</td></tr>';
  } else {
    tbody.innerHTML = slice.map(r => {
      const ticket = esc(r['Nomor Tiket']);
      const col7 = prefix === 'op'
        ? renderAttachmentButtons(r['Link Lampiran'], true)
        : esc(r['Operator Penanggung Jawab'] || '-');

      const actions = prefix === 'op'
        ? `<button type="button" class="btn btn-gov btn-sm py-0" data-action="detail" data-ticket="${ticket}">Detail / Proses</button>`
        : `<div class="btn-group btn-group-sm">
             <button type="button" class="btn btn-outline-primary" title="Detail & Tindak Lanjut" data-action="detail" data-ticket="${ticket}"><i class="bi bi-eye"></i></button>
             <button type="button" class="btn btn-outline-warning" title="Edit Data" data-action="edit-complaint" data-ticket="${ticket}"><i class="bi bi-pencil"></i></button>
             <button type="button" class="btn btn-outline-danger" title="Hapus" data-action="delete-complaint" data-ticket="${ticket}"><i class="bi bi-trash"></i></button>
           </div>`;

      return `
        <tr>
          <td class="fw-bold" style="color:var(--teal-primary);">${ticket}</td>
          <td>${esc(r['Tanggal Pengaduan'])}</td>
          <td>${esc(r['Nama Pelapor'])}</td>
          <td>${esc(r['Kategori'])}</td>
          <td>${esc(r['Judul'])}</td>
          <td>${statusBadge(r['Status'])}</td>
          <td>${col7}</td>
          <td>${actions}</td>
        </tr>`;
    }).join('');
  }

  document.getElementById(prefix + '-page-info').textContent = `Menampilkan ${slice.length} dari ${rows.length} data (Hal. ${page}/${totalPages})`;
  document.getElementById(prefix + '-pagination').innerHTML = `
    <button type="button" class="btn btn-outline-secondary" ${page <= 1 ? 'disabled' : ''} onclick="changeTablePage('${prefix}', ${page - 1})">&laquo; Prev</button>
    <button type="button" class="btn btn-outline-secondary" ${page >= totalPages ? 'disabled' : ''} onclick="changeTablePage('${prefix}', ${page + 1})">Next &raquo;</button>
  `;
}

function changeTablePage(prefix, nextPage) {
  if (prefix === 'op') APP_STATE.opPage = nextPage;
  else APP_STATE.admPage = nextPage;
  renderComplaintPage(prefix);
}

/* ============== MODAL DETAIL & TINDAK LANJUT ============== */
async function openDetailModal(nomorTiket) {
  try {
    const readSet = getReadTickets_();
    if (nomorTiket && !readSet.includes(nomorTiket)) {
      readSet.push(nomorTiket);
      saveReadTickets_(readSet);
      const rolePrefix = APP_STATE.user && APP_STATE.user.role === 'Admin' ? 'adm' : 'op';
      renderHeaderNotificationList_(rolePrefix, APP_STATE.pendingNotifications[rolePrefix]);
    }

    const res = await runServer('getComplaintDetail', APP_STATE.token, nomorTiket);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success || !res.data) { notify('error', 'Gagal', res.message || 'Detail pengaduan tidak ditemukan.'); return; }

    const d = res.data;
    document.getElementById('fu-tiket').value = d['Nomor Tiket'] || '';
    document.getElementById('fu-status').value = d['Status'] || '';
    document.getElementById('fu-catatan').value = '';
    document.getElementById('fu-selesai').value = '';

    document.getElementById('det-info-box').innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-2">
        <strong class="fs-6" style="color:var(--teal-primary);">${esc(d['Nomor Tiket'])}</strong>
        ${statusBadge(d['Status'])}
      </div>
      <div class="row g-2">
        <div class="col-md-6"><strong>Pelapor:</strong> ${esc(d['Nama Pelapor'])}</div>
        <div class="col-md-6"><strong>WhatsApp:</strong> ${esc(d['Nomor WhatsApp'])}</div>
        <div class="col-md-6"><strong>Tanggal Pengaduan:</strong> ${esc(d['Tanggal Pengaduan'])}</div>
        <div class="col-md-6"><strong>Kategori:</strong> ${esc(d['Kategori'])}</div>
        <div class="col-12"><strong>Lokasi Kejadian:</strong> ${renderLocationWithMapLink(d['Lokasi Kejadian'])}</div>
        <div class="col-12"><strong>Kronologi:</strong><div class="bg-white p-2 border rounded mt-1">${esc(d['Isi Pengaduan'])}</div></div>
        <div class="col-12"><strong>Foto Lampiran:</strong> ${renderAttachmentButtons(d['Link Lampiran'], false)}</div>
      </div>
    `;

    const riwayat = Array.isArray(res.riwayat) ? res.riwayat : [];
    document.getElementById('det-timeline').innerHTML = riwayat.length === 0
      ? '<div class="text-muted">Belum ada riwayat penanganan.</div>'
      : riwayat.map(r => `
          <div class="timeline-item">
            <div class="text-muted">${esc(r['Tanggal'])} &bull; <strong>${esc(r['Nama Operator'])}</strong></div>
            <div class="my-1">${statusBadge(r['Status Baru'])}</div>
            <div>${esc(r['Catatan'])}</div>
          </div>
        `).join('');

    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalDetailPengaduan')).show();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

async function handleFollowUpSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-fu-save');
  btn.disabled = true;
  try {
    const payload = {
      nomorTiket: document.getElementById('fu-tiket').value,
      status: document.getElementById('fu-status').value,
      catatan: document.getElementById('fu-catatan').value.trim(),
      keteranganSelesai: document.getElementById('fu-selesai').value.trim()
    };
    const res = await runServer('followUpComplaint', APP_STATE.token, payload);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      notify('error', 'Gagal', res.message);
    } else {
      const modalEl = document.getElementById('modalDetailPengaduan');
      if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).hide();
      notify('success', 'Berhasil', res.message);
      if (APP_STATE.user && APP_STATE.user.role === 'Admin') { loadAdminStats(); loadComplaintTable('adm'); }
      else { loadOperatorData(); }
    }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    btn.disabled = false;
  }
}

/* ============== EDIT & HAPUS PENGADUAN (ADMIN) ============== */
function ensureSelectHasValue_(selId, value) {
  const sel = document.getElementById(selId);
  if (!sel) return;
  const val = String(value || '');
  if (val && !Array.from(sel.options).some(opt => opt.value === val)) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    sel.appendChild(opt);
  }
  sel.value = val;
}

async function openAdminEditModal(ticket) {
  try {
    const res = await runServer('getComplaintDetail', APP_STATE.token, ticket);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success || !res.data) { notify('error', 'Gagal', res.message || 'Data pengaduan tidak ditemukan.'); return; }
    const d = res.data;
    document.getElementById('ed-tiket').value = d['Nomor Tiket'] || '';
    document.getElementById('ed-nama').value = d['Nama Pelapor'] || '';
    document.getElementById('ed-wa').value = d['Nomor WhatsApp'] || '';
    ensureSelectHasValue_('ed-kategori', d['Kategori']);
    ensureSelectHasValue_('ed-status', d['Status']);
    document.getElementById('ed-alamat').value = d['Alamat'] || '';
    document.getElementById('ed-lokasi').value = d['Lokasi Kejadian'] || '';
    document.getElementById('ed-judul').value = d['Judul'] || '';
    document.getElementById('ed-isi').value = d['Isi Pengaduan'] || '';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalEditPengaduan')).show();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

async function handleAdminEditSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-ed-save');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Menyimpan...';
  }
  try {
    const payload = {
      nomorTiket: document.getElementById('ed-tiket').value,
      namaPelapor: document.getElementById('ed-nama').value.trim(),
      whatsapp: document.getElementById('ed-wa').value.trim(),
      kategori: document.getElementById('ed-kategori').value,
      status: document.getElementById('ed-status').value,
      alamat: document.getElementById('ed-alamat').value.trim(),
      lokasi: document.getElementById('ed-lokasi').value.trim(),
      judul: document.getElementById('ed-judul').value.trim(),
      isi: document.getElementById('ed-isi').value.trim()
    };
    const res = await runServer('editComplaintAdmin', APP_STATE.token, payload);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) { notify('error', 'Gagal', res.message); return; }
    const modalEl = document.getElementById('modalEditPengaduan');
    if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    notify('success', 'Berhasil', res.message);
    loadComplaintTable('adm');
    loadAdminStats();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan Perubahan';
    }
  }
}

async function confirmDeleteComplaint(ticket) {
  const ask = await Swal.fire({
    icon: 'warning',
    title: 'Hapus Pengaduan?',
    text: 'Data pengaduan ' + ticket + ' akan dihapus permanen.',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    confirmButtonText: 'Ya, Hapus',
    cancelButtonText: 'Batal'
  });
  if (!ask.isConfirmed) return;
  try {
    const res = await runServer('deleteComplaintAdmin', APP_STATE.token, ticket);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) notify('error', 'Gagal', res.message);
    else { notify('success', 'Terhapus', res.message); loadComplaintTable('adm'); loadAdminStats(); }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

/* ============== MANAJEMEN PENGGUNA (ADMIN - ANTI-XSS) ============== */
async function loadUsersTable() {
  const tbody = document.getElementById('adm-users-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="7" class="text-center py-3 text-muted">Memuat pengguna...</td></tr>';
  try {
    const res = await runServer('getUsers', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-3 text-danger">${esc(res.message || 'Gagal memuat daftar pengguna.')}</td></tr>`;
      notify('error', 'Gagal', res.message || 'Gagal memuat daftar pengguna.');
      return;
    }

    APP_STATE.usersList = Array.isArray(res.data) ? res.data : [];
    tbody.innerHTML = APP_STATE.usersList.length === 0
      ? '<tr><td colspan="7" class="text-center py-4 text-muted">Belum ada data pengguna.</td></tr>'
      : APP_STATE.usersList.map(u => {
          const uid = esc(u.id);
          return `
            <tr>
              <td>${uid}</td>
              <td class="fw-semibold">${esc(u.nama)}</td>
              <td><code>${esc(u.username)}</code></td>
              <td><span class="badge ${u.role === 'Admin' ? 'bg-primary' : 'bg-info text-dark'}">${esc(u.role)}</span></td>
              <td><span class="badge ${u.status === 'Aktif' ? 'bg-success' : 'bg-secondary'}">${esc(u.status)}</span></td>
              <td>${esc(u.tanggalDibuat)}</td>
              <td>
                <div class="btn-group btn-group-sm">
                  <button type="button" class="btn btn-outline-primary" title="Edit" data-action="edit-user" data-uid="${uid}"><i class="bi bi-pencil"></i></button>
                  <button type="button" class="btn btn-outline-warning" title="Reset Password" data-action="reset-password" data-uid="${uid}"><i class="bi bi-key"></i></button>
                  <button type="button" class="btn btn-outline-secondary" title="Aktif/Nonaktif" data-action="toggle-user" data-uid="${uid}"><i class="bi bi-power"></i></button>
                  <button type="button" class="btn btn-outline-danger" title="Hapus" data-action="delete-user" data-uid="${uid}"><i class="bi bi-trash"></i></button>
                </div>
              </td>
            </tr>
          `;
        }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-3 text-danger">${esc(err.message)}</td></tr>`;
  }
}

function findUserById_(userId) {
  return (APP_STATE.usersList || []).find(u => String(u.id) === String(userId)) || null;
}

function openUserModalById(userId) {
  openUserModal(findUserById_(userId));
}

function openUserModal(userObj) {
  document.getElementById('usr-id').value = userObj ? (userObj.id || '') : '';
  document.getElementById('usr-nama').value = userObj ? (userObj.nama || '') : '';
  document.getElementById('usr-username').value = userObj ? (userObj.username || '') : '';
  document.getElementById('usr-role').value = userObj ? (userObj.role || 'Operator') : 'Operator';
  document.getElementById('usr-status').value = userObj ? (userObj.status || 'Aktif') : 'Aktif';
  document.getElementById('usr-password').value = '';
  resetPasswordFieldVisibility_('usr-password');
  document.getElementById('usr-pass-wrap').classList.toggle('d-none', Boolean(userObj));
  document.getElementById('usr-password').required = !userObj;
  document.getElementById('user-modal-title').textContent = userObj ? 'Edit Akun Pengguna' : 'Tambah Akun Baru';
  bootstrap.Modal.getOrCreateInstance(document.getElementById('modalUserForm')).show();
}

async function handleSaveUser(e) {
  e.preventDefault();
  const id = document.getElementById('usr-id').value;
  const password = document.getElementById('usr-password').value;

  if (!id && !isStrongPasswordClient(password)) {
    notify('warning', 'Password Lemah', 'Password minimal 8 karakter dan wajib mengandung kombinasi huruf serta angka.');
    return;
  }

  const btn = document.getElementById('btn-usr-save');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Menyimpan...';
  }

  try {
    const userData = {
      id: id,
      nama: document.getElementById('usr-nama').value.trim(),
      username: document.getElementById('usr-username').value.trim(),
      password: password,
      role: document.getElementById('usr-role').value,
      status: document.getElementById('usr-status').value
    };
    const res = await runServer('saveUser', APP_STATE.token, userData);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) { notify('error', 'Gagal', res.message); return; }
    const modalEl = document.getElementById('modalUserForm');
    if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    notify('success', 'Berhasil', res.message);
    loadUsersTable();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan';
    }
  }
}

async function promptResetPasswordById(userId) {
  const u = findUserById_(userId);
  if (!u) return;

  const { value: newPass, isConfirmed } = await Swal.fire({
    title: 'Reset Password',
    html: `
      <div class="text-start px-2">
        <div class="text-center small text-muted mb-3">
          Akun: <code class="fw-semibold">${esc(u.username)}</code> &bull; ${esc(u.nama || '-')}
        </div>
        <label for="swal-reset-pass" class="form-label small fw-semibold text-dark mb-1">
          Password Baru
        </label>
        <div class="input-group">
          <input
            type="password"
            id="swal-reset-pass"
            class="form-control"
            placeholder="Masukkan password baru..."
            autocomplete="new-password"
          >
          <button
            type="button"
            id="swal-toggle-pass"
            class="btn btn-outline-secondary"
            title="Lihat / Sembunyikan Password"
            tabindex="-1"
          >
            <i class="bi bi-eye" id="swal-toggle-pass-icon"></i>
          </button>
        </div>
        <div class="form-text mt-2" style="font-size: 0.78rem;">
          Minimal 8 karakter, wajib kombinasi huruf dan angka.
        </div>
      </div>
    `,
    width: 440,
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: 'Simpan Password',
    cancelButtonText: 'Batal',
    confirmButtonColor: '#0d8f9f',
    cancelButtonColor: '#6c757d',
    didOpen: () => {
      const inp = document.getElementById('swal-reset-pass');
      const btn = document.getElementById('swal-toggle-pass');
      const ico = document.getElementById('swal-toggle-pass-icon');

      if (inp) {
        inp.focus();
        inp.addEventListener('keydown', ev => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            Swal.clickConfirm();
          }
        });
      }

      if (btn && inp && ico) {
        btn.addEventListener('click', () => {
          const isHidden = inp.type === 'password';
          inp.type = isHidden ? 'text' : 'password';
          ico.className = isHidden ? 'bi bi-eye-slash' : 'bi bi-eye';
          inp.focus();
        });
      }
    },
    preConfirm: () => {
      const inp = document.getElementById('swal-reset-pass');
      const val = inp ? inp.value : '';
      if (!val) {
        Swal.showValidationMessage('Password baru wajib diisi.');
        return false;
      }
      if (!isStrongPasswordClient(val)) {
        Swal.showValidationMessage('Minimal 8 karakter dan wajib kombinasi huruf serta angka.');
        return false;
      }
      return val;
    }
  });

  if (!isConfirmed || !newPass) return;

  try {
    const res = await runServer('resetUserPassword', APP_STATE.token, u.id, newPass);
    if (handleSessionExpiredIfNeeded(res)) return;
    notify(res.success ? 'success' : 'error', res.success ? 'Berhasil' : 'Gagal', res.message);
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

async function handleToggleUser(userId) {
  try {
    const res = await runServer('toggleUserStatus', APP_STATE.token, userId);
    if (handleSessionExpiredIfNeeded(res)) return;
    notify(res.success ? 'success' : 'error', res.success ? 'Diperbarui' : 'Gagal', res.message);
    if (res.success) loadUsersTable();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

async function handleDeleteUserById(userId) {
  const u = findUserById_(userId);
  if (!u) return;
  const ask = await Swal.fire({
    icon: 'warning', title: 'Hapus Akun?', text: 'Akun ' + u.username + ' akan dihapus.',
    showCancelButton: true, confirmButtonColor: '#dc2626', confirmButtonText: 'Hapus'
  });
  if (!ask.isConfirmed) return;
  try {
    const res = await runServer('deleteUser', APP_STATE.token, u.id);
    if (handleSessionExpiredIfNeeded(res)) return;
    notify(res.success ? 'success' : 'error', res.success ? 'Terhapus' : 'Gagal', res.message);
    if (res.success) loadUsersTable();
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

/* ============== PENGATURAN, BACKUP & LOG WA (ADMIN) ============== */
async function loadAdminSettings() {
  try {
    const res = await runServer('getAdminConfig', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success || !res.data) {
      notify('error', 'Gagal Memuat Pengaturan', res.message || 'Konfigurasi tidak tersedia.');
      return;
    }
    const d = res.data;
    document.getElementById('cfg-nama').value = d.namaInstansi || '';
    document.getElementById('cfg-logo').value = d.logo || '';
    document.getElementById('cfg-alamat').value = d.alamat || '';
    document.getElementById('cfg-wa-op').value = d.waOperator || '';
    document.getElementById('cfg-kategori').value = Array.isArray(d.kategori) ? d.kategori.join('\n') : '';
    document.getElementById('cfg-wa-provider').value = d.waProvider || 'cloud_api';
    document.getElementById('cfg-wa-phoneid').value = d.waPhoneNumberId || '';
    document.getElementById('cfg-wa-url').value = d.waApiUrl || '';
    document.getElementById('cfg-drive-id').value = d.driveFolderId || '';
    document.getElementById('cfg-wa-token').value = '';
    const tokBadge = document.getElementById('cfg-token-status');
    tokBadge.textContent = d.hasWaToken ? 'Token Tersimpan' : 'Belum Diatur';
    tokBadge.className = 'badge ms-1 ' + (d.hasWaToken ? 'bg-success' : 'bg-warning text-dark');
  } catch (err) {
    notify('error', 'Gagal Memuat Pengaturan', err.message);
  }
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-save-cfg');
  if (btn) btn.disabled = true;
  try {
    const cfg = {
      namaInstansi: document.getElementById('cfg-nama').value.trim(),
      logo: document.getElementById('cfg-logo').value.trim(),
      alamat: document.getElementById('cfg-alamat').value.trim(),
      waOperator: document.getElementById('cfg-wa-op').value.trim(),
      kategori: document.getElementById('cfg-kategori').value.split('\n').map(s => s.trim()).filter(Boolean),
      waProvider: document.getElementById('cfg-wa-provider').value,
      waPhoneNumberId: document.getElementById('cfg-wa-phoneid').value.trim(),
      waApiUrl: document.getElementById('cfg-wa-url').value.trim(),
      waApiToken: document.getElementById('cfg-wa-token').value.trim(),
      driveFolderId: document.getElementById('cfg-drive-id').value.trim()
    };
    const res = await runServer('saveAdminConfig', APP_STATE.token, cfg);
    if (handleSessionExpiredIfNeeded(res)) return;
    notify(res.success ? 'success' : 'error', res.success ? 'Tersimpan' : 'Gagal', res.message);
    if (res.success) { loadAdminSettings(); loadPublicConfiguration(); }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleBackupDatabase() {
  const btn = document.getElementById('btn-backup-db');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Membackup...';
  }
  try {
    const res = await runServer('backupDatabaseToDrive', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      notify('error', 'Backup Gagal', res.message);
    } else {
      const url = res.data && isSafeHttpUrl(res.data.fileUrl) ? res.data.fileUrl : '';
      Swal.fire({
        icon: 'success',
        title: 'Backup Berhasil',
        html: `<div class="small mb-2">${esc(res.message)}</div>` +
              (url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline-primary">Buka File Backup di Drive</a>` : ''),
        confirmButtonColor: '#0d8f9f'
      });
    }
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-cloud-arrow-down me-1"></i>Backup Database ke Drive';
    }
  }
}

async function handleTestWA() {
  const defaultPhone = document.getElementById('cfg-wa-op').value.split(',')[0] || '';
  const { value: phone } = await Swal.fire({
    title: 'Uji Kirim WhatsApp',
    input: 'text',
    inputValue: defaultPhone.trim(),
    inputLabel: 'Masukkan nomor WhatsApp tujuan (contoh: 6281234567890)',
    showCancelButton: true,
    confirmButtonColor: '#0d8f9f'
  });
  if (!phone) return;
  try {
    const res = await runServer('testWhatsAppConnection', APP_STATE.token, phone);
    if (handleSessionExpiredIfNeeded(res)) return;
    notify(res.success ? 'success' : 'error', res.success ? 'Terkirim' : 'Gagal', res.message);
  } catch (err) {
    notify('error', 'Kesalahan', err.message);
  }
}

async function loadWaLogs() {
  const tbody = document.getElementById('adm-logs-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">Memuat log...</td></tr>';
  try {
    const res = await runServer('getNotificationLogs', APP_STATE.token);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-3">${esc(res.message || 'Gagal memuat log notifikasi.')}</td></tr>`;
      notify('error', 'Gagal Memuat Log WA', res.message || 'Gagal memuat log notifikasi.');
      return;
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="5" class="text-center text-muted py-3">Belum ada log notifikasi.</td></tr>'
      : rows.map(l => `
          <tr>
            <td>${esc(l['Tanggal Kirim'])}</td>
            <td class="fw-semibold">${esc(l['Nomor Tiket'])}</td>
            <td>${esc(l['Nomor Tujuan'])}</td>
            <td><span class="badge ${l['Status Pengiriman'] === 'BERHASIL' ? 'bg-success' : 'bg-danger'}">${esc(l['Status Pengiriman'])}</span></td>
            <td class="text-break" style="max-width:340px;">${esc(l['Respons API'])}</td>
          </tr>
        `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-3">${esc(err.message)}</td></tr>`;
  }
}

/* ============== LAPORAN, EXPORT EXCEL & PDF (LAZY-LOADED) ============== */
function toggleCustomDate(prefix) {
  const isCustom = document.getElementById(prefix + '-periode').value === 'custom';
  document.getElementById(prefix + '-start-wrap').classList.toggle('d-none', !isCustom);
  document.getElementById(prefix + '-end-wrap').classList.toggle('d-none', !isCustom);
}

async function generateReport(rolePrefix) {
  const p = rolePrefix + '-rep';
  const tbody = document.getElementById(p + '-tbody');
  if (!tbody) return;

  const periode = document.getElementById(p + '-periode').value;
  const startDate = document.getElementById(p + '-start').value;
  const endDate = document.getElementById(p + '-end').value;

  if (periode === 'custom') {
    if (!startDate || !endDate) {
      notify('warning', 'Rentang Tanggal Belum Lengkap', 'Silakan pilih tanggal mulai dan tanggal akhir terlebih dahulu.');
      return;
    }
    if (startDate > endDate) {
      notify('warning', 'Rentang Tanggal Tidak Valid', 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir.');
      return;
    }
  }

  tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-3">Memuat laporan...</td></tr>';
  try {
    const filter = {
      periode: periode,
      startDate: startDate,
      endDate: endDate,
      kategori: document.getElementById(p + '-kategori').value,
      status: document.getElementById(p + '-status').value,
      operator: rolePrefix === 'adm' ? document.getElementById('adm-rep-operator').value : ''
    };
    const res = await runServer('getReportData', APP_STATE.token, filter);
    if (handleSessionExpiredIfNeeded(res)) return;
    if (!res.success || !res.data) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center text-danger py-3">${esc(res.message || 'Gagal memuat laporan.')}</td></tr>`;
      notify('error', 'Gagal', res.message || 'Gagal memuat laporan.');
      return;
    }

    APP_STATE.reportCache[rolePrefix] = res.data;
    const d = res.data;
    const rows = Array.isArray(d.rows) ? d.rows : [];
    const byStatus = d.byStatus || {};

    document.getElementById(p + '-summary').innerHTML = `
      <div class="col-md-4"><div class="p-2 px-3 bg-light border rounded small"><strong>Periode:</strong> ${esc(d.periodeLabel)}</div></div>
      <div class="col-md-4"><div class="p-2 px-3 bg-light border rounded small"><strong>Total Data:</strong> ${d.total ?? rows.length} pengaduan</div></div>
      <div class="col-md-4"><div class="p-2 px-3 bg-light border rounded small"><strong>Selesai:</strong> ${byStatus['Selesai'] || 0} pengaduan</div></div>
    `;

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="8" class="text-center text-muted py-3">Tidak ada data pada periode ini.</td></tr>'
      : rows.map((r, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td>${esc(r['Nomor Tiket'])}</td>
            <td>${esc(r['Tanggal Pengaduan'])}</td>
            <td>${esc(r['Nama Pelapor'])}</td>
            <td>${esc(r['Kategori'])}</td>
            <td>${esc(r['Judul'])}</td>
            <td>${esc(r['Status'])}</td>
            <td>${esc(r['Operator Penanggung Jawab'])}</td>
          </tr>
        `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center text-danger py-3">${esc(err.message)}</td></tr>`;
  }
}

async function exportReportExcel(rolePrefix) {
  const rep = APP_STATE.reportCache[rolePrefix];
  if (!rep || !Array.isArray(rep.rows) || rep.rows.length === 0) { notify('info', 'Data Kosong', 'Tampilkan laporan terlebih dahulu.'); return; }

  try {
    if (typeof XLSX === 'undefined') {
      Swal.fire({ title: 'Menyiapkan Export Excel...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      await loadExternalScript_(CDN_LIBS.xlsx);
      Swal.close();
    }

    const sheetData = rep.rows.map((r, i) => ({
      'No': i + 1,
      'Nomor Tiket': r['Nomor Tiket'],
      'Tanggal Pengaduan': r['Tanggal Pengaduan'],
      'Nama Pelapor': r['Nama Pelapor'],
      'WhatsApp': r['Nomor WhatsApp'],
      'Kategori': r['Kategori'],
      'Judul': r['Judul'],
      'Lokasi': r['Lokasi Kejadian'],
      'Status': r['Status'],
      'Operator': r['Operator Penanggung Jawab'],
      'Catatan Tindak Lanjut': r['Catatan Tindak Lanjut'],
      'Tanggal Selesai': r['Tanggal Selesai']
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, 'Laporan_Pengaduan');
    XLSX.writeFile(wb, 'Laporan_Pengaduan_' + getTodayLocalISO() + '.xlsx');
  } catch (err) {
    Swal.close();
    notify('error', 'Gagal Export Excel', err.message);
  }
}

async function exportReportPDF(rolePrefix) {
  const rep = APP_STATE.reportCache[rolePrefix];
  if (!rep || !Array.isArray(rep.rows) || rep.rows.length === 0) { notify('info', 'Data Kosong', 'Tampilkan laporan terlebih dahulu.'); return; }

  try {
    const needsJsPdf = !window.jspdf || !window.jspdf.jsPDF;
    const needsAutoTable = needsJsPdf || typeof window.jspdf.jsPDF.API?.autoTable !== 'function';
    if (needsJsPdf || needsAutoTable) {
      Swal.fire({ title: 'Menyiapkan Export PDF...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      if (needsJsPdf) await loadExternalScript_(CDN_LIBS.jspdf);
      if (typeof window.jspdf?.jsPDF?.API?.autoTable !== 'function') {
        await loadExternalScript_(CDN_LIBS.jspdfAutoTable);
      }
      Swal.close();
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('landscape', 'mm', 'a4');
    const agency = APP_STATE.config ? APP_STATE.config.namaInstansi : 'Sistem Informasi Pengaduan Masyarakat';

    doc.setFontSize(14);
    doc.text('LAPORAN REKAPITULASI PENGADUAN MASYARAKAT', 14, 15);
    doc.setFontSize(10);
    doc.text(agency + ' | Periode: ' + rep.periodeLabel + ' | Total: ' + rep.total + ' Pengaduan', 14, 22);

    doc.autoTable({
      startY: 27,
      head: [['No', 'Nomor Tiket', 'Tanggal', 'Pelapor', 'Kategori', 'Judul', 'Status', 'Operator']],
      body: rep.rows.map((r, i) => [
        i + 1, r['Nomor Tiket'], r['Tanggal Pengaduan'], r['Nama Pelapor'],
        r['Kategori'], r['Judul'], r['Status'], r['Operator Penanggung Jawab']
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [13, 143, 159] }
    });

    doc.save('Laporan_Pengaduan_' + getTodayLocalISO() + '.pdf');
  } catch (err) {
    Swal.close();
    notify('error', 'Gagal Export PDF', err.message);
  }
}
