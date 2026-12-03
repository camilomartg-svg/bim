/**
 * nora-user-signature.js
 * Generador determinístico de QR único por usuario (ISO/IEC 18004, nivel M, sin dependencias externas),
 * motor de firma digital (trazo en pantalla o imagen subida con remoción de fondo blanco),
 * composición de sello (QR a la izquierda, firma a la derecha, nombre y correo abajo)
 * y persistencia local + Google Drive (NoraDriveStore).
 */
(function (global) {
  'use strict';

  var STORAGE_PREFIX = 'nora_user_sig_v1_';
  var DRIVE_SIG_FILE = 'config-user-signatures.json';

  // =========================================================================
  // 1. IDENTIFICADOR ÚNICO DETERMINÍSTICO POR USUARIO
  // =========================================================================
  function fnv1aHex(str, seed) {
    var h = (seed >>> 0) || 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8).toUpperCase();
  }

  function computeUserUniqueIdSync(email) {
    var norm = String(email || '').toLowerCase().trim();
    if (!norm) return 'NORA-0000-0000-0000';
    var h1 = fnv1aHex('nora-cde-uid-a:' + norm, 0x811c9dc5);
    var h2 = fnv1aHex('nora-cde-uid-b:' + norm, 0x9e3779b9);
    var combined = (h1 + h2).slice(0, 12);
    return 'NORA-' + combined.slice(0, 4) + '-' + combined.slice(4, 8) + '-' + combined.slice(8, 12);
  }

  async function computeUserUniqueId(email) {
    var norm = String(email || '').toLowerCase().trim();
    if (!norm) return 'NORA-0000-0000-0000';
    try {
      if (global.crypto && global.crypto.subtle && typeof TextEncoder !== 'undefined') {
        var bytes = new TextEncoder().encode('nora-cde-user-identity-v1:' + norm);
        var digest = await global.crypto.subtle.digest('SHA-256', bytes);
        var arr = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < 6; i++) {
          hex += ('0' + arr[i].toString(16)).slice(-2).toUpperCase();
        }
        return 'NORA-' + hex.slice(0, 4) + '-' + hex.slice(4, 8) + '-' + hex.slice(8, 12);
      }
    } catch (e) {}
    return computeUserUniqueIdSync(norm);
  }

  function buildQrPayload(info) {
    var uid = String((info && info.uid) || '').trim();
    var name = String((info && info.name) || '').trim();
    var email = String((info && info.email) || '').toLowerCase().trim();
    var parts = ['NORA CDE'];
    if (uid) parts.push('ID:' + uid);
    if (name) parts.push(name);
    if (email) parts.push(email);
    return parts.join(' | ');
  }

  // =========================================================================
  // 2. ENCODER QR ISO/IEC 18004 (Byte mode, Nivel EC M, Versiones 1..10)
  // =========================================================================
  var QR = (function () {
    // GF(256) log/exp tables with primitive polynomial 0x11d
    var EXP = new Uint8Array(512);
    var LOG = new Uint8Array(256);
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];

    function gfMul(a, b) {
      return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
    }

    function rsGenerator(degree) {
      var poly = [1];
      for (var d = 0; d < degree; d++) {
        var next = new Array(poly.length + 1).fill(0);
        for (var k = 0; k < poly.length; k++) {
          next[k] ^= poly[k];
          next[k + 1] ^= gfMul(poly[k], EXP[d]);
        }
        poly = next;
      }
      return poly;
    }

    function rsCompute(data, ecLen) {
      var gen = rsGenerator(ecLen);
      var rem = new Uint8Array(ecLen);
      for (var i = 0; i < data.length; i++) {
        var factor = data[i] ^ rem[0];
        for (var j = 0; j < ecLen - 1; j++) {
          rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
        }
        rem[ecLen - 1] = gfMul(gen[ecLen], factor);
      }
      return rem;
    }

    // EC Level M specs for Versions 1..10: [totalCodewords, ecPerBlock, [[blockCount, dataCodewords], ...], alignmentCenters]
    var VERSION_SPECS = [
      null,
      { total: 26, ecPer: 10, blocks: [[1, 16]], align: [] },
      { total: 44, ecPer: 16, blocks: [[1, 28]], align: [6, 18] },
      { total: 70, ecPer: 26, blocks: [[1, 44]], align: [6, 22] },
      { total: 100, ecPer: 18, blocks: [[2, 32]], align: [6, 26] },
      { total: 134, ecPer: 24, blocks: [[2, 43]], align: [6, 30] },
      { total: 172, ecPer: 16, blocks: [[4, 27]], align: [6, 34] },
      { total: 196, ecPer: 18, blocks: [[4, 31]], align: [6, 22, 38] },
      { total: 242, ecPer: 22, blocks: [[2, 38], [2, 39]], align: [6, 24, 42] },
      { total: 292, ecPer: 22, blocks: [[3, 36], [2, 37]], align: [6, 26, 46] },
      { total: 346, ecPer: 26, blocks: [[4, 43], [1, 44]], align: [6, 28, 50] }
    ];

    // Precomputed 15-bit format strings for EC Level M (00) + Masks 0..7 (with BCH(15,5) & XOR 0x5412)
    var FORMAT_BITS_M = [
      0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0
    ];

    // Version info bits (18-bit) for Versions 7..10
    var VERSION_BITS = {
      7: 0x07c94,
      8: 0x085bc,
      9: 0x09a99,
      10: 0x0a4d3
    };

    function toUtf8Bytes(str) {
      if (typeof TextEncoder !== 'undefined') {
        return Array.from(new TextEncoder().encode(str));
      }
      var out = [];
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c < 128) out.push(c);
        else if (c < 2048) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return out;
    }

    function selectVersion(byteLen) {
      for (var v = 1; v <= 10; v++) {
        var spec = VERSION_SPECS[v];
        var dataCap = 0;
        for (var b = 0; b < spec.blocks.length; b++) {
          dataCap += spec.blocks[b][0] * spec.blocks[b][1];
        }
        var countBits = v <= 9 ? 8 : 16;
        var neededBytes = Math.ceil((4 + countBits + byteLen * 8) / 8);
        if (neededBytes <= dataCap) return v;
      }
      return 10;
    }

    function encodeDataCodewords(bytes, version) {
      var spec = VERSION_SPECS[version];
      var dataCap = 0;
      for (var b = 0; b < spec.blocks.length; b++) {
        dataCap += spec.blocks[b][0] * spec.blocks[b][1];
      }
      var countBits = version <= 9 ? 8 : 16;
      var maxBytes = Math.max(0, dataCap - Math.ceil((4 + countBits) / 8));
      var payload = bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes;

      var bits = [];
      function pushBits(val, len) {
        for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
      }

      pushBits(0x4, 4); // Byte mode indicator
      pushBits(payload.length, countBits);
      for (var i = 0; i < payload.length; i++) pushBits(payload[i], 8);

      var totalBits = dataCap * 8;
      var term = Math.min(4, totalBits - bits.length);
      for (var t = 0; t < term; t++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);

      var codewords = [];
      for (var k = 0; k < bits.length; k += 8) {
        var byteVal = 0;
        for (var bit = 0; bit < 8; bit++) byteVal = (byteVal << 1) | bits[k + bit];
        codewords.push(byteVal);
      }
      var padBytes = [0xec, 0x11];
      var pIdx = 0;
      while (codewords.length < dataCap) {
        codewords.push(padBytes[pIdx % 2]);
        pIdx++;
      }

      // Split into RS blocks & interleave
      var dataBlocks = [];
      var ecBlocks = [];
      var offset = 0;
      var maxDataLen = 0;
      for (var g = 0; g < spec.blocks.length; g++) {
        var cnt = spec.blocks[g][0];
        var dLen = spec.blocks[g][1];
        if (dLen > maxDataLen) maxDataLen = dLen;
        for (var c = 0; c < cnt; c++) {
          var block = codewords.slice(offset, offset + dLen);
          offset += dLen;
          dataBlocks.push(block);
          ecBlocks.push(rsCompute(block, spec.ecPer));
        }
      }

      var finalWords = [];
      for (var idx = 0; idx < maxDataLen; idx++) {
        for (var bi = 0; bi < dataBlocks.length; bi++) {
          if (idx < dataBlocks[bi].length) finalWords.push(dataBlocks[bi][idx]);
        }
      }
      for (var ei = 0; ei < spec.ecPer; ei++) {
        for (var bj = 0; bj < ecBlocks.length; bj++) {
          finalWords.push(ecBlocks[bj][ei]);
        }
      }
      return finalWords;
    }

    function createMatrix(version, codewords) {
      var size = version * 4 + 17;
      var mod = [];
      var isFunc = [];
      for (var r = 0; r < size; r++) {
        mod.push(new Uint8Array(size));
        isFunc.push(new Uint8Array(size));
      }

      function setFunc(r, c, dark) {
        if (r < 0 || r >= size || c < 0 || c >= size) return;
        mod[r][c] = dark ? 1 : 0;
        isFunc[r][c] = 1;
      }

      function drawFinder(topR, topC) {
        for (var dr = -1; dr <= 7; dr++) {
          for (var dc = -1; dc <= 7; dc++) {
            var r = topR + dr;
            var c = topC + dc;
            if (r < 0 || r >= size || c < 0 || c >= size) continue;
            var dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
            var dark = (dist !== 2 && dist !== 4);
            setFunc(r, c, dark);
          }
        }
      }

      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      // Timing patterns
      for (var t = 8; t < size - 8; t++) {
        setFunc(6, t, t % 2 === 0);
        setFunc(t, 6, t % 2 === 0);
      }

      // Alignment patterns
      var centers = VERSION_SPECS[version].align;
      for (var ai = 0; ai < centers.length; ai++) {
        for (var aj = 0; aj < centers.length; aj++) {
          var cr = centers[ai];
          var cc = centers[aj];
          if (isFunc[cr][cc]) continue;
          for (var dr = -2; dr <= 2; dr++) {
            for (var dc = -2; dc <= 2; dc++) {
              setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
            }
          }
        }
      }

      // Reserve format info areas + dark module
      for (var f = 0; f < 9; f++) {
        if (f !== 6) {
          setFunc(8, f, false);
          setFunc(f, 8, false);
        }
      }
      for (var f2 = 0; f2 < 8; f2++) {
        setFunc(8, size - 1 - f2, false);
        setFunc(size - 1 - f2, 8, false);
      }
      setFunc(size - 8, 8, true); // Dark module

      // Version info (7..10)
      if (version >= 7 && VERSION_BITS[version]) {
        var vBits = VERSION_BITS[version];
        for (var vb = 0; vb < 18; vb++) {
          var bit = ((vBits >>> vb) & 1) === 1;
          var vr = Math.floor(vb / 3);
          var vc = size - 11 + (vb % 3);
          setFunc(vr, vc, bit);
          setFunc(vc, vr, bit);
        }
      }

      // Place data bits in zig-zag columns
      var bitIndex = 0;
      var totalBits = codewords.length * 8;
      var upward = true;
      for (var col = size - 1; col >= 1; col -= 2) {
        if (col === 6) col = 5;
        for (var step = 0; step < size; step++) {
          var row = upward ? (size - 1 - step) : step;
          for (var side = 0; side < 2; side++) {
            var cc2 = col - side;
            if (!isFunc[row][cc2]) {
              var bitVal = 0;
              if (bitIndex < totalBits) {
                bitVal = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
              }
              mod[row][cc2] = bitVal;
              bitIndex++;
            }
          }
        }
        upward = !upward;
      }

      function applyMaskAndFormat(maskId) {
        var out = mod.map(function (r) { return new Uint8Array(r); });
        for (var r = 0; r < size; r++) {
          for (var c = 0; c < size; c++) {
            if (isFunc[r][c]) continue;
            var flip = false;
            switch (maskId) {
              case 0: flip = ((r + c) % 2) === 0; break;
              case 1: flip = (r % 2) === 0; break;
              case 2: flip = (c % 3) === 0; break;
              case 3: flip = ((r + c) % 3) === 0; break;
              case 4: flip = ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0; break;
              case 5: flip = (((r * c) % 2) + ((r * c) % 3)) === 0; break;
              case 6: flip = ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0; break;
              case 7: flip = ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0; break;
            }
            if (flip) out[r][c] ^= 1;
          }
        }

        // Write 15-bit format bits (MSB at index 14)
        var fmt = FORMAT_BITS_M[maskId];
        for (var i = 0; i <= 5; i++) out[8][i] = (fmt >>> (14 - i)) & 1;
        out[8][7] = (fmt >>> 8) & 1;
        out[8][8] = (fmt >>> 7) & 1;
        out[7][8] = (fmt >>> 6) & 1;
        for (var j = 9; j < 15; j++) out[14 - j][8] = (fmt >>> (14 - j)) & 1;

        for (var k = 0; k < 8; k++) out[8][size - 1 - k] = (fmt >>> k) & 1;
        for (var m = 0; m < 7; m++) out[size - 1 - m][8] = (fmt >>> (14 - m)) & 1;
        out[size - 8][8] = 1;
        return out;
      }

      function scorePenalty(mat) {
        var pen = 0;
        // Rule 1: consecutive runs >= 5
        for (var r = 0; r < size; r++) {
          var runColor = mat[r][0], runLen = 1;
          for (var c = 1; c < size; c++) {
            if (mat[r][c] === runColor) {
              runLen++;
              if (runLen === 5) pen += 3;
              else if (runLen > 5) pen += 1;
            } else {
              runColor = mat[r][c];
              runLen = 1;
            }
          }
        }
        for (var c2 = 0; c2 < size; c2++) {
          var runColor2 = mat[0][c2], runLen2 = 1;
          for (var r2 = 1; r2 < size; r2++) {
            if (mat[r2][c2] === runColor2) {
              runLen2++;
              if (runLen2 === 5) pen += 3;
              else if (runLen2 > 5) pen += 1;
            } else {
              runColor2 = mat[r2][c2];
              runLen2 = 1;
            }
          }
        }
        // Rule 2: 2x2 blocks
        for (var r3 = 0; r3 < size - 1; r3++) {
          for (var c3 = 0; c3 < size - 1; c3++) {
            var v = mat[r3][c3];
            if (v === mat[r3][c3 + 1] && v === mat[r3 + 1][c3] && v === mat[r3 + 1][c3 + 1]) pen += 3;
          }
        }
        // Rule 4: balance of dark modules
        var dark = 0;
        for (var r4 = 0; r4 < size; r4++) {
          for (var c4 = 0; c4 < size; c4++) if (mat[r4][c4]) dark++;
        }
        var ratio = Math.abs((dark * 100) / (size * size) - 50);
        pen += Math.floor(ratio / 5) * 10;
        return pen;
      }

      var bestMat = null;
      var bestPen = Infinity;
      for (var mask = 0; mask < 8; mask++) {
        var cand = applyMaskAndFormat(mask);
        var p = scorePenalty(cand);
        if (p < bestPen) {
          bestPen = p;
          bestMat = cand;
        }
      }
      return bestMat;
    }

    function encode(text) {
      var bytes = toUtf8Bytes(String(text || 'NORA'));
      var version = selectVersion(bytes.length);
      var codewords = encodeDataCodewords(bytes, version);
      return createMatrix(version, codewords);
    }

    function drawToCanvas(canvas, text, opts) {
      var options = opts || {};
      var matrix = encode(text);
      var modules = matrix.length;
      var quiet = typeof options.quietZone === 'number' ? options.quietZone : 2;
      var totalMods = modules + quiet * 2;
      var sizePx = options.size || 180;
      var scale = Math.max(1, Math.floor(sizePx / totalMods));
      var actualSize = totalMods * scale;

      canvas.width = actualSize;
      canvas.height = actualSize;
      var ctx = canvas.getContext('2d');
      if (!ctx) return canvas;

      ctx.fillStyle = options.lightColor || '#FFFFFF';
      ctx.fillRect(0, 0, actualSize, actualSize);
      ctx.fillStyle = options.darkColor || '#18181B';

      for (var r = 0; r < modules; r++) {
        for (var c = 0; c < modules; c++) {
          if (matrix[r][c]) {
            ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
          }
        }
      }
      return canvas;
    }

    return {
      encode: encode,
      drawToCanvas: drawToCanvas
    };
  })();

  // =========================================================================
  // 3. PROCESAMIENTO DE IMAGEN DE FIRMA (RECORTAR Y QUITAR FONDO BLANCO)
  // =========================================================================
  function trimTransparentCanvas(sourceCanvas, pad) {
    var padding = typeof pad === 'number' ? pad : 8;
    var w = sourceCanvas.width;
    var h = sourceCanvas.height;
    var ctx = sourceCanvas.getContext('2d');
    if (!ctx || !w || !h) return null;

    var imgData = ctx.getImageData(0, 0, w, h).data;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var alpha = imgData[(y * w + x) * 4 + 3];
        if (alpha > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;

    var cw = (maxX - minX + 1) + padding * 2;
    var ch = (maxY - minY + 1) + padding * 2;
    var out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    var octx = out.getContext('2d');
    octx.drawImage(sourceCanvas, minX, minY, maxX - minX + 1, maxY - minY + 1, padding, padding, maxX - minX + 1, maxY - minY + 1);
    return out;
  }

  function processUploadedSignatureFile(file, removeWhiteBg) {
    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error('No se seleccionó archivo'));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('No se pudo leer la imagen')); };
      reader.onload = function (ev) {
        var img = new Image();
        img.onerror = function () { reject(new Error('Formato de imagen inválido')); };
        img.onload = function () {
          var maxW = 720;
          var maxH = 260;
          var ratio = Math.min(1, maxW / img.width, maxH / img.height);
          var w = Math.max(1, Math.round(img.width * ratio));
          var h = Math.max(1, Math.round(img.height * ratio));

          var c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          var ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          if (removeWhiteBg !== false) {
            var frame = ctx.getImageData(0, 0, w, h);
            var d = frame.data;
            for (var i = 0; i < d.length; i += 4) {
              var r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
              if (a === 0) continue;
              var lum = 0.299 * r + 0.587 * g + 0.114 * b;
              var sat = Math.max(r, g, b) - Math.min(r, g, b);
              // Near-white neutral paper background -> transparent (with smooth anti-aliased edge)
              if (lum > 235 && sat < 30) {
                d[i + 3] = 0;
              } else if (lum > 205 && sat < 35) {
                var fade = Math.max(0, Math.min(1, (235 - lum) / 30));
                d[i + 3] = Math.round(a * fade);
              }
            }
            ctx.putImageData(frame, 0, 0);
          }

          var trimmed = trimTransparentCanvas(c, 10) || c;
          resolve(trimmed.toDataURL('image/png'));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // =========================================================================
  // 4. COMPOSICIÓN DEL SELLO COMPLETO PNG (QR IZQ + FIRMA DER + NOMBRE + CORREO)
  // =========================================================================
  function renderCompositeStampCanvas(opts) {
    return new Promise(function (resolve) {
      var o = opts || {};
      var width = o.width || 960;
      var height = o.height || 340;
      var bg = o.background || '#FFFFFF';
      var name = String(o.name || 'Usuario').trim();
      var email = String(o.email || '').trim();
      var uid = String(o.uid || computeUserUniqueIdSync(email)).trim();
      var qrPayload = o.qrPayload || buildQrPayload({ uid: uid, name: name, email: email });

      var canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext('2d');

      if (bg !== 'transparent') {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, width, height);
      }

      // Subtle rounded border frame
      ctx.strokeStyle = '#E4E4E7';
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(12, 12, width - 24, height - 24, 24);
      } else {
        ctx.rect(12, 12, width - 24, height - 24);
      }
      ctx.stroke();

      // Left side: Unique QR code
      var qrBoxSize = Math.round(height * 0.68);
      var qrCanvas = document.createElement('canvas');
      QR.drawToCanvas(qrCanvas, qrPayload, { size: qrBoxSize, quietZone: 2, darkColor: '#18181B', lightColor: '#FFFFFF' });

      var qrX = 44;
      var qrY = Math.round((height - qrBoxSize - 26) / 2);
      ctx.drawImage(qrCanvas, qrX, qrY, qrBoxSize, qrBoxSize);

      // Unique ID under QR
      ctx.fillStyle = '#52525B';
      ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(uid, qrX + qrBoxSize / 2, qrY + qrBoxSize + 8);

      // Vertical subtle divider
      var divX = qrX + qrBoxSize + 34;
      ctx.strokeStyle = '#E4E4E7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(divX, 42);
      ctx.lineTo(divX, height - 42);
      ctx.stroke();

      // Right side layout: Signature top, divider line, Name below, Email below name
      var rightX = divX + 34;
      var rightW = width - rightX - 40;
      var sigTopY = 36;
      var sigMaxH = Math.round(height * 0.48);
      var lineY = sigTopY + sigMaxH + 14;

      function finishTextAndResolve() {
        // Signature baseline
        ctx.strokeStyle = '#D4D4D8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rightX, lineY);
        ctx.lineTo(rightX + rightW, lineY);
        ctx.stroke();

        // Full Name below signature
        ctx.fillStyle = '#18181B';
        ctx.font = '700 32px Inter, system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(name, rightX, lineY + 14, rightW);

        // Email below name
        ctx.fillStyle = '#71717A';
        ctx.font = '500 22px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillText(email, rightX, lineY + 54, rightW);

        resolve(canvas);
      }

      if (o.signatureDataUrl) {
        var sigImg = new Image();
        sigImg.onload = function () {
          var scale = Math.min(rightW / sigImg.width, sigMaxH / sigImg.height);
          var dw = sigImg.width * scale;
          var dh = sigImg.height * scale;
          var dx = rightX + (rightW - dw) * 0.15;
          var dy = sigTopY + (sigMaxH - dh) * 0.5;
          ctx.drawImage(sigImg, dx, dy, dw, dh);
          finishTextAndResolve();
        };
        sigImg.onerror = function () {
          finishTextAndResolve();
        };
        sigImg.src = o.signatureDataUrl;
      } else {
        ctx.fillStyle = '#A1A1AA';
        ctx.font = 'italic 500 24px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('Firma digital pendiente', rightX, sigTopY + sigMaxH / 2);
        finishTextAndResolve();
      }
    });
  }

  // =========================================================================
  // 5. PERSISTENCIA LOCAL + GOOGLE DRIVE (NoraDriveStore)
  // =========================================================================
  function getLocalKey(email) {
    return STORAGE_PREFIX + String(email || '').toLowerCase().trim();
  }

  function readLocalSignature(email) {
    var key = getLocalKey(email);
    try {
      var raw = global.localStorage && global.localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }

  function writeLocalSignature(email, record) {
    var key = getLocalKey(email);
    try {
      if (global.localStorage) {
        global.localStorage.setItem(key, JSON.stringify(record));
      }
    } catch (e) {}
  }

  async function loadUserSignature(email) {
    var norm = String(email || '').toLowerCase().trim();
    var uid = await computeUserUniqueId(norm);
    var localRec = readLocalSignature(norm);

    var remoteRec = null;
    try {
      if (global.NoraDriveStore && typeof global.NoraDriveStore.getJson === 'function') {
        var map = await global.NoraDriveStore.getJson(DRIVE_SIG_FILE, { preferCache: true });
        if (map && typeof map === 'object' && map[norm]) {
          remoteRec = map[norm];
        }
      }
    } catch (e) {
      // File may not exist yet in Drive — safe to ignore
    }

    var chosen = remoteRec || localRec || {};
    if (localRec && remoteRec && (localRec.updatedAt || 0) > (remoteRec.updatedAt || 0)) {
      chosen = localRec;
    }

    var merged = {
      uid: chosen.uid || uid,
      email: norm,
      name: chosen.name || '',
      signatureDataUrl: chosen.signatureDataUrl || '',
      source: chosen.source || '',
      updatedAt: chosen.updatedAt || 0
    };
    writeLocalSignature(norm, merged);
    return merged;
  }

  async function saveUserSignature(email, payload) {
    var norm = String(email || '').toLowerCase().trim();
    var uid = (payload && payload.uid) || (await computeUserUniqueId(norm));
    var record = {
      uid: uid,
      email: norm,
      name: String((payload && payload.name) || '').trim(),
      signatureDataUrl: String((payload && payload.signatureDataUrl) || ''),
      source: String((payload && payload.source) || ''),
      updatedAt: Date.now()
    };

    // 1. Local immediate save
    writeLocalSignature(norm, record);

    // 2. Also update userAccount session if matching email
    try {
      var loc = global.localStorage && global.localStorage.getItem('userAccount') ? global.localStorage : global.sessionStorage;
      if (loc) {
        var acct = JSON.parse(loc.getItem('userAccount') || 'null');
        if (acct && String(acct.username || '').toLowerCase().trim() === norm) {
          acct.signatureUid = record.uid;
          acct.hasSignature = Boolean(record.signatureDataUrl);
          loc.setItem('userAccount', JSON.stringify(acct));
        }
      }
    } catch (e) {}

    // 3. Remote sync to Google Drive JSON store
    var remoteSynced = false;
    try {
      if (global.NoraDriveStore && typeof global.NoraDriveStore.saveJson === 'function') {
        var map = {};
        try {
          var existing = await global.NoraDriveStore.getJson(DRIVE_SIG_FILE, { forceNetwork: true });
          if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
            map = existing;
          }
        } catch (readErr) {
          map = {};
        }
        map[norm] = record;
        await global.NoraDriveStore.saveJson(DRIVE_SIG_FILE, map);
        remoteSynced = true;
      }
    } catch (saveErr) {
      console.warn('[NoraSignature] Guardado local OK; sincronización remota diferida:', saveErr);
    }

    return { record: record, remoteSynced: remoteSynced };
  }

  global.NoraSignature = {
    computeUserUniqueIdSync: computeUserUniqueIdSync,
    computeUserUniqueId: computeUserUniqueId,
    buildQrPayload: buildQrPayload,
    QR: QR,
    trimTransparentCanvas: trimTransparentCanvas,
    processUploadedSignatureFile: processUploadedSignatureFile,
    renderCompositeStampCanvas: renderCompositeStampCanvas,
    readLocalSignature: readLocalSignature,
    loadUserSignature: loadUserSignature,
    saveUserSignature: saveUserSignature
  };
})(typeof window !== 'undefined' ? window : globalThis);
