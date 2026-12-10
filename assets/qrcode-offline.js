/*
 * Offline QR Code (Version 1-3, ECC M) & Code 128B 1D Barcode SVG Generator
 * 100% Zero-Dependency untuk Mode Offline XAMPP / Laragon
 */
(function (global) {
  'use strict';

  // ==================== GF(256) & Reed-Solomon ====================
  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  (function initGF() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(ecLen) {
    var g = [1];
    for (var i = 0; i < ecLen; i++) {
      var ng = new Array(g.length + 1).fill(0);
      for (var j = 0; j < g.length; j++) {
        ng[j] ^= g[j];
        ng[j + 1] ^= gfMul(g[j], GF_EXP[i]);
      }
      g = ng;
    }
    return g;
  }

  function rsEncode(data, ecLen) {
    var gen = rsGenerator(ecLen);
    var rem = data.slice();
    for (var k = 0; k < ecLen; k++) rem.push(0);
    for (var i = 0; i < data.length; i++) {
      var coef = rem[i];
      if (coef !== 0) {
        for (var j = 1; j < gen.length; j++) {
          rem[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return rem.slice(data.length);
  }

  function utf8Bytes(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return bytes;
  }

  function generateQRMatrix(text) {
    var dataBytes = utf8Bytes(String(text));
    var n = dataBytes.length;
    var ver, dataCw, ecCw, alignPos;
    if (n <= 14) {
      ver = 1; dataCw = 16; ecCw = 10; alignPos = null;
    } else if (n <= 26) {
      ver = 2; dataCw = 28; ecCw = 16; alignPos = 18;
    } else if (n <= 42) {
      ver = 3; dataCw = 44; ecCw = 26; alignPos = 22;
    } else {
      dataBytes = dataBytes.slice(0, 42);
      n = dataBytes.length;
      ver = 3; dataCw = 44; ecCw = 26; alignPos = 22;
    }

    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }

    pushBits(4, 4); // Byte mode
    pushBits(n, 8);
    for (var b = 0; b < n; b++) pushBits(dataBytes[b], 8);

    var maxBits = dataCw * 8;
    var term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    var cw = [];
    for (var bi = 0; bi < bits.length; bi += 8) {
      var val = 0;
      for (var k = 0; k < 8; k++) val = (val << 1) | bits[bi + k];
      cw.push(val);
    }

    var pad = [0xec, 0x11];
    var pIdx = 0;
    while (cw.length < dataCw) {
      cw.push(pad[pIdx]);
      pIdx ^= 1;
    }

    var ec = rsEncode(cw, ecCw);
    var allCw = cw.concat(ec);

    var size = 17 + 4 * ver;
    var mat = [];
    var isFunc = [];
    for (var r = 0; r < size; r++) {
      mat.push(new Array(size).fill(false));
      isFunc.push(new Array(size).fill(false));
    }

    function setFunc(rr, cc, v) {
      mat[rr][cc] = v;
      isFunc[rr][cc] = true;
    }

    function drawFinder(r0, c0) {
      for (var dr = -1; dr <= 7; dr++) {
        for (var dc = -1; dc <= 7; dc++) {
          var rr = r0 + dr, cc = c0 + dc;
          if (rr >= 0 && rr < size && cc >= 0 && cc < size) {
            var inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            var inRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
            var inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
            setFunc(rr, cc, inOuter && (inRing || inCenter));
          }
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (var ti = 8; ti < size - 8; ti++) {
      setFunc(6, ti, ti % 2 === 0);
      setFunc(ti, 6, ti % 2 === 0);
    }

    if (alignPos !== null) {
      for (var ar = -2; ar <= 2; ar++) {
        for (var ac = -2; ac <= 2; ac++) {
          setFunc(alignPos + ar, alignPos + ac, Math.max(Math.abs(ar), Math.abs(ac)) !== 1);
        }
      }
    }

    setFunc(size - 8, 8, true);

    for (var fi = 0; fi < 9; fi++) {
      if (!isFunc[8][fi]) setFunc(8, fi, false);
      if (!isFunc[fi][8]) setFunc(fi, 8, false);
    }
    for (var fj = size - 8; fj < size; fj++) {
      if (!isFunc[8][fj]) setFunc(8, fj, false);
      if (!isFunc[fj][8]) setFunc(fj, 8, false);
    }

    var dataBits = [];
    for (var ci = 0; ci < allCw.length; ci++) {
      for (var s = 7; s >= 0; s--) dataBits.push((allCw[ci] >> s) & 1);
    }

    var bitIdx = 0;
    var up = true;
    var col = size - 1;
    while (col > 0) {
      if (col === 6) col--;
      for (var step = 0; step < size; step++) {
        var row = up ? (size - 1 - step) : step;
        for (var dcol = 0; dcol >= -1; dcol--) {
          var cc2 = col + dcol;
          if (!isFunc[row][cc2]) {
            var bit = bitIdx < dataBits.length ? dataBits[bitIdx] : 0;
            bitIdx++;
            mat[row][cc2] = Boolean(bit);
          }
        }
      }
      up = !up;
      col -= 2;
    }

    // Mask 0: (r + c) % 2 === 0
    for (var mr = 0; mr < size; mr++) {
      for (var mc = 0; mc < size; mc++) {
        if (!isFunc[mr][mc] && (mr + mc) % 2 === 0) {
          mat[mr][mc] = !mat[mr][mc];
        }
      }
    }

    // Format Info: ECC M (00) + Mask 0 (000) -> 0x5412
    var fmt = 0x5412;
    for (var i1 = 0; i1 < 6; i1++) mat[i1][8] = Boolean((fmt >> i1) & 1);
    mat[7][8] = Boolean((fmt >> 6) & 1);
    mat[8][8] = Boolean((fmt >> 7) & 1);
    mat[8][7] = Boolean((fmt >> 8) & 1);
    for (var i2 = 9; i2 < 15; i2++) mat[8][14 - i2] = Boolean((fmt >> i2) & 1);
    for (var i3 = 0; i3 < 8; i3++) mat[8][size - 1 - i3] = Boolean((fmt >> i3) & 1);
    for (var i4 = 8; i4 < 15; i4++) mat[size - 15 + i4][8] = Boolean((fmt >> i4) & 1);

    return mat;
  }

  function renderQRSVG(container, text, pixelSize) {
    var sizePx = pixelSize || 128;
    var mat = generateQRMatrix(text);
    var n = mat.length;
    var quiet = 3;
    var total = n + quiet * 2;
    var paths = [];
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (mat[r][c]) {
          paths.push('M' + (c + quiet) + ',' + (r + quiet) + 'h1v1h-1z');
        }
      }
    }
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + sizePx + '" height="' + sizePx + '" shape-rendering="crispEdges">' +
              '<rect width="' + total + '" height="' + total + '" fill="#ffffff"/>' +
              '<path d="' + paths.join('') + '" fill="#000000"/>' +
              '</svg>';
    if (container) container.innerHTML = svg;
    return svg;
  }

  // ==================== Code 128B 1D Barcode ====================
  var C128_PATTERNS = [
    "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
    "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
    "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
    "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
    "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
    "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
    "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
    "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
    "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
    "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
    "114131","311141","411131","211412","211214","211232","2331112"
  ];

  function renderCode128SVG(container, text, heightPx) {
    var h = heightPx || 48;
    var str = String(text);
    var codes = [104]; // Start Code B
    var checksum = 104;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i) - 32;
      if (code < 0 || code > 94) code = 0;
      codes.push(code);
      checksum += code * (i + 1);
    }
    codes.push(checksum % 103);
    codes.push(106); // Stop

    var bars = [];
    var x = 10; // Quiet zone
    for (var c = 0; c < codes.length; c++) {
      var pat = C128_PATTERNS[codes[c]];
      for (var p = 0; p < pat.length; p++) {
        var w = parseInt(pat.charAt(p), 10);
        if (p % 2 === 0) {
          bars.push('<rect x="' + x + '" y="0" width="' + w + '" height="' + h + '" fill="#000000"/>');
        }
        x += w;
      }
    }
    var totalW = x + 10;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + totalW + ' ' + h + '" width="100%" height="' + h + '" preserveAspectRatio="xMidYMid meet">' +
              '<rect width="' + totalW + '" height="' + h + '" fill="#ffffff"/>' +
              bars.join('') +
              '</svg>';
    if (container) container.innerHTML = svg;
    return svg;
  }

  global.OfflineCodes = {
    renderQR: renderQRSVG,
    renderBarcode128: renderCode128SVG
  };
})(window);
