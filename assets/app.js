(function () {
  'use strict';

  var sb = null;
  var APP_SETTING = null;
  var CURRENT_USER = null;
  var STORAGE_BUCKET = (window.APP_CONFIG && window.APP_CONFIG.STORAGE_BUCKET) || 'selfie-absensi';

  var modeSiswa = 'masuk';
  var modeGuru = 'masuk';
  var html5Scanner = null;
  var jedaScan = false;
  var guruStream = null;
  var gpsWatchId = null;
  var guruLat = null;
  var guruLng = null;
  var guruJarak = null;
  var guruKameraLiveSiap = false;
  var guruFallbackImg = null;

  var cacheRekapGuru = [];
  var cacheRekapSiswa = [];
  var cacheAllSiswa = [];

  // ==================== HELPERS ====================
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function todayISO(offsetDays) {
    var d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function formatShortDate(iso) {
    var parts = String(iso).split('-');
    return parts.length === 3 ? (parts[2] + '/' + parts[1]) : iso;
  }

  function getGreetingIndo() {
    var h = new Date().getHours();
    if (h >= 4 && h < 11) return 'Selamat Pagi';
    if (h >= 11 && h < 15) return 'Selamat Siang';
    if (h >= 15 && h < 18) return 'Selamat Sore';
    return 'Selamat Malam';
  }

  function getInitials(name) {
    var parts = String(name || '').trim().split(/\s+/);
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      if (parts[i]) {
        out += parts[i].charAt(0).toUpperCase();
        if (out.length >= 2) break;
      }
    }
    return out || 'U';
  }

  function randomToken(prefix) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    for (var i = 0; i < 8; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
    return (prefix || 'SISWA') + '-' + out;
  }

  function hitungJarakJS(lat1, lon1, lat2, lon2) {
    var R = 6371000;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function playBeep(ok) {
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = ok ? 'sine' : 'sawtooth';
      osc.frequency.value = ok ? 920 : 280;
      gain.gain.value = 0.16;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(function () { osc.stop(); ctx.close(); }, ok ? 140 : 280);
    } catch (e) {}
  }

  function ucapkan(teks) {
    var chk = document.getElementById('chkSuaraSiswa');
    if (chk && !chk.checked) return;
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(teks);
        u.lang = 'id-ID';
        u.rate = 1.05;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }
  }

  function showNotif(elId, type, msg) {
    var el = document.getElementById(elId);
    if (!el) return;
    el.className = 'alert alert-' + (type === 'success' ? 'success' : (type === 'warning' ? 'warning' : 'error'));
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function getSavedCredentials() {
    var cfgUrl = (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '';
    var cfgKey = (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_ANON_KEY) || '';
    var lsUrl = localStorage.getItem('absensi_supa_url') || '';
    var lsKey = localStorage.getItem('absensi_supa_key') || '';
    var url = (cfgUrl && cfgUrl.indexOf('GANTI-') === -1) ? cfgUrl : lsUrl;
    var key = (cfgKey && cfgKey.indexOf('GANTI-') === -1) ? cfgKey : lsKey;
    return { url: url.trim(), key: key.trim() };
  }

  function initSupabaseClient() {
    var creds = getSavedCredentials();
    if (!creds.url || !creds.key) return false;
    sb = window.supabase.createClient(creds.url, creds.key);
    return true;
  }

  // ==================== UI SHELL CONTROLS ====================
  window.toggleSidebar = function (open) {
    var el = document.getElementById('appSidebar');
    var bd = document.getElementById('sidebarBackdrop');
    if (!el || !bd) return;
    if (open) { el.classList.add('open'); bd.classList.add('open'); }
    else { el.classList.remove('open'); bd.classList.remove('open'); }
  };

  window.toggleTheme = function () {
    var html = document.documentElement;
    var next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    try { localStorage.setItem('absensi_theme', next); } catch (e) {}
  };

  window.openFotoModal = function (src, title) {
    document.getElementById('globalFotoTitle').textContent = title || 'Foto Selfie';
    document.getElementById('globalFotoImg').src = src;
    document.getElementById('globalFotoModal').classList.add('open');
  };

  window.closeFotoModal = function () {
    document.getElementById('globalFotoModal').classList.remove('open');
  };

  window.copyAppLink = function (btn) {
    var txt = document.getElementById('txtAppLink').textContent;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(txt).then(function () {
        var prev = btn.textContent;
        btn.textContent = 'Tersalin!';
        setTimeout(function () { btn.textContent = prev; }, 1500);
      });
    }
  };

  function startClocks() {
    function tick() {
      var str = new Date().toLocaleTimeString('id-ID', { hour12: false });
      document.querySelectorAll('.live-clock').forEach(function (el) { el.textContent = str; });
    }
    tick();
    setInterval(tick, 1000);
  }

  function stopScannerSiswa() {
    if (html5Scanner) {
      try { html5Scanner.clear(); } catch (e) {}
      html5Scanner = null;
    }
  }

  function stopGuruSensors() {
    if (guruStream) {
      guruStream.getTracks().forEach(function (t) { t.stop(); });
      guruStream = null;
    }
    if (gpsWatchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
    guruKameraLiveSiap = false;
  }

  var NAV_ICONS = {
    dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
    siswa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/></svg>',
    guru: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    rekap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>',
    admin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    kartu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>'
  };

  var VIEW_TITLES = {
    dashboard: 'Dashboard Overview',
    siswa: 'Scan Barcode Siswa',
    guru: 'Absensi GPS & Selfie Guru',
    rekap: 'Rekap & Laporan Kehadiran',
    admin: 'Panel Administrator',
    kartu: 'Cetak Kartu Absensi Siswa'
  };

  function renderSidebar(activeView) {
    if (!CURRENT_USER) return;
    document.getElementById('sideSchoolName').textContent = (APP_SETTING && APP_SETTING.nama_sekolah) || 'Absensi Sekolah';
    document.getElementById('sideAvatar').textContent = getInitials(CURRENT_USER.nama_lengkap);
    document.getElementById('sideUserName').textContent = CURRENT_USER.nama_lengkap;
    document.getElementById('sideUserRole').textContent = CURRENT_USER.role + ' • ' + CURRENT_USER.username;
    document.getElementById('topbarTitle').textContent = VIEW_TITLES[activeView] || 'Dashboard';

    var role = CURRENT_USER.role;
    var mainItems = [{ id: 'dashboard', label: 'Dashboard' }];
    if (role === 'admin' || role === 'piket') mainItems.push({ id: 'siswa', label: 'Scan Barcode Siswa' });
    if (role === 'admin' || role === 'guru') mainItems.push({ id: 'guru', label: 'Absen GPS & Selfie' });
    mainItems.push({ id: 'rekap', label: 'Rekap & Laporan' });

    var html = '<div class="nav-section-label">Menu Utama</div>';
    mainItems.forEach(function (it) {
      html += '<button type="button" class="nav-item nav-item-btn ' + (activeView === it.id ? 'active' : '') + '" onclick="navigate(\'' + it.id + '\')">' + NAV_ICONS[it.id] + '<span>' + it.label + '</span></button>';
    });

    if (role === 'admin') {
      html += '<div class="nav-section-label">Administrasi</div>';
      html += '<button type="button" class="nav-item nav-item-btn ' + (activeView === 'admin' ? 'active' : '') + '" onclick="navigate(\'admin\')">' + NAV_ICONS.admin + '<span>Panel Admin</span></button>';
      html += '<button type="button" class="nav-item nav-item-btn ' + (activeView === 'kartu' ? 'active' : '') + '" onclick="navigate(\'kartu\')">' + NAV_ICONS.kartu + '<span>Cetak Kartu Siswa</span></button>';
    }
    document.getElementById('sidebarNav').innerHTML = html;
  }

  async function loadSetting() {
    if (!sb) return;
    var res = await sb.from('pengaturan_sekolah').select('*').limit(1).maybeSingle();
    if (res.data) {
      APP_SETTING = res.data;
      document.title = APP_SETTING.nama_sekolah + ' — Absensi Supabase';
      var lsn = document.getElementById('loginSchoolName');
      if (lsn) lsn.textContent = APP_SETTING.nama_sekolah;
      var lhm = document.getElementById('loginHeroMeta');
      if (lhm) {
        lhm.innerHTML = 'Jam Operasional: <strong>' + String(APP_SETTING.jam_masuk).slice(0, 5) + ' – ' + String(APP_SETTING.jam_pulang).slice(0, 5) + '</strong> &bull; Radius GPS: <strong>' + APP_SETTING.radius_meter + 'm</strong>';
      }
    }
  }

  window.navigate = async function (viewName) {
    stopScannerSiswa();
    stopGuruSensors();
    toggleSidebar(false);

    var sSetup = document.getElementById('screen-setup');
    var sLogin = document.getElementById('screen-login');
    var shell = document.getElementById('appShell');

    sSetup.classList.add('hidden');
    sLogin.classList.add('hidden');
    shell.classList.add('hidden');

    if (!sb || viewName === 'setup') {
      sSetup.classList.remove('hidden');
      return;
    }

    if (!CURRENT_USER || viewName === 'login') {
      sLogin.classList.remove('hidden');
      return;
    }

    shell.classList.remove('hidden');
    ['dashboard', 'siswa', 'guru', 'rekap', 'admin', 'kartu'].forEach(function (v) {
      var el = document.getElementById('view-' + v);
      if (el) el.classList.add('hidden');
    });

    renderSidebar(viewName);
    var target = document.getElementById('view-' + viewName);
    if (target) target.classList.remove('hidden');

    if (viewName === 'dashboard') await loadDashboard();
    else if (viewName === 'siswa') await initViewSiswa();
    else if (viewName === 'guru') await initViewGuru();
    else if (viewName === 'rekap') await initViewRekap();
    else if (viewName === 'admin') await initViewAdmin();
    else if (viewName === 'kartu') await initViewKartu();
  };

  window.bukaModalSetup = function () {
    var creds = getSavedCredentials();
    document.getElementById('setupUrl').value = creds.url;
    document.getElementById('setupKey').value = creds.key;
    navigate('setup');
  };

  window.logoutApp = function () {
    localStorage.removeItem('absensi_supa_user');
    CURRENT_USER = null;
    navigate('login');
  };

  // ==================== DASHBOARD ANALITIK ====================
  async function loadDashboard() {
    await loadSetting();
    renderSidebar('dashboard');
    var today = todayISO();
    var start7 = todayISO(-6);

    document.getElementById('dashEyebrow').textContent = '📅 ' + today + ' • Supabase PostgreSQL Aktif';
    document.getElementById('dashWelcome').textContent = getGreetingIndo() + ', ' + CURRENT_USER.nama_lengkap;

    if (APP_SETTING) {
      document.getElementById('dashHeroMeta').innerHTML =
        '<span class="hero-chip">⏰ Masuk: <strong>' + String(APP_SETTING.jam_masuk).slice(0, 5) + '</strong></span>' +
        '<span class="hero-chip">🏠 Pulang: <strong>' + String(APP_SETTING.jam_pulang).slice(0, 5) + '</strong></span>' +
        '<span class="hero-chip">📍 Radius GPS: <strong>' + APP_SETTING.radius_meter + 'm</strong></span>' +
        '<span class="hero-chip">🌐 Zona: <strong>' + esc(APP_SETTING.zona_waktu) + '</strong></span>';
    }

    var role = CURRENT_USER.role;
    var actBtns = [];
    if (role === 'admin' || role === 'piket') actBtns.push('<button type="button" class="btn btn-white" onclick="navigate(\'siswa\')">📷 Scan Siswa</button>');
    if (role === 'admin' || role === 'guru') actBtns.push('<button type="button" class="btn btn-glass" onclick="navigate(\'guru\')">📍 Absen Guru</button>');
    document.getElementById('dashHeroActions').innerHTML = actBtns.join('');

    var [rS, rG, rAS7, rAG7] = await Promise.all([
      sb.from('siswa').select('*', { count: 'exact', head: true }),
      sb.from('guru').select('*', { count: 'exact', head: true }),
      sb.from('absensi_siswa').select('tanggal, waktu_masuk, status, siswa(nama, kelas)').gte('tanggal', start7).lte('tanggal', today),
      sb.from('absensi_guru').select('tanggal, waktu_masuk, waktu_pulang, status, guru(nama, jabatan)').gte('tanggal', start7).lte('tanggal', today)
    ]);

    var totalSiswa = rS.count || 0;
    var totalGuru = rG.count || 0;
    var absS7 = rAS7.data || [];
    var absG7 = rAG7.data || [];

    var todayS = absS7.filter(function (x) { return x.tanggal === today; });
    var todayG = absG7.filter(function (x) { return x.tanggal === today; });

    var hadirSiswa = todayS.filter(function (x) { return x.status === 'Hadir' || x.status === 'Terlambat'; }).length;
    var telatSiswa = todayS.filter(function (x) { return x.status === 'Terlambat'; }).length;
    var hadirGuru = todayG.filter(function (x) { return x.status === 'Hadir' || x.status === 'Terlambat' || x.status === 'Dinas Luar'; }).length;
    var telatGuru = todayG.filter(function (x) { return x.status === 'Terlambat'; }).length;

    var pctSiswa = totalSiswa > 0 ? Math.round((hadirSiswa / totalSiswa) * 100) : 0;
    var pctGuru = totalGuru > 0 ? Math.round((hadirGuru / totalGuru) * 100) : 0;
    var totalTelat = telatSiswa + telatGuru;
    var belumSiswa = Math.max(0, totalSiswa - hadirSiswa);
    var pctBelum = totalSiswa > 0 ? Math.round((belumSiswa / totalSiswa) * 100) : 0;
    var pctTelat = (hadirSiswa + hadirGuru) > 0 ? Math.min(100, Math.round((totalTelat / (hadirSiswa + hadirGuru)) * 100)) : 0;

    document.getElementById('statTotalSiswa').textContent = totalSiswa;
    document.getElementById('statHadirSiswa').textContent = hadirSiswa;
    document.getElementById('barPctSiswa').style.width = pctSiswa + '%';
    document.getElementById('txtPctSiswa').textContent = pctSiswa + '%';

    document.getElementById('statTotalGuru').textContent = totalGuru;
    document.getElementById('statHadirGuru').textContent = hadirGuru;
    document.getElementById('barPctGuru').style.width = pctGuru + '%';
    document.getElementById('txtPctGuru').textContent = pctGuru + '%';

    document.getElementById('statTerlambat').textContent = totalTelat;
    document.getElementById('statTelatSiswa').textContent = telatSiswa;
    document.getElementById('statTelatGuru').textContent = telatGuru;
    document.getElementById('barPctTelat').style.width = pctTelat + '%';

    document.getElementById('statBelumSiswa').textContent = belumSiswa;
    document.getElementById('barPctBelum').style.width = pctBelum + '%';
    document.getElementById('txtPctBelum').textContent = pctBelum + '%';

    // 7-day bar chart
    var days = [];
    var maxVal = 1;
    for (var i = -6; i <= 0; i++) {
      var dIso = todayISO(i);
      var sC = absS7.filter(function (x) { return x.tanggal === dIso && (x.status === 'Hadir' || x.status === 'Terlambat'); }).length;
      var gC = absG7.filter(function (x) { return x.tanggal === dIso && (x.status === 'Hadir' || x.status === 'Terlambat' || x.status === 'Dinas Luar'); }).length;
      if (sC > maxVal) maxVal = sC;
      if (gC > maxVal) maxVal = gC;
      days.push({ iso: dIso, lbl: formatShortDate(dIso), s: sC, g: gC });
    }
    document.getElementById('dashBarChart').innerHTML = days.map(function (d) {
      var hS = Math.max(4, Math.round((d.s / maxVal) * 130));
      var hG = Math.max(4, Math.round((d.g / maxVal) * 130));
      return '<div class="bar-col" title="' + d.iso + ': Siswa ' + d.s + ', Guru ' + d.g + '">' +
        '<div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">' + d.s + '/' + d.g + '</div>' +
        '<div class="bar-pair"><div class="bar-stick siswa" style="height:' + hS + 'px;"></div><div class="bar-stick guru" style="height:' + hG + 'px;"></div></div>' +
        '<div class="bar-label">' + d.lbl + '</div></div>';
    }).join('');

    // Live activity feed today
    var feed = [];
    todayG.forEach(function (g) {
      var obj = g.guru || {};
      feed.push({ nama: obj.nama || 'Guru', sub: obj.jabatan || '', jam: g.waktu_masuk || g.waktu_pulang || '', status: g.status, tipe: 'Guru' });
    });
    todayS.forEach(function (s) {
      var obj = s.siswa || {};
      feed.push({ nama: obj.nama || 'Siswa', sub: obj.kelas || '', jam: s.waktu_masuk || '', status: s.status, tipe: 'Siswa' });
    });
    feed.sort(function (a, b) { return String(b.jam).localeCompare(String(a.jam)); });
    feed = feed.slice(0, 7);

    var feedEl = document.getElementById('dashFeedList');
    if (!feed.length) {
      feedEl.innerHTML = '<div style="text-align:center;padding:30px 12px;color:var(--text-muted);font-size:13.5px;">Belum ada aktivitas absensi hari ini.</div>';
    } else {
      feedEl.innerHTML = feed.map(function (f) {
        var bCls = f.status === 'Terlambat' ? 'badge-warning' : (f.status === 'Dinas Luar' ? 'badge-info' : 'badge-success');
        var grad = f.tipe === 'Guru' ? 'linear-gradient(135deg,#10b981,#0ea5e9)' : 'linear-gradient(135deg,#6366f1,#3b82f6)';
        return '<div class="feed-item">' +
          '<div class="avatar avatar-sm" style="background:' + grad + ';">' + esc(getInitials(f.nama)) + '</div>' +
          '<div class="feed-body"><div class="feed-name">' + esc(f.nama) + '</div><div class="feed-meta">' + esc(f.tipe) + ' &bull; ' + esc(f.sub) + ' &bull; ' + esc(f.jam) + '</div></div>' +
          '<span class="badge ' + bCls + '">' + esc(f.status) + '</span></div>';
      }).join('');
    }

    // Donut summary
    var totalAll = totalSiswa + totalGuru;
    var hadirAll = hadirSiswa + hadirGuru;
    var pctAll = totalAll > 0 ? Math.round((hadirAll / totalAll) * 100) : 0;
    var circ = 2 * Math.PI * 56;
    document.getElementById('donutArc').setAttribute('stroke-dashoffset', (circ * (1 - pctAll / 100)).toFixed(2));
    document.getElementById('donutPctText').textContent = pctAll + '%';
    document.getElementById('donutTepat').textContent = Math.max(0, hadirAll - totalTelat);
    document.getElementById('donutTelat').textContent = totalTelat;
    document.getElementById('donutBelum').textContent = Math.max(0, totalAll - hadirAll);

    // Quick Link & QR
    var appUrl = window.location.href.split('#')[0].split('?')[0];
    document.getElementById('txtAppLink').textContent = appUrl;
    var qrBox = document.getElementById('qrAppLinkBox');
    if (window.OfflineCodes && appUrl.length <= 42) {
      OfflineCodes.renderQR(qrBox, appUrl, 114);
    } else {
      qrBox.innerHTML = '<div style="width:114px;height:114px;display:flex;align-items:center;justify-content:center;font-size:11px;color:#64748b;text-align:center;padding:8px;">Salin URL di samping</div>';
    }
  }

  // ==================== SCANNER SISWA ====================
  window.setModeSiswa = function (m) {
    modeSiswa = m;
    document.getElementById('btnSiswaMasuk').className = 'mode-btn' + (m === 'masuk' ? ' active-masuk' : '');
    document.getElementById('btnSiswaPulang').className = 'mode-btn' + (m === 'pulang' ? ' active-pulang' : '');
    document.getElementById('inputBarcodeSiswa').focus();
  };

  async function loadRiwayatScanHariIni() {
    var today = todayISO();
    var res = await sb
      .from('absensi_siswa')
      .select('waktu_masuk, waktu_pulang, status, siswa(nama, kelas)')
      .eq('tanggal', today)
      .order('id', { ascending: false })
      .limit(25);

    var rows = res.data || [];
    var cM = 0, cT = 0, cP = 0;
    rows.forEach(function (r) {
      if (r.waktu_masuk) cM++;
      if (r.status === 'Terlambat') cT++;
      if (r.waktu_pulang) cP++;
    });
    document.getElementById('pillSiswaMasuk').textContent = cM;
    document.getElementById('pillSiswaTelat').textContent = cT;
    document.getElementById('pillSiswaPulang').textContent = cP;

    var tbody = document.getElementById('tbodyScanHariIni');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:26px;">Belum ada scan hari ini.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var s = r.siswa || {};
      var bCls = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';
      return '<tr><td><strong>' + esc(s.nama) + '</strong><br><small style="color:var(--text-muted);">' + esc(s.kelas) + '</small></td><td>' + esc(r.waktu_masuk || '-') + '</td><td>' + esc(r.waktu_pulang || '-') + '</td><td><span class="badge ' + bCls + '">' + esc(r.status) + '</span></td></tr>';
    }).join('');
  }

  async function kirimTokenSiswa(token) {
    try {
      var res = await sb.rpc('rpc_absen_siswa', { p_token: token, p_mode: modeSiswa });
      if (res.error) throw res.error;
      var data = res.data;
      showNotif('notifSiswa', data.status, data.message);
      playBeep(data.status === 'success');
      if (data.status === 'success' && data.siswa) {
        ucapkan(data.siswa.nama + ', ' + data.ket_status);
        loadRiwayatScanHariIni();
      }
    } catch (err) {
      showNotif('notifSiswa', 'error', 'Gagal memproses: ' + (err.message || err));
      playBeep(false);
    }
  }

  async function initViewSiswa() {
    document.getElementById('notifSiswa').classList.add('hidden');
    await loadRiwayatScanHariIni();
    document.getElementById('inputBarcodeSiswa').focus();

    if (typeof Html5QrcodeScanner !== 'undefined' && !html5Scanner) {
      html5Scanner = new Html5QrcodeScanner('reader', { fps: 10, qrbox: { width: 240, height: 180 } }, false);
      html5Scanner.render(function (decodedText) {
        if (jedaScan) return;
        jedaScan = true;
        kirimTokenSiswa(decodedText);
        setTimeout(function () { jedaScan = false; }, 2200);
      });
    }
  }

  // ==================== ABSEN GURU (GPS + SELFIE + STORAGE) ====================
  window.setModeGuru = function (m) {
    modeGuru = m;
    document.getElementById('btnGuruMasuk').className = 'mode-btn' + (m === 'masuk' ? ' active-masuk' : '');
    document.getElementById('btnGuruPulang').className = 'mode-btn' + (m === 'pulang' ? ' active-pulang' : '');
  };

  function updateGuruBtnState() {
    var btn = document.getElementById('btnKirimAbsenGuru');
    var dinas = document.getElementById('chkDinasLuar').checked;
    var maxRad = (APP_SETTING && APP_SETTING.radius_meter) || 100;
    var fotoOk = guruKameraLiveSiap || (guruFallbackImg !== null);
    var dalamRadius = (guruJarak !== null && guruJarak <= maxRad);
    btn.disabled = !(fotoOk && guruLat !== null && (dalamRadius || dinas));
  }

  function aktifkanFallbackCamGuru() {
    document.getElementById('wrapLiveCamGuru').classList.add('hidden');
    document.getElementById('wrapFallbackCamGuru').classList.remove('hidden');
    document.getElementById('btnKirimAbsenGuru').textContent = '📤 Kirim Foto Selfie & Absen';
  }

  async function loadFeedGuruHariIni() {
    var today = todayISO();
    var res = await sb.from('absensi_guru')
      .select('waktu_masuk, waktu_pulang, jarak_masuk, status, foto_masuk, guru(nama)')
      .eq('tanggal', today)
      .order('id', { ascending: false })
      .limit(8);
    var list = res.data || [];
    document.getElementById('countFeedGuru').textContent = list.length;
    var container = document.getElementById('feedGuruHariIni');
    if (!list.length) {
      container.innerHTML = '<div style="text-align:center;padding:22px;color:var(--text-muted);font-size:13px;">Belum ada guru yang absen hari ini.</div>';
      return;
    }
    container.innerHTML = list.map(function (lg) {
      var gNama = (lg.guru && lg.guru.nama) || 'Guru';
      var avatarHtml = lg.foto_masuk
        ? '<img class="thumb" style="width:38px;height:38px;" src="' + esc(lg.foto_masuk) + '" alt="Selfie" onclick="openFotoModal(this.src, \'' + esc(gNama) + '\')">'
        : '<div class="avatar avatar-sm">' + esc(getInitials(gNama)) + '</div>';
      var bCls = lg.status === 'Terlambat' ? 'badge-warning' : 'badge-success';
      return '<div class="feed-item">' + avatarHtml +
        '<div class="feed-body"><div class="feed-name">' + esc(gNama) + '</div><div class="feed-meta">Masuk: ' + esc(lg.waktu_masuk || '-') + ' &bull; ' + (lg.jarak_masuk != null ? lg.jarak_masuk + 'm' : '-') + '</div></div>' +
        '<span class="badge ' + bCls + '">' + esc(lg.status) + '</span></div>';
    }).join('');
  }

  async function initViewGuru() {
    await loadSetting();
    document.getElementById('notifGuru').classList.add('hidden');
    guruFallbackImg = null;
    document.getElementById('wrapLiveCamGuru').classList.remove('hidden');
    document.getElementById('wrapFallbackCamGuru').classList.add('hidden');
    document.getElementById('btnKirimAbsenGuru').textContent = '📸 Ambil Selfie & Kirim Absen';

    if (APP_SETTING) {
      document.getElementById('badgeGuruRadius').textContent = APP_SETTING.radius_meter;
      document.getElementById('infoAturanGuru').innerHTML =
        '<div>• Batas jam masuk: <strong style="color:var(--text-main);">' + String(APP_SETTING.jam_masuk).slice(0, 5) + '</strong> (lewat dari ini tercatat <em>Terlambat</em>).</div>' +
        '<div>• Jam pulang sekolah: <strong style="color:var(--text-main);">' + String(APP_SETTING.jam_pulang).slice(0, 5) + '</strong>.</div>' +
        '<div>• Radius geofencing: <strong style="color:var(--text-main);">' + APP_SETTING.radius_meter + ' meter</strong> (divalidasi di server PostgreSQL).</div>' +
        '<div>• Centang <strong>Dinas Luar</strong> bila sedang bertugas di luar sekolah.</div>';
    }

    var sel = document.getElementById('selectGuruAbsen');
    var q = sb.from('guru').select('id, nip, nama, jabatan').order('nama', { ascending: true });
    if (CURRENT_USER.role === 'guru' && CURRENT_USER.guru_id) q = q.eq('id', CURRENT_USER.guru_id);
    var res = await q;
    var list = res.data || [];
    sel.innerHTML = (list.length > 1 ? '<option value="">-- Pilih Nama Guru --</option>' : '') +
      list.map(function (g) {
        return '<option value="' + g.id + '" data-nama="' + esc(g.nama) + '">' + esc(g.nama) + ' — ' + esc(g.jabatan) + '</option>';
      }).join('');

    loadFeedGuruHariIni();

    var video = document.getElementById('videoGuru');
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        guruStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
        video.srcObject = guruStream;
        guruKameraLiveSiap = true;
        updateGuruBtnState();
      } catch (e) {
        aktifkanFallbackCamGuru();
      }
    } else {
      aktifkanFallbackCamGuru();
    }

    var boxGps = document.getElementById('boxGpsGuru');
    if ('geolocation' in navigator) {
      gpsWatchId = navigator.geolocation.watchPosition(
        function (pos) {
          guruLat = pos.coords.latitude;
          guruLng = pos.coords.longitude;
          var acc = Math.round(pos.coords.accuracy);
          var maxRad = (APP_SETTING && APP_SETTING.radius_meter) || 100;
          guruJarak = hitungJarakJS(APP_SETTING.latitude, APP_SETTING.longitude, guruLat, guruLng);

          if (guruJarak <= maxRad) {
            boxGps.className = 'alert alert-success';
            boxGps.innerHTML = '<div><strong>GPS Valid:</strong> Dalam radius sekolah (' + guruJarak + ' m / batas ' + maxRad + ' m, akurasi ±' + acc + 'm).</div>';
          } else {
            boxGps.className = 'alert alert-warning';
            boxGps.innerHTML = '<div><strong>Di Luar Radius:</strong> Jarak Anda ' + guruJarak + ' m dari sekolah (batas ' + maxRad + ' m, akurasi ±' + acc + 'm).</div>';
          }
          updateGuruBtnState();
        },
        function () {
          boxGps.className = 'alert alert-error';
          boxGps.textContent = 'Gagal membaca GPS. Aktifkan lokasi perangkat lalu muat ulang.';
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      );
    }
  }

  async function uploadSelfieToStorage(blob, guruId, mode, fallbackBase64) {
    try {
      var fileName = todayISO() + '/guru_' + guruId + '_' + mode + '_' + Date.now() + '.jpg';
      var up = await sb.storage.from(STORAGE_BUCKET).upload(fileName, blob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) throw up.error;
      return sb.storage.from(STORAGE_BUCKET).getPublicUrl(fileName).data.publicUrl;
    } catch (e) {
      return fallbackBase64;
    }
  }

  // ==================== REKAP & EKSPOR ====================
  async function initViewRekap() {
    var today = todayISO();
    if (!document.getElementById('rekapDari').value) document.getElementById('rekapDari').value = today;
    if (!document.getElementById('rekapSampai').value) document.getElementById('rekapSampai').value = today;

    var resK = await sb.from('siswa').select('kelas').order('kelas', { ascending: true });
    var kelasUnik = [];
    (resK.data || []).forEach(function (r) {
      if (r.kelas && kelasUnik.indexOf(r.kelas) === -1) kelasUnik.push(r.kelas);
    });
    var selK = document.getElementById('rekapKelas');
    var prev = selK.value;
    selK.innerHTML = '<option value="">Semua Kelas</option>' + kelasUnik.map(function (k) {
      return '<option value="' + esc(k) + '"' + (prev === k ? ' selected' : '') + '>' + esc(k) + '</option>';
    }).join('');

    document.getElementById('cardRekapSiswa').classList.toggle('hidden', CURRENT_USER.role === 'guru');
    await window.loadRekap();
  }

  window.loadRekap = async function () {
    var dari = document.getElementById('rekapDari').value || todayISO();
    var sampai = document.getElementById('rekapSampai').value || todayISO();
    var kelas = document.getElementById('rekapKelas').value;

    var qG = sb.from('absensi_guru')
      .select('*, guru(nip, nama, jabatan)')
      .gte('tanggal', dari).lte('tanggal', sampai)
      .order('tanggal', { ascending: false }).order('id', { ascending: false });
    if (CURRENT_USER.role === 'guru' && CURRENT_USER.guru_id) qG = qG.eq('guru_id', CURRENT_USER.guru_id);

    var resG = await qG;
    cacheRekapGuru = resG.data || [];
    document.getElementById('countRekapGuru').textContent = cacheRekapGuru.length;

    var tbG = document.getElementById('tbodyRekapGuru');
    if (!cacheRekapGuru.length) {
      tbG.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:26px;">Tidak ada data kehadiran guru pada periode ini.</td></tr>';
    } else {
      tbG.innerHTML = cacheRekapGuru.map(function (r) {
        var g = r.guru || {};
        var bCls = r.status === 'Terlambat' ? 'badge-warning' : (r.status === 'Dinas Luar' ? 'badge-info' : 'badge-success');
        var peta = (r.lat_masuk && r.lng_masuk)
          ? ('<strong>' + r.jarak_masuk + ' m</strong><br><a href="https://maps.google.com/?q=' + encodeURIComponent(r.lat_masuk + ',' + r.lng_masuk) + '" target="_blank" style="font-size:12px;font-weight:600;">📍 Buka Peta</a>')
          : '-';
        var fotos = '<div style="display:flex;gap:6px;">';
        if (r.foto_masuk) fotos += '<img class="thumb" src="' + esc(r.foto_masuk) + '" alt="Masuk" onclick="openFotoModal(this.src, \'Selfie Masuk — ' + esc(g.nama) + '\')">';
        if (r.foto_pulang) fotos += '<img class="thumb" src="' + esc(r.foto_pulang) + '" alt="Pulang" onclick="openFotoModal(this.src, \'Selfie Pulang — ' + esc(g.nama) + '\')">';
        fotos += '</div>';

        return '<tr>' +
          '<td>' + esc(r.tanggal) + '</td>' +
          '<td><div style="display:flex;align-items:center;gap:10px;"><div class="avatar avatar-sm">' + esc(getInitials(g.nama)) + '</div><div><strong>' + esc(g.nama) + '</strong><br><small style="color:var(--text-muted);">' + esc(g.nip) + '</small></div></div></td>' +
          '<td>' + esc(r.waktu_masuk || '-') + '</td>' +
          '<td>' + esc(r.waktu_pulang || '-') + '</td>' +
          '<td>' + peta + '</td>' +
          '<td><span class="badge ' + bCls + '">' + esc(r.status) + '</span>' + (r.keterangan ? '<div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">' + esc(r.keterangan) + '</div>' : '') + '</td>' +
          '<td>' + fotos + '</td></tr>';
      }).join('');
    }

    if (CURRENT_USER.role !== 'guru') {
      var resS = await sb.from('absensi_siswa')
        .select('*, siswa(nisn, nama, kelas)')
        .gte('tanggal', dari).lte('tanggal', sampai)
        .order('tanggal', { ascending: false }).order('id', { ascending: false });

      var rowsS = (resS.data || []).filter(function (r) { return !kelas || (r.siswa && r.siswa.kelas === kelas); });
      cacheRekapSiswa = rowsS;
      document.getElementById('countRekapSiswa').textContent = rowsS.length;

      var tbS = document.getElementById('tbodyRekapSiswa');
      if (!rowsS.length) {
        tbS.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:26px;">Tidak ada data kehadiran siswa pada periode ini.</td></tr>';
      } else {
        tbS.innerHTML = rowsS.map(function (r) {
          var s = r.siswa || {};
          var bCls = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';
          return '<tr><td>' + esc(r.tanggal) + '</td><td><code>' + esc(s.nisn) + '</code></td><td><strong>' + esc(s.nama) + '</strong></td><td><span class="badge badge-info">' + esc(s.kelas) + '</span></td><td>' + esc(r.waktu_masuk || '-') + '</td><td>' + esc(r.waktu_pulang || '-') + '</td><td><span class="badge ' + bCls + '">' + esc(r.status) + '</span></td></tr>';
        }).join('');
      }
    }
  };

  window.exportRekapCSV = function (tipe) {
    var dari = document.getElementById('rekapDari').value || todayISO();
    var sampai = document.getElementById('rekapSampai').value || todayISO();
    var lines = [];
    function csvRow(arr) {
      return arr.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }

    if (tipe === 'guru') {
      lines.push(csvRow(['Tanggal', 'NIP', 'Nama Guru', 'Jabatan', 'Masuk', 'Pulang', 'Jarak Masuk (m)', 'Status', 'Keterangan']));
      cacheRekapGuru.forEach(function (r) {
        var g = r.guru || {};
        lines.push(csvRow([r.tanggal, g.nip, g.nama, g.jabatan, r.waktu_masuk || '', r.waktu_pulang || '', r.jarak_masuk || '', r.status, r.keterangan || '']));
      });
    } else {
      lines.push(csvRow(['Tanggal', 'NISN', 'Nama Siswa', 'Kelas', 'Masuk', 'Pulang', 'Status', 'Keterangan']));
      cacheRekapSiswa.forEach(function (r) {
        var s = r.siswa || {};
        lines.push(csvRow([r.tanggal, s.nisn, s.nama, s.kelas, r.waktu_masuk || '', r.waktu_pulang || '', r.status, r.keterangan || '']));
      });
    }

    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'rekap_supabase_' + tipe + '_' + dari + '_sd_' + sampai + '.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  // ==================== PANEL ADMIN ====================
  window.bukaAdminTab = function (nama, btn) {
    document.querySelectorAll('.admin-pane').forEach(function (p) { p.classList.add('hidden'); });
    document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
    document.getElementById('admin-tab-' + nama).classList.remove('hidden');
    btn.classList.add('active');
  };

  async function initViewAdmin() {
    document.getElementById('adminAlert').classList.add('hidden');
    await loadSetting();
    if (APP_SETTING) {
      document.getElementById('setNama').value = APP_SETTING.nama_sekolah || '';
      document.getElementById('setAlamat').value = APP_SETTING.alamat || '';
      document.getElementById('setLat').value = APP_SETTING.latitude || '';
      document.getElementById('setLng').value = APP_SETTING.longitude || '';
      document.getElementById('setRadius').value = APP_SETTING.radius_meter || 100;
      document.getElementById('setZona').value = APP_SETTING.zona_waktu || 'Asia/Jakarta';
      document.getElementById('setJamMasuk').value = String(APP_SETTING.jam_masuk || '07:30').slice(0, 5);
      document.getElementById('setJamPulang').value = String(APP_SETTING.jam_pulang || '14:00').slice(0, 5);
    }
    await Promise.all([loadAdminSiswa(), loadAdminGuru()]);
  }

  async function loadAdminSiswa() {
    var res = await sb.from('siswa').select('*').order('kelas', { ascending: true }).order('nama', { ascending: true });
    var rows = res.data || [];
    cacheAllSiswa = rows;
    document.getElementById('countAdminSiswa').textContent = rows.length;
    document.getElementById('tabCountSiswa').textContent = rows.length;
    document.getElementById('tbodyAdminSiswa').innerHTML = rows.map(function (s) {
      return '<tr><td><code>' + esc(s.nisn) + '</code></td><td><strong>' + esc(s.nama) + '</strong></td><td><span class="badge badge-info">' + esc(s.kelas) + '</span></td><td><code>' + esc(s.barcode_token) + '</code></td><td><button class="btn btn-danger btn-sm" onclick="hapusSiswa(' + s.id + ')">Hapus</button></td></tr>';
    }).join('');
  }

  async function loadAdminGuru() {
    var res = await sb.from('guru').select('*').order('nama', { ascending: true });
    var rows = res.data || [];
    document.getElementById('countAdminGuru').textContent = rows.length;
    document.getElementById('tabCountGuru').textContent = rows.length;
    document.getElementById('tbodyAdminGuru').innerHTML = rows.map(function (g) {
      return '<tr><td><code>' + esc(g.nip) + '</code></td><td><strong>' + esc(g.nama) + '</strong></td><td>' + esc(g.jabatan) + '</td><td><button class="btn btn-danger btn-sm" onclick="hapusGuru(' + g.id + ')">Hapus</button></td></tr>';
    }).join('');
  }

  window.ambilGpsSekolah = function () {
    if (!navigator.geolocation) return alert('Browser tidak mendukung GPS.');
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        document.getElementById('setLat').value = pos.coords.latitude.toFixed(8);
        document.getElementById('setLng').value = pos.coords.longitude.toFixed(8);
        alert('Koordinat berhasil diambil! Klik Simpan Pengaturan.');
      },
      function () { alert('Gagal mengambil GPS. Pastikan izin lokasi aktif.'); },
      { enableHighAccuracy: true }
    );
  };

  window.hapusSiswa = async function (id) {
    if (!confirm('Hapus data siswa ini?')) return;
    var res = await sb.from('siswa').delete().eq('id', id);
    if (res.error) showNotif('adminAlert', 'error', res.error.message);
    else { showNotif('adminAlert', 'success', 'Siswa berhasil dihapus.'); loadAdminSiswa(); }
  };

  window.hapusGuru = async function (id) {
    if (!confirm('Hapus data guru beserta akun loginnya?')) return;
    var res = await sb.from('guru').delete().eq('id', id);
    if (res.error) showNotif('adminAlert', 'error', res.error.message);
    else { showNotif('adminAlert', 'success', 'Guru berhasil dihapus.'); loadAdminGuru(); }
  };

  window.importCsvSiswa = async function () {
    var input = document.getElementById('fileCsvSiswa');
    if (!input.files || !input.files[0]) return alert('Pilih file CSV terlebih dahulu.');
    var text = await input.files[0].text();
    var lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    var records = [];

    lines.forEach(function (line, idx) {
      var cols = line.split(',').map(function (c) { return c.replace(/^"|"$/g, '').trim(); });
      if (idx === 0 && cols[0].toLowerCase().indexOf('nisn') !== -1) return;
      if (cols.length >= 3 && cols[0] && cols[1]) {
        records.push({
          nisn: cols[0], nama: cols[1], kelas: cols[2],
          barcode_token: randomToken('SISWA'), no_hp_ortu: cols[3] || ''
        });
      }
    });

    if (!records.length) return showNotif('adminAlert', 'warning', 'Tidak ada baris valid pada file CSV.');
    var res = await sb.from('siswa').upsert(records, { onConflict: 'nisn', ignoreDuplicates: true });
    if (res.error) showNotif('adminAlert', 'error', 'Gagal impor CSV: ' + res.error.message);
    else {
      showNotif('adminAlert', 'success', 'Impor CSV selesai (' + records.length + ' baris diproses).');
      input.value = '';
      loadAdminSiswa();
    }
  };

  // ==================== CETAK KARTU SISWA ====================
  async function initViewKartu() {
    var res = await sb.from('siswa').select('*').order('kelas', { ascending: true }).order('nama', { ascending: true });
    cacheAllSiswa = res.data || [];

    var kelasUnik = [];
    cacheAllSiswa.forEach(function (s) {
      if (s.kelas && kelasUnik.indexOf(s.kelas) === -1) kelasUnik.push(s.kelas);
    });
    document.getElementById('kartuFilterKelas').innerHTML = '<option value="">Semua Kelas</option>' + kelasUnik.map(function (k) {
      return '<option value="' + esc(k) + '">' + esc(k) + '</option>';
    }).join('');
    window.renderKartuSiswa();
  }

  window.renderKartuSiswa = function () {
    var kelas = document.getElementById('kartuFilterKelas').value;
    var fmt = document.getElementById('kartuFormat').value;
    var schoolName = (APP_SETTING && APP_SETTING.nama_sekolah) || 'Sekolah';

    var list = cacheAllSiswa.filter(function (s) { return !kelas || s.kelas === kelas; });
    var grid = document.getElementById('gridKartuSiswa');
    grid.innerHTML = list.map(function (s) {
      return '<div class="kartu">' +
        '<div class="kartu-header">KARTU ABSENSI SISWA<br><span style="font-weight:400;font-size:11px;opacity:0.88;">' + esc(schoolName) + '</span></div>' +
        '<div class="kartu-body">' +
        '<div class="kartu-nama">' + esc(s.nama) + '</div>' +
        '<div class="kartu-meta">NISN: ' + esc(s.nisn) + ' &bull; Kelas: ' + esc(s.kelas) + '</div>' +
        ((fmt === 'qr' || fmt === 'keduanya') ? '<div class="qr-box" data-token="' + esc(s.barcode_token) + '"></div>' : '') +
        ((fmt === 'barcode' || fmt === 'keduanya') ? '<div class="bc-box" data-token="' + esc(s.barcode_token) + '"></div>' : '') +
        '<div class="kartu-token">' + esc(s.barcode_token) + '</div>' +
        '</div></div>';
    }).join('');

    grid.querySelectorAll('.qr-box').forEach(function (el) { OfflineCodes.renderQR(el, el.getAttribute('data-token'), 118); });
    grid.querySelectorAll('.bc-box').forEach(function (el) { OfflineCodes.renderBarcode128(el, el.getAttribute('data-token'), 44); });
  };

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    document.getElementById('btnTogglePass').addEventListener('click', function () {
      var inp = document.getElementById('loginPassword');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('formSetupSupa').addEventListener('submit', async function (e) {
      e.preventDefault();
      localStorage.setItem('absensi_supa_url', document.getElementById('setupUrl').value.trim());
      localStorage.setItem('absensi_supa_key', document.getElementById('setupKey').value.trim());
      if (initSupabaseClient()) {
        await loadSetting();
        navigate('login');
      }
    });

    document.getElementById('formLogin').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = document.getElementById('btnLoginSubmit');
      var alertEl = document.getElementById('loginAlert');
      alertEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';

      try {
        var res = await sb.rpc('rpc_login', {
          p_username: document.getElementById('loginUsername').value.trim(),
          p_password: document.getElementById('loginPassword').value
        });
        if (res.error) throw res.error;
        if (res.data.status !== 'success') {
          alertEl.textContent = res.data.message || 'Login gagal.';
          alertEl.classList.remove('hidden');
        } else {
          CURRENT_USER = res.data.user;
          localStorage.setItem('absensi_supa_user', JSON.stringify(CURRENT_USER));
          document.getElementById('loginPassword').value = '';
          if (CURRENT_USER.role === 'guru') navigate('guru');
          else if (CURRENT_USER.role === 'piket') navigate('siswa');
          else navigate('dashboard');
        }
      } catch (err) {
        alertEl.textContent = 'Koneksi Supabase gagal: ' + (err.message || err);
        alertEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Masuk ke Dashboard';
      }
    });

    document.getElementById('formScanManual').addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = document.getElementById('inputBarcodeSiswa');
      if (inp.value.trim()) {
        kirimTokenSiswa(inp.value.trim());
        inp.value = '';
        inp.focus();
      }
    });

    document.getElementById('chkDinasLuar').addEventListener('change', function () {
      document.getElementById('wrapKetDinas').classList.toggle('hidden', !this.checked);
      updateGuruBtnState();
    });

    document.getElementById('inputFotoGuruHp').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        var img = new Image();
        img.onload = function () {
          guruFallbackImg = img;
          var prev = document.getElementById('previewFallbackGuru');
          prev.src = ev.target.result;
          prev.classList.remove('hidden');
          updateGuruBtnState();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('btnKirimAbsenGuru').addEventListener('click', async function () {
      var sel = document.getElementById('selectGuruAbsen');
      var guruId = parseInt(sel.value, 10);
      if (!guruId) return alert('Pilih nama guru terlebih dahulu.');

      var dinas = document.getElementById('chkDinasLuar').checked;
      var ket = document.getElementById('inputKetDinas').value.trim();
      if (dinas && !ket) return alert('Isi keterangan tugas untuk mode Dinas Luar.');

      var btn = document.getElementById('btnKirimAbsenGuru');
      var labelAsli = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Mengunggah selfie & memvalidasi...';

      try {
        var video = document.getElementById('videoGuru');
        var kanvas = document.getElementById('kanvasGuru');
        var namaGuru = sel.options[sel.selectedIndex].getAttribute('data-nama') || '';

        var sumber = guruKameraLiveSiap ? video : guruFallbackImg;
        var srcW = guruKameraLiveSiap ? (video.videoWidth || 480) : guruFallbackImg.width;
        var srcH = guruKameraLiveSiap ? (video.videoHeight || 360) : guruFallbackImg.height;
        var lebar = 480;
        var tinggi = Math.round((srcH / (srcW || 1)) * lebar) || 360;
        kanvas.width = lebar;
        kanvas.height = tinggi;

        var ctx = kanvas.getContext('2d');
        ctx.drawImage(sumber, 0, 0, lebar, tinggi);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(0, tinggi - 46, lebar, 46);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText(namaGuru + ' (' + modeGuru.toUpperCase() + ')', 10, tinggi - 26);
        ctx.font = '12px sans-serif';
        ctx.fillText(new Date().toLocaleString('id-ID') + ' | ' + guruLat.toFixed(5) + ', ' + guruLng.toFixed(5) + ' (' + guruJarak + 'm)', 10, tinggi - 9);

        var dataUrl = kanvas.toDataURL('image/jpeg', 0.76);
        var blob = await new Promise(function (resolve) { kanvas.toBlob(resolve, 'image/jpeg', 0.76); });
        var fotoUrl = await uploadSelfieToStorage(blob, guruId, modeGuru, dataUrl);

        var res = await sb.rpc('rpc_absen_guru', {
          p_guru_id: guruId,
          p_mode: modeGuru,
          p_lat: guruLat,
          p_lng: guruLng,
          p_foto_url: fotoUrl,
          p_dinas_luar: dinas,
          p_keterangan: ket
        });
        if (res.error) throw res.error;
        showNotif('notifGuru', res.data.status, res.data.message);
        if (res.data.status === 'success') loadFeedGuruHariIni();
      } catch (err) {
        showNotif('notifGuru', 'error', 'Gagal mengirim absen: ' + (err.message || err));
      } finally {
        btn.textContent = labelAsli;
        updateGuruBtnState();
      }
    });

    document.getElementById('formSetting').addEventListener('submit', async function (e) {
      e.preventDefault();
      var payload = {
        nama_sekolah: document.getElementById('setNama').value.trim(),
        alamat: document.getElementById('setAlamat').value.trim(),
        latitude: parseFloat(document.getElementById('setLat').value),
        longitude: parseFloat(document.getElementById('setLng').value),
        radius_meter: Math.max(10, parseInt(document.getElementById('setRadius').value, 10) || 100),
        zona_waktu: document.getElementById('setZona').value,
        jam_masuk: document.getElementById('setJamMasuk').value + ':00',
        jam_pulang: document.getElementById('setJamPulang').value + ':00'
      };
      var res = await sb.from('pengaturan_sekolah').update(payload).eq('id', APP_SETTING.id);
      if (res.error) showNotif('adminAlert', 'error', res.error.message);
      else {
        await loadSetting();
        renderSidebar('admin');
        showNotif('adminAlert', 'success', 'Pengaturan sekolah & koordinat GPS berhasil disimpan.');
      }
    });

    document.getElementById('formGantiPass').addEventListener('submit', async function (e) {
      e.preventDefault();
      var pass = document.getElementById('inputPassBaru').value;
      var res = await sb.rpc('rpc_change_password', { p_user_id: CURRENT_USER.id, p_new_password: pass });
      if (res.error) showNotif('adminAlert', 'error', res.error.message);
      else {
        showNotif('adminAlert', res.data.status, res.data.message);
        document.getElementById('inputPassBaru').value = '';
      }
    });

    document.getElementById('formTambahSiswa').addEventListener('submit', async function (e) {
      e.preventDefault();
      var token = randomToken('SISWA');
      var res = await sb.from('siswa').insert({
        nisn: document.getElementById('inSiswaNisn').value.trim(),
        nama: document.getElementById('inSiswaNama').value.trim(),
        kelas: document.getElementById('inSiswaKelas').value.trim(),
        no_hp_ortu: document.getElementById('inSiswaHp').value.trim(),
        barcode_token: token
      });
      if (res.error) showNotif('adminAlert', 'error', res.error.message);
      else {
        showNotif('adminAlert', 'success', 'Siswa berhasil ditambahkan dengan token ' + token);
        e.target.reset();
        loadAdminSiswa();
      }
    });

    document.getElementById('formTambahGuru').addEventListener('submit', async function (e) {
      e.preventDefault();
      var res = await sb.rpc('rpc_add_guru', {
        p_nip: document.getElementById('inGuruNip').value.trim(),
        p_nama: document.getElementById('inGuruNama').value.trim(),
        p_jabatan: document.getElementById('inGuruJabatan').value.trim(),
        p_password: document.getElementById('inGuruPass').value.trim()
      });
      if (res.error) showNotif('adminAlert', 'error', res.error.message);
      else {
        showNotif('adminAlert', res.data.status, res.data.message);
        if (res.data.status === 'success') {
          e.target.reset();
          document.getElementById('inGuruPass').value = 'guru123';
          loadAdminGuru();
        }
      }
    });
  }

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', async function () {
    startClocks();
    bindEvents();

    if (!initSupabaseClient()) {
      navigate('setup');
      return;
    }

    try { await loadSetting(); } catch (e) {}

    var savedUser = localStorage.getItem('absensi_supa_user');
    if (savedUser) {
      try { CURRENT_USER = JSON.parse(savedUser); } catch (e) { CURRENT_USER = null; }
    }

    if (CURRENT_USER) navigate('dashboard');
    else navigate('login');
  });
})();
