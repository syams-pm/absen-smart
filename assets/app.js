(function () {
  'use strict';

  var sb = null;
  var APP_SETTING = null;
  var CURRENT_USER = null;
  var STORAGE_BUCKET = (window.APP_CONFIG && window.APP_CONFIG.STORAGE_BUCKET) || 'selfie-absensi';

  // State scanner & kamera
  var modeSiswa = 'masuk';
  var modeGuru = 'masuk';
  var html5Scanner = null;
  var jedaScan = false;
  var guruStream = null;
  var gpsWatchId = null;
  var guruLat = null;
  var guruLng = null;
  var guruJarak = null;
  var guruKameraSiap = false;

  // Cache data untuk ekspor & cetak kartu
  var cacheRekapGuru = [];
  var cacheRekapSiswa = [];
  var cacheAllSiswa = [];

  // ==================== HELPER ====================
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayISO() {
    var d = new Date();
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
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

  // ==================== INISIALISASI & NAVIGASI ====================
  function startClocks() {
    function tick() {
      var str = new Date().toLocaleTimeString('id-ID', { hour12: false });
      document.querySelectorAll('.live-clock').forEach(function (el) { el.textContent = str; });
    }
    tick();
    setInterval(tick, 1000);
  }

  function hideAllViews() {
    stopScannerSiswa();
    stopGuruSensors();
    ['setup', 'login', 'dashboard', 'siswa', 'guru', 'rekap', 'admin', 'kartu'].forEach(function (v) {
      var sec = document.getElementById('view-' + v);
      if (sec) sec.classList.add('hidden');
    });
  }

  function renderNavbar(activeView) {
    var nav = document.getElementById('mainNav');
    var links = document.getElementById('navLinks');
    if (!CURRENT_USER) {
      nav.classList.add('hidden');
      return;
    }
    nav.classList.remove('hidden');
    document.getElementById('navSchoolName').textContent = (APP_SETTING && APP_SETTING.nama_sekolah) || 'Absensi Sekolah';

    var role = CURRENT_USER.role;
    var items = [{ id: 'dashboard', label: 'Beranda' }];
    if (role === 'admin' || role === 'piket') items.push({ id: 'siswa', label: 'Scan Siswa' });
    if (role === 'admin' || role === 'guru') items.push({ id: 'guru', label: 'Absen Guru' });
    items.push({ id: 'rekap', label: 'Rekap' });
    if (role === 'admin') {
      items.push({ id: 'admin', label: 'Admin' });
      items.push({ id: 'kartu', label: 'Kartu Siswa' });
    }

    links.innerHTML = items.map(function (it) {
      return '<button type="button" class="' + (activeView === it.id ? 'active' : '') + '" onclick="navigate(\'' + it.id + '\')">' + it.label + '</button>';
    }).join('') + '<button type="button" class="btn-logout" onclick="logoutApp()">Keluar (' + esc(CURRENT_USER.username) + ')</button>';
  }

  async function loadSetting() {
    var res = await sb.from('pengaturan_sekolah').select('*').limit(1).maybeSingle();
    if (res.data) {
      APP_SETTING = res.data;
      document.title = APP_SETTING.nama_sekolah + ' — Absensi Supabase';
      var lsn = document.getElementById('loginSchoolName');
      if (lsn) lsn.textContent = APP_SETTING.nama_sekolah;
    }
  }

  window.navigate = async function (viewName) {
    hideAllViews();
    if (!sb) {
      document.getElementById('view-setup').classList.remove('hidden');
      return;
    }
    if (!CURRENT_USER && viewName !== 'login' && viewName !== 'setup') {
      viewName = 'login';
    }

    renderNavbar(viewName);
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
    hideAllViews();
    document.getElementById('mainNav').classList.add('hidden');
    document.getElementById('view-setup').classList.remove('hidden');
  };

  window.logoutApp = function () {
    localStorage.removeItem('absensi_supa_user');
    CURRENT_USER = null;
    navigate('login');
  };

  // ==================== DASHBOARD ====================
  async function loadDashboard() {
    await loadSetting();
    var today = todayISO();
    document.getElementById('dashWelcome').textContent = 'Selamat Datang, ' + CURRENT_USER.nama_lengkap;
    document.getElementById('dashRoleBadge').textContent = CURRENT_USER.role.toUpperCase();

    if (APP_SETTING) {
      document.getElementById('dashInfoBar').innerHTML =
        'Tanggal: <strong>' + today + '</strong> &bull; ' +
        'Jam Masuk: <strong>' + String(APP_SETTING.jam_masuk).slice(0, 5) + '</strong> &bull; ' +
        'Jam Pulang: <strong>' + String(APP_SETTING.jam_pulang).slice(0, 5) + '</strong> &bull; ' +
        'Radius GPS: <strong>' + APP_SETTING.radius_meter + ' meter</strong>';
    }

    var [rS, rG, rHS, rHG] = await Promise.all([
      sb.from('siswa').select('*', { count: 'exact', head: true }),
      sb.from('guru').select('*', { count: 'exact', head: true }),
      sb.from('absensi_siswa').select('*', { count: 'exact', head: true }).eq('tanggal', today).in('status', ['Hadir', 'Terlambat']),
      sb.from('absensi_guru').select('*', { count: 'exact', head: true }).eq('tanggal', today).in('status', ['Hadir', 'Terlambat', 'Dinas Luar'])
    ]);

    document.getElementById('statTotalSiswa').textContent = rS.count || 0;
    document.getElementById('statTotalGuru').textContent = rG.count || 0;
    document.getElementById('statHadirSiswa').textContent = rHS.count || 0;
    document.getElementById('statHadirGuru').textContent = rHG.count || 0;

    var role = CURRENT_USER.role;
    var cards = [];
    if (role === 'admin' || role === 'piket') {
      cards.push('<div class="card"><h3 style="margin-bottom:8px;">📷 Absensi Barcode Siswa</h3><p style="color:#64748b;font-size:14px;margin-bottom:14px;">Pindai QR/Barcode siswa via kamera HP atau USB Scanner secara real-time ke Supabase.</p><button class="btn btn-primary" onclick="navigate(\'siswa\')">Buka Scanner Siswa</button></div>');
    }
    if (role === 'admin' || role === 'guru') {
      cards.push('<div class="card"><h3 style="margin-bottom:8px;">📍 Absensi GPS &amp; Selfie Guru</h3><p style="color:#64748b;font-size:14px;margin-bottom:14px;">Absen masuk/pulang guru dengan validasi radius GPS di PostgreSQL &amp; arsip foto selfie cloud.</p><button class="btn btn-supa" onclick="navigate(\'guru\')">Buka Absen Guru</button></div>');
    }
    cards.push('<div class="card"><h3 style="margin-bottom:8px;">📊 Rekap &amp; Ekspor Laporan</h3><p style="color:#64748b;font-size:14px;margin-bottom:14px;">Filter rekap harian/bulanan, buka titik peta Google Maps, lihat foto selfie, dan unduh CSV/Excel.</p><button class="btn btn-outline" onclick="navigate(\'rekap\')">Lihat Rekap</button></div>');
    if (role === 'admin') {
      cards.push('<div class="card"><h3 style="margin-bottom:8px;">⚙️ Pengaturan &amp; Cetak Kartu</h3><p style="color:#64748b;font-size:14px;margin-bottom:14px;">Atur koordinat sekolah, impor CSV siswa, tambah guru, dan cetak kartu QR/Barcode A4.</p><div style="display:flex;gap:8px;flex-wrap:wrap;"><button class="btn btn-warning" onclick="navigate(\'admin\')">Panel Admin</button><button class="btn btn-outline" onclick="navigate(\'kartu\')">Cetak Kartu</button></div></div>');
    }
    document.getElementById('dashShortcuts').innerHTML = cards.join('');
  }

  // ==================== SCANNER SISWA ====================
  window.setModeSiswa = function (m) {
    modeSiswa = m;
    document.getElementById('btnSiswaMasuk').className = 'mode-btn' + (m === 'masuk' ? ' active-masuk' : '');
    document.getElementById('btnSiswaPulang').className = 'mode-btn' + (m === 'pulang' ? ' active-pulang' : '');
    document.getElementById('inputBarcodeSiswa').focus();
  };

  function stopScannerSiswa() {
    if (html5Scanner) {
      try { html5Scanner.clear(); } catch (e) {}
      html5Scanner = null;
    }
  }

  async function loadRiwayatScanHariIni() {
    var today = todayISO();
    var res = await sb
      .from('absensi_siswa')
      .select('waktu_masuk, waktu_pulang, status, siswa(nama, kelas)')
      .eq('tanggal', today)
      .order('id', { ascending: false })
      .limit(20);

    var tbody = document.getElementById('tbodyScanHariIni');
    var rows = res.data || [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;">Belum ada scan hari ini.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var s = r.siswa || {};
      var bCls = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';
      return '<tr><td>' + esc(s.nama) + '</td><td>' + esc(s.kelas) + '</td><td>' + esc(r.waktu_masuk || '-') + '</td><td>' + esc(r.waktu_pulang || '-') + '</td><td><span class="badge ' + bCls + '">' + esc(r.status) + '</span></td></tr>';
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

  function stopGuruSensors() {
    if (guruStream) {
      guruStream.getTracks().forEach(function (t) { t.stop(); });
      guruStream = null;
    }
    if (gpsWatchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
    guruKameraSiap = false;
  }

  function updateGuruBtnState() {
    var btn = document.getElementById('btnKirimAbsenGuru');
    var dinas = document.getElementById('chkDinasLuar').checked;
    var maxRad = (APP_SETTING && APP_SETTING.radius_meter) || 100;
    var dalamRadius = (guruJarak !== null && guruJarak <= maxRad);
    btn.disabled = !(guruKameraSiap && guruLat !== null && (dalamRadius || dinas));
  }

  async function initViewGuru() {
    await loadSetting();
    document.getElementById('notifGuru').classList.add('hidden');
    var sel = document.getElementById('selectGuruAbsen');

    var q = sb.from('guru').select('id, nip, nama, jabatan').order('nama', { ascending: true });
    if (CURRENT_USER.role === 'guru' && CURRENT_USER.guru_id) {
      q = q.eq('id', CURRENT_USER.guru_id);
    }
    var res = await q;
    var list = res.data || [];
    sel.innerHTML = (list.length > 1 ? '<option value="">-- Pilih Nama Guru --</option>' : '') +
      list.map(function (g) {
        return '<option value="' + g.id + '" data-nama="' + esc(g.nama) + '">' + esc(g.nama) + ' (' + esc(g.jabatan) + ')</option>';
      }).join('');

    // Kamera depan
    var video = document.getElementById('videoGuru');
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        guruStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
        video.srcObject = guruStream;
        guruKameraSiap = true;
        updateGuruBtnState();
      } catch (e) {
        showNotif('notifGuru', 'error', 'Kamera tidak dapat diakses. Izinkan kamera dan pastikan situs dibuka via HTTPS.');
      }
    }

    // GPS watch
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
            boxGps.innerHTML = '<strong>GPS Valid:</strong> Dalam radius sekolah (' + guruJarak + ' m / batas ' + maxRad + ' m, akurasi ±' + acc + 'm).';
          } else {
            boxGps.className = 'alert alert-warning';
            boxGps.innerHTML = '<strong>Di Luar Radius:</strong> Jarak Anda ' + guruJarak + ' m dari sekolah (batas ' + maxRad + ' m, akurasi ±' + acc + 'm).';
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
      var up = await sb.storage.from(STORAGE_BUCKET).upload(fileName, blob, {
        contentType: 'image/jpeg',
        upsert: false
      });
      if (up.error) throw up.error;
      var pub = sb.storage.from(STORAGE_BUCKET).getPublicUrl(fileName);
      return pub.data.publicUrl;
    } catch (e) {
      // Fallback aman ke data URL terkompresi jika Storage belum aktif
      return fallbackBase64;
    }
  }

  // ==================== REKAP & EKSPOR ====================
  async function initViewRekap() {
    var today = todayISO();
    if (!document.getElementById('rekapDari').value) document.getElementById('rekapDari').value = today;
    if (!document.getElementById('rekapSampai').value) document.getElementById('rekapSampai').value = today;

    // Isi dropdown kelas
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

    // 1. Rekap Guru
    var qG = sb.from('absensi_guru')
      .select('*, guru(nip, nama, jabatan)')
      .gte('tanggal', dari)
      .lte('tanggal', sampai)
      .order('tanggal', { ascending: false })
      .order('id', { ascending: false });
    if (CURRENT_USER.role === 'guru' && CURRENT_USER.guru_id) {
      qG = qG.eq('guru_id', CURRENT_USER.guru_id);
    }
    var resG = await qG;
    cacheRekapGuru = resG.data || [];
    document.getElementById('countRekapGuru').textContent = cacheRekapGuru.length;

    var tbG = document.getElementById('tbodyRekapGuru');
    if (!cacheRekapGuru.length) {
      tbG.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#64748b;">Tidak ada data kehadiran guru pada rentang tanggal ini.</td></tr>';
    } else {
      tbG.innerHTML = cacheRekapGuru.map(function (r) {
        var g = r.guru || {};
        var bCls = r.status === 'Terlambat' ? 'badge-warning' : (r.status === 'Dinas Luar' ? 'badge-info' : 'badge-success');
        var peta = (r.lat_masuk && r.lng_masuk)
          ? (r.jarak_masuk + ' m<br><a href="https://maps.google.com/?q=' + encodeURIComponent(r.lat_masuk + ',' + r.lng_masuk) + '" target="_blank" style="font-size:12px;">Buka Peta</a>')
          : '-';
        var fotos = '<div style="display:flex;gap:6px;">';
        if (r.foto_masuk) fotos += '<img class="thumb" src="' + esc(r.foto_masuk) + '" alt="Masuk" onclick="lihatFoto(this.src, \'Selfie Masuk - ' + esc(g.nama) + '\')">';
        if (r.foto_pulang) fotos += '<img class="thumb" src="' + esc(r.foto_pulang) + '" alt="Pulang" onclick="lihatFoto(this.src, \'Selfie Pulang - ' + esc(g.nama) + '\')">';
        fotos += '</div>';

        return '<tr>' +
          '<td>' + esc(r.tanggal) + '</td>' +
          '<td><strong>' + esc(g.nama) + '</strong><br><small style="color:#64748b;">' + esc(g.nip) + '</small></td>' +
          '<td>' + esc(r.waktu_masuk || '-') + '</td>' +
          '<td>' + esc(r.waktu_pulang || '-') + '</td>' +
          '<td>' + peta + '</td>' +
          '<td><span class="badge ' + bCls + '">' + esc(r.status) + '</span>' + (r.keterangan ? '<div style="font-size:11px;color:#64748b;margin-top:3px;">' + esc(r.keterangan) + '</div>' : '') + '</td>' +
          '<td>' + fotos + '</td>' +
          '</tr>';
      }).join('');
    }

    // 2. Rekap Siswa
    if (CURRENT_USER.role !== 'guru') {
      var resS = await sb.from('absensi_siswa')
        .select('*, siswa(nisn, nama, kelas)')
        .gte('tanggal', dari)
        .lte('tanggal', sampai)
        .order('tanggal', { ascending: false })
        .order('id', { ascending: false });

      var rowsS = (resS.data || []).filter(function (r) {
        return !kelas || (r.siswa && r.siswa.kelas === kelas);
      });
      cacheRekapSiswa = rowsS;
      document.getElementById('countRekapSiswa').textContent = rowsS.length;

      var tbS = document.getElementById('tbodyRekapSiswa');
      if (!rowsS.length) {
        tbS.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#64748b;">Tidak ada data kehadiran siswa pada rentang tanggal ini.</td></tr>';
      } else {
        tbS.innerHTML = rowsS.map(function (r) {
          var s = r.siswa || {};
          var bCls = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';
          return '<tr><td>' + esc(r.tanggal) + '</td><td>' + esc(s.nisn) + '</td><td><strong>' + esc(s.nama) + '</strong></td><td>' + esc(s.kelas) + '</td><td>' + esc(r.waktu_masuk || '-') + '</td><td>' + esc(r.waktu_pulang || '-') + '</td><td><span class="badge ' + bCls + '">' + esc(r.status) + '</span></td></tr>';
        }).join('');
      }
    }
  };

  window.lihatFoto = function (src, title) {
    document.getElementById('modalFotoTitle').textContent = title;
    document.getElementById('modalFotoImg').src = src;
    document.getElementById('modalFoto').classList.remove('hidden');
  };

  window.tutupModalFoto = function (e) {
    if (e.target.id === 'modalFoto') document.getElementById('modalFoto').classList.add('hidden');
  };

  window.exportRekapCSV = function (tipe) {
    var dari = document.getElementById('rekapDari').value || todayISO();
    var sampai = document.getElementById('rekapSampai').value || todayISO();
    var lines = [];

    function csvRow(arr) {
      return arr.map(function (v) {
        var s = String(v == null ? '' : v).replace(/"/g, '""');
        return '"' + s + '"';
      }).join(',');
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
    document.getElementById('tbodyAdminSiswa').innerHTML = rows.map(function (s) {
      return '<tr><td>' + esc(s.nisn) + '</td><td><strong>' + esc(s.nama) + '</strong></td><td>' + esc(s.kelas) + '</td><td><code>' + esc(s.barcode_token) + '</code></td><td><button class="btn btn-danger btn-sm" onclick="hapusSiswa(' + s.id + ')">Hapus</button></td></tr>';
    }).join('');
  }

  async function loadAdminGuru() {
    var res = await sb.from('guru').select('*').order('nama', { ascending: true });
    var rows = res.data || [];
    document.getElementById('countAdminGuru').textContent = rows.length;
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
          nisn: cols[0],
          nama: cols[1],
          kelas: cols[2],
          barcode_token: randomToken('SISWA'),
          no_hp_ortu: cols[3] || ''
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
    var sel = document.getElementById('kartuFilterKelas');
    sel.innerHTML = '<option value="">Semua Kelas</option>' + kelasUnik.map(function (k) {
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
        '<div class="kartu-header">KARTU ABSENSI SISWA<br><span style="font-weight:400;font-size:11px;">' + esc(schoolName) + '</span></div>' +
        '<div class="kartu-body">' +
        '<div class="kartu-nama">' + esc(s.nama) + '</div>' +
        '<div class="kartu-meta">NISN: ' + esc(s.nisn) + ' &bull; Kelas: ' + esc(s.kelas) + '</div>' +
        ((fmt === 'qr' || fmt === 'keduanya') ? '<div class="qr-box" data-token="' + esc(s.barcode_token) + '"></div>' : '') +
        ((fmt === 'barcode' || fmt === 'keduanya') ? '<div class="bc-box" data-token="' + esc(s.barcode_token) + '"></div>' : '') +
        '<div class="kartu-token">' + esc(s.barcode_token) + '</div>' +
        '</div></div>';
    }).join('');

    grid.querySelectorAll('.qr-box').forEach(function (el) {
      OfflineCodes.renderQR(el, el.getAttribute('data-token'), 118);
    });
    grid.querySelectorAll('.bc-box').forEach(function (el) {
      OfflineCodes.renderBarcode128(el, el.getAttribute('data-token'), 44);
    });
  };

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    // Toggle password eye
    document.getElementById('btnTogglePass').addEventListener('click', function () {
      var inp = document.getElementById('loginPassword');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    // Form Setup Supabase
    document.getElementById('formSetupSupa').addEventListener('submit', async function (e) {
      e.preventDefault();
      localStorage.setItem('absensi_supa_url', document.getElementById('setupUrl').value.trim());
      localStorage.setItem('absensi_supa_key', document.getElementById('setupKey').value.trim());
      if (initSupabaseClient()) {
        await loadSetting();
        navigate('login');
      }
    });

    // Form Login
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
        btn.textContent = 'Masuk Aplikasi';
      }
    });

    // Scan Manual Siswa
    document.getElementById('formScanManual').addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = document.getElementById('inputBarcodeSiswa');
      if (inp.value.trim()) {
        kirimTokenSiswa(inp.value.trim());
        inp.value = '';
        inp.focus();
      }
    });

    // Dinas Luar Toggle
    document.getElementById('chkDinasLuar').addEventListener('change', function () {
      document.getElementById('wrapKetDinas').classList.toggle('hidden', !this.checked);
      updateGuruBtnState();
    });

    // Tombol Kirim Absen Guru
    document.getElementById('btnKirimAbsenGuru').addEventListener('click', async function () {
      var sel = document.getElementById('selectGuruAbsen');
      var guruId = parseInt(sel.value, 10);
      if (!guruId) return alert('Pilih nama guru terlebih dahulu.');

      var dinas = document.getElementById('chkDinasLuar').checked;
      var ket = document.getElementById('inputKetDinas').value.trim();
      if (dinas && !ket) return alert('Isi keterangan tugas untuk mode Dinas Luar.');

      var btn = document.getElementById('btnKirimAbsenGuru');
      btn.disabled = true;
      btn.textContent = 'Mengunggah selfie & memvalidasi...';

      try {
        var video = document.getElementById('videoGuru');
        var kanvas = document.getElementById('kanvasGuru');
        var namaGuru = sel.options[sel.selectedIndex].getAttribute('data-nama') || '';

        var lebar = 480;
        var tinggi = Math.round((video.videoHeight / (video.videoWidth || 1)) * lebar) || 360;
        kanvas.width = lebar;
        kanvas.height = tinggi;

        var ctx = kanvas.getContext('2d');
        ctx.drawImage(video, 0, 0, lebar, tinggi);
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
      } catch (err) {
        showNotif('notifGuru', 'error', 'Gagal mengirim absen: ' + (err.message || err));
      } finally {
        btn.textContent = '📸 Ambil Selfie & Kirim Absen';
        updateGuruBtnState();
      }
    });

    // Simpan Pengaturan Sekolah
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
        renderNavbar('admin');
        showNotif('adminAlert', 'success', 'Pengaturan sekolah & koordinat GPS berhasil disimpan.');
      }
    });

    // Ganti Password Admin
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

    // Tambah Siswa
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

    // Tambah Guru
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

    try {
      await loadSetting();
    } catch (e) {}

    var savedUser = localStorage.getItem('absensi_supa_user');
    if (savedUser) {
      try { CURRENT_USER = JSON.parse(savedUser); } catch (e) { CURRENT_USER = null; }
    }

    if (CURRENT_USER) {
      navigate('dashboard');
    } else {
      navigate('login');
    }
  });
})();
