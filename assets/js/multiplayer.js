/*!
 * 郓城校园 v9 · 在线同游（公共匿名演示）
 * 自包含 IIFE：默认不连接；点击“在线”或显式 ?online=1 才接入。
 * 所有访客文本只通过 textContent / Canvas 绘制，绝不拼进 innerHTML。
 */
(function () {
  'use strict';
  if (window.__campusMultiplayer && window.__campusMultiplayer.version) return;

  const THREE = window.THREE;
  const BASE = 'https://ycyz-campus-mp-default-rtdb.asia-southeast1.firebasedatabase.app/yungaoCampusV9/room';
  const PLAYERS_PATH = BASE + '/players/';
  const CHAT_PATH = BASE + '/chat/';
  const PL = Object.freeze({ minX: -126, maxX: 126, minZ: -204, maxZ: 220 });
  const ALT_MAX = 78;
  const PITCH_MAX = 1.2;
  const NAME_MAX = 12;
  const CHAT_MAX = 160;
  const PLAYER_TTL = 18000;
  const CHAT_TTL = 60000;
  const HEARTBEAT_MS = 2200;
  const HEARTBEAT_HIDDEN_MS = 8000;
  const POLL_FALLBACK_MS = 1200;
  const POLL_SAFETY_MS = 5000;
  const SSE_MIN_GAP_MS = 320;
  const MAX_PLAYERS = 200;
  const MAX_MESSAGES = 300;
  const MAX_DISPLAY_MESSAGES = 80;
  const MAX_ROSTER = 24;
  const MAX_REMOTE_AVATARS = 24;
  const REQUEST_TIMEOUT_MS = 7500;
  const CHAT_TIMEOUT_MS = 8500;
  const ID_RE = /^[a-z0-9][a-z0-9_-]{7,39}$/;
  const EPOCH_MIN = 946684800000;
  const EPOCH_MAX = 4102444800000;
  const COLOR_KEYS = Object.freeze(['teal', 'coral', 'blue', 'amber', 'violet']);
  const COLORS = Object.freeze({
    teal: { shirt: 0x2e8178, pants: 0x263f52, accent: 0xf0d59e, css: '#2e8178', label: '松绿' },
    coral: { shirt: 0xc06f5b, pants: 0x3a3c55, accent: 0xf6dfb5, css: '#c06f5b', label: '陶红' },
    blue: { shirt: 0x4f7eae, pants: 0x263853, accent: 0xead69c, css: '#4f7eae', label: '靛青' },
    amber: { shirt: 0xc99a50, pants: 0x394a4a, accent: 0xfff0c7, css: '#c99a50', label: '秋金' },
    violet: { shirt: 0x8464a0, pants: 0x2c3854, accent: 0xf3dbae, css: '#8464a0', label: '藤紫' }
  });
  const KEYS = Object.freeze({
    session: 'yungaoCampusV9.session',
    profile: 'yungaoCampusV9.profile'
  });
  const params = new URLSearchParams(location.search);
  const flagOn = (name) => {
    const v = params.get(name);
    return v === '1' || v === 'true';
  };
  const URL_DISABLED = flagOn('offline') || flagOn('noonline') || params.get('online') === '0' || params.get('online') === 'false';
  const AUTO_ON = !URL_DISABLED && flagOn('online');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  function randomHex(count) {
    const bytes = new Uint8Array(Math.ceil(count / 2));
    try {
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    } catch (_) {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out.slice(0, count);
  }
  function newSessionId() { return 's' + randomHex(16); }
  function newMessageId() { return 'm' + Date.now().toString(36) + randomHex(8); }
  function makeGuestName() { return '访客' + (100 + Math.floor(Math.random() * 900)); }
  function validSessionId(v) { return typeof v === 'string' && /^s[a-z0-9]{8,31}$/.test(v); }
  function validMessageId(v) { return typeof v === 'string' && /^m[a-z0-9]{8,39}$/.test(v); }
  function validColor(v) { return typeof v === 'string' && COLOR_KEYS.indexOf(v) !== -1; }
  function firstChar(s) {
    const cps = Array.from(typeof s === 'string' ? s : '');
    return cps.length ? cps[0] : '访';
  }
  function angleDelta(a, b) {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
  function normalizeYaw(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
    let a = v % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // ---- pure text / protocol validation -------------------------------------
  const NAME_STRICT_BAD = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  const NAME_OWN_BAD = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200b-\u200f\u2060\ufeff]/g;
  const CHAT_STRICT_BAD = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  const CHAT_OWN_BAD = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200b-\u200f\u2060\ufeff]/g;
  function normalizeName(raw, opts) {
    opts = opts || {};
    if (typeof raw !== 'string') return '';
    if (opts.strict) {
      if (raw.length > 96 || NAME_STRICT_BAD.test(raw)) return '';
      const s = raw.replace(/\s+/g, ' ').trim();
      if (!s || Array.from(s).length > NAME_MAX) return '';
      return s;
    }
    const s = raw.replace(NAME_OWN_BAD, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, NAME_MAX).join('').trim();
  }
  function normalizeChat(raw, opts) {
    opts = opts || {};
    if (typeof raw !== 'string') return '';
    if (opts.strict) {
      if (raw.length > 1024 || CHAT_STRICT_BAD.test(raw)) return '';
      const s = raw.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      const cps = Array.from(s);
      if (!cps.length || cps.length > CHAT_MAX) return '';
      return cps.join('');
    }
    const s = raw
      .replace(/\r\n?/g, '\n')
      .replace(CHAT_OWN_BAD, '')
      .replace(/\t/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return Array.from(s).slice(0, CHAT_MAX).join('').trim();
  }
  function finiteIn(v, a, b) { return typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b; }
  function validTs(v) { return finiteIn(v, EPOCH_MIN, EPOCH_MAX); }
  function validatePlayer(id, raw) {
    if (typeof id !== 'string' || !ID_RE.test(id) || !isObj(raw)) return null;
    const n = normalizeName(raw.n, { strict: true });
    if (!n) return null;
    if (!finiteIn(raw.x, PL.minX, PL.maxX) || !finiteIn(raw.z, PL.minZ, PL.maxZ)) return null;
    if (!finiteIn(raw.y, 0, ALT_MAX) || !finiteIn(raw.pitch, -PITCH_MAX, PITCH_MAX)) return null;
    if (typeof raw.yaw !== 'number' || !Number.isFinite(raw.yaw) || Math.abs(raw.yaw) > 1e6) return null;
    if (!validColor(raw.c) || !validTs(raw.ts)) return null;
    return Object.freeze({
      id, n, c: raw.c,
      x: raw.x, y: raw.y, z: raw.z,
      yaw: normalizeYaw(raw.yaw), pitch: raw.pitch, ts: raw.ts
    });
  }
  function validateMessage(sid, mid, raw) {
    if (typeof sid !== 'string' || !ID_RE.test(sid) || typeof mid !== 'string' || !ID_RE.test(mid) || !isObj(raw)) return null;
    const n = normalizeName(raw.n, { strict: true });
    const m = normalizeChat(raw.m, { strict: true });
    if (!n || !m || !validColor(raw.c) || !validTs(raw.ts)) return null;
    return Object.freeze({ key: sid + ':' + mid, mid, sid, n, c: raw.c, m, ts: raw.ts });
  }

  // ---- SSE parser (pure, chunk-safe, CRLF / comments / multi-line data) -----
  function createSSEParser(onEvent) {
    let buf = '';
    let eventName = 'message';
    let data = [];
    let lastId = null;
    let atStart = true;
    function dispatch() {
      if (!data.length) { eventName = 'message'; return; }
      const payload = data.join('\n');
      const ev = eventName || 'message';
      eventName = 'message';
      data = [];
      try { onEvent({ event: ev, data: payload, id: lastId }); } catch (_) {}
    }
    function line(l) {
      if (l === '') { dispatch(); return; }
      if (l.charAt(0) === ':') return;
      const i = l.indexOf(':');
      let field, value;
      if (i < 0) { field = l; value = ''; }
      else { field = l.slice(0, i); value = l.slice(i + 1); if (value.charAt(0) === ' ') value = value.slice(1); }
      if (field === 'event') eventName = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id') lastId = value;
    }
    return {
      push(chunk) {
        if (typeof chunk !== 'string' || !chunk) return;
        buf += chunk;
        if (atStart && buf.length) {
          if (buf.charCodeAt(0) === 0xfeff) buf = buf.slice(1);
          atStart = false;
        }
        while (buf.length) {
          let i = -1;
          for (let k = 0; k < buf.length; k++) {
            const ch = buf.charCodeAt(k);
            if (ch === 10 || ch === 13) { i = k; break; }
          }
          if (i < 0) break;
          const ch = buf.charCodeAt(i);
          if (ch === 13 && i === buf.length - 1) break; // lone CR may be half of CRLF
          let step = 1;
          if (ch === 13 && buf.charCodeAt(i + 1) === 10) step = 2;
          const l = buf.slice(0, i);
          buf = buf.slice(i + step);
          line(l);
        }
      },
      flush() {
        if (buf.length) {
          line(buf.charCodeAt(buf.length - 1) === 13 ? buf.slice(0, -1) : buf);
          buf = '';
        }
        if (data.length) dispatch();
        eventName = 'message';
      }
    };
  }

  // ---- small storage helpers (all failure tolerant) -------------------------
  function storeGet(kind, key) {
    try { return window[kind].getItem(key); } catch (_) { return null; }
  }
  function storeSet(kind, key, value) {
    try { window[kind].setItem(key, value); return true; } catch (_) { return false; }
  }

  const sessionId = (function () {
    let id = storeGet('sessionStorage', KEYS.session);
    if (!validSessionId(id)) {
      id = newSessionId();
      storeSet('sessionStorage', KEYS.session, id);
    }
    return id;
  })();
  function loadProfile() {
    let saved = null;
    try { saved = JSON.parse(storeGet('localStorage', KEYS.profile) || 'null'); } catch (_) {}
    const name = saved && typeof saved === 'object' ? normalizeName(saved.name) : '';
    const color = saved && typeof saved === 'object' && validColor(saved.color)
      ? saved.color
      : COLOR_KEYS[(parseInt(sessionId.slice(1, 5), 16) || 0) % COLOR_KEYS.length];
    return { name: name || makeGuestName(), color };
  }
  const state = {
    mode: URL_DISABLED ? 'disabled' : 'idle',
    active: false,
    sseConnected: false,
    players: new Map(),
    chats: new Map(),
    profile: loadProfile(),
    serverOffset: 0,
    sending: false,
    draftAttempt: null,
    chatError: '',
    lastReconcileStart: 0,
    lastReconcileOkAt: 0,
    lastPublishOkAt: 0,
    publishFailures: 0,
    sseFailures: 0,
    sseEventCount: 0, sseLastEventAt: 0, sseOpenCount: 0, sseLastOpenAt: 0,
    reconcileCount: 0, reconcileFailCount: 0
  };

  // ---- DOM references & UI state -------------------------------------------
  const $ = (id) => document.getElementById(id);
  const ui = {
    panel: $('onlinePanel'), scrim: $('onlineScrim'), trigger: $('onlineBtn'), badge: $('onlineBadge'),
    close: $('onlineClose'), status: $('onlineStatus'), statusText: $('onlineStatusText'), count: $('onlineCount'),
    name: $('onlineName'), swatches: Array.from(document.querySelectorAll('.online-swatch')),
    roster: $('onlineRoster'), rosterHint: $('onlineRosterHint'),
    messages: $('onlineMessages'), empty: $('onlineEmpty'),
    composer: $('onlineComposer'), input: $('onlineInput'), send: $('onlineSend'), sendLabel: $('onlineSendLabel'),
    draftCount: $('onlineDraftCount'), formError: $('onlineFormError'),
    connect: $('onlineConnect'), disconnect: $('onlineDisconnect')
  };
  const uiState = {
    open: false, composing: false, returnFocus: null,
    msgNodes: new Map(), rosterSig: '', statusSig: '', triggerSig: '',
    lastChromeCheck: 0, lastPruneAt: 0
  };
  if (ui.trigger) ui.trigger.hidden = true;
  if (ui.name) ui.name.value = state.profile.name;
  syncSwatches();

  function syncSwatches() {
    for (const b of ui.swatches) {
      const on = b.dataset.color === state.profile.color;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  function persistProfile() {
    storeSet('localStorage', KEYS.profile, JSON.stringify({ name: state.profile.name, color: state.profile.color }));
  }
  function readProfileFromUI(allowGenerate) {
    const prev = state.profile.name + '|' + state.profile.color;
    let raw = ui.name ? ui.name.value : state.profile.name;
    let name = normalizeName(raw == null ? '' : String(raw));
    if (!name && allowGenerate) name = makeGuestName();
    if (name) state.profile.name = name;
    if (ui.name && ui.name.value !== state.profile.name) ui.name.value = state.profile.name;
    const changed = prev !== state.profile.name + '|' + state.profile.color;
    if (changed) persistProfile();
    return changed;
  }

  // ---- remote low-poly classmates (pooled; own geos/materials disposed) -----
  function createRemoteLayer(scene) {
    if (!THREE || !scene) return null;
    const geos = [], mats = [], nameTextures = [];
    const addGeo = (g) => { geos.push(g); return g; };
    const box = addGeo(new THREE.BoxGeometry(1, 1, 1));
    const headGeo = addGeo(new THREE.SphereGeometry(0.205, 12, 9));
    const hairGeo = addGeo(new THREE.SphereGeometry(0.218, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56));
    const armGeo = addGeo(new THREE.CapsuleGeometry(0.075, 0.38, 3, 6));
    const legGeo = addGeo(new THREE.CapsuleGeometry(0.105, 0.50, 3, 6));
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd3a07b, roughness: 0.84 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x222722, roughness: 0.92 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf3eee2, roughness: 0.74 });
    const soleMat = new THREE.MeshStandardMaterial({ color: 0x263a38, roughness: 0.82 });
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x304642, roughness: 0.84 });
    mats.push(skinMat, hairMat, shoeMat, soleMat, bagMat);
    const palette = {};
    for (const key of COLOR_KEYS) {
      const pal = COLORS[key];
      palette[key] = {
        shirt: new THREE.MeshStandardMaterial({ color: pal.shirt, roughness: 0.82 }),
        pants: new THREE.MeshStandardMaterial({ color: pal.pants, roughness: 0.87 }),
        accent: new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.73 })
      };
      mats.push(palette[key].shirt, palette[key].pants, palette[key].accent);
    }
    const slots = new Map();
    const free = [];
    let disposed = false;

    function colorMats(c) { return palette[validColor(c) ? c : 'teal']; }
    function makeMesh(geo, mat, x, y, z, sx, sy, sz) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x || 0, y || 0, z || 0);
      if (sx !== undefined) m.scale.set(sx, sy, sz);
      m.castShadow = true;
      m.receiveShadow = false;
      return m;
    }
    function roundPath(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    function drawTag(slot, name) {
      const canvas = slot.tagCanvas;
      const ctx = slot.tagCtx;
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      roundPath(ctx, 8, 8, W - 16, H - 16, 34);
      ctx.fillStyle = 'rgba(6,27,22,.86)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(239,207,141,.9)';
      ctx.stroke();
      const cps = Array.from(name);
      let lines;
      if (cps.length <= 8) lines = [name];
      else {
        const cut = Math.ceil(cps.length / 2);
        lines = [cps.slice(0, cut).join(''), cps.slice(cut).join('')];
      }
      let size = lines.length > 1 ? 40 : 46;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let tries = 0; tries < 8; tries++) {
        ctx.font = '700 ' + size + 'px "Microsoft YaHei UI","PingFang SC","Noto Sans SC",sans-serif';
        if (lines.every((l) => ctx.measureText(l).width <= W - 66)) break;
        size -= 3;
      }
      ctx.fillStyle = '#fff7e7';
      if (lines.length === 1) ctx.fillText(lines[0], W / 2, H / 2 + 2);
      else {
        ctx.fillText(lines[0], W / 2, H * 0.34);
        ctx.fillText(lines[1], W / 2, H * 0.68);
      }
      slot.tagTexture.needsUpdate = true;
    }
    function makeSlot() {
      const root = new THREE.Group();
      root.name = 'online-remote-avatar';
      root.visible = false;
      const body = new THREE.Group();
      root.add(body);
      const torso = makeMesh(box, palette.teal.shirt, 0, 1.16, 0, 0.48, 0.58, 0.27);
      const hips = makeMesh(box, palette.teal.pants, 0, 0.875, 0, 0.46, 0.16, 0.25);
      const collar = makeMesh(box, palette.teal.accent, 0, 1.42, 0.005, 0.34, 0.075, 0.30);
      const pocket = makeMesh(box, palette.teal.accent, 0.12, 1.29, 0.143, 0.11, 0.11, 0.016);
      const pack = makeMesh(box, bagMat, 0, 1.18, -0.205, 0.32, 0.39, 0.15);
      const packPocket = makeMesh(box, shoeMat, 0, 1.10, -0.285, 0.23, 0.15, 0.026);
      const head = makeMesh(headGeo, skinMat, 0, 1.645, 0.008);
      const hair = makeMesh(hairGeo, hairMat, 0, 1.672, -0.012);
      hair.rotation.x = -0.13;
      const eyeGeo = addGeo(new THREE.SphereGeometry(0.022, 6, 4));
      const eyeL = makeMesh(eyeGeo, hairMat, -0.073, 1.655, 0.193);
      const eyeR = makeMesh(eyeGeo, hairMat, 0.073, 1.655, 0.193);
      body.add(torso, hips, collar, pocket, pack, packPocket, head, hair, eyeL, eyeR);
      const armL = new THREE.Group();
      armL.position.set(-0.305, 1.38, 0);
      const armLMesh = makeMesh(armGeo, palette.teal.shirt, 0, -0.24, 0);
      armL.add(armLMesh);
      const armR = new THREE.Group();
      armR.position.set(0.305, 1.38, 0);
      const armRMesh = makeMesh(armGeo, palette.teal.shirt, 0, -0.24, 0);
      armR.add(armRMesh);
      const legL = new THREE.Group();
      legL.position.set(-0.11, 0.86, 0);
      const legLMesh = makeMesh(legGeo, palette.teal.pants, 0, -0.36, 0);
      const shoeL = makeMesh(box, shoeMat, 0, -0.79, 0.065, 0.205, 0.125, 0.32);
      const soleL = makeMesh(box, soleMat, 0, -0.846, 0.065, 0.21, 0.035, 0.325);
      legL.add(legLMesh, shoeL, soleL);
      const legR = new THREE.Group();
      legR.position.set(0.11, 0.86, 0);
      const legRMesh = makeMesh(legGeo, palette.teal.pants, 0, -0.36, 0);
      const shoeR = makeMesh(box, shoeMat, 0, -0.79, 0.065, 0.205, 0.125, 0.32);
      const soleR = makeMesh(box, soleMat, 0, -0.846, 0.065, 0.21, 0.035, 0.325);
      legR.add(legRMesh, shoeR, soleR);
      root.add(armL, armR, legL, legR);
      const tagCanvas = document.createElement('canvas');
      tagCanvas.width = 512; tagCanvas.height = 144;
      const tagCtx = tagCanvas.getContext('2d');
      const tagTexture = new THREE.CanvasTexture(tagCanvas);
      tagTexture.colorSpace = THREE.SRGBColorSpace;
      tagTexture.minFilter = THREE.LinearFilter;
      tagTexture.magFilter = THREE.LinearFilter;
      tagTexture.generateMipmaps = false;
      nameTextures.push(tagTexture);
      const tagMat = new THREE.SpriteMaterial({ map: tagTexture, transparent: true, depthWrite: false, toneMapped: false });
      mats.push(tagMat);
      const tag = new THREE.Sprite(tagMat);
      tag.scale.set(2.0, 2.0 * 144 / 512, 1);
      tag.position.set(0, 2.26, 0);
      tag.renderOrder = 8;
      root.add(tag);
      return {
        root, body, torso, hips, collar, pocket, pack, packPocket, armL, armR, legL, legR, armLMesh, armRMesh, legLMesh, legRMesh,
        tag, tagCanvas, tagCtx, tagTexture, tagMat,
        owner: null, name: '', color: '', tx: 0, ty: 0, tz: 0, x: 0, y: 0, z: 0,
        yaw: Math.PI, targetYaw: Math.PI, phase: 0, amp: 0, init: false, moveSpeed: 0
      };
    }
    function paintSlot(slot, color) {
      const p = colorMats(color);
      slot.torso.material = p.shirt; slot.armLMesh.material = p.shirt; slot.armRMesh.material = p.shirt;
      slot.hips.material = p.pants; slot.legLMesh.material = p.pants; slot.legRMesh.material = p.pants;
      slot.collar.material = p.accent; slot.pocket.material = p.accent;
    }
    function acquire(rec) {
      let slot = free.pop();
      if (!slot) {
        if (slots.size >= MAX_REMOTE_AVATARS) return null;
        slot = makeSlot();
      }
      slot.owner = rec.id;
      slot.name = rec.n; slot.color = rec.c;
      slot.init = false; slot.phase = 0; slot.amp = 0; slot.moveSpeed = 0;
      paintSlot(slot, rec.c);
      drawTag(slot, rec.n);
      slot.root.visible = true;
      scene.add(slot.root);
      slots.set(rec.id, slot);
      return slot;
    }
    function release(id) {
      const slot = slots.get(id);
      if (!slot) return;
      slots.delete(id);
      slot.owner = null;
      slot.root.visible = false;
      scene.remove(slot.root);
      free.push(slot);
    }
    function findSlot(rec, now) {
      let slot = slots.get(rec.id);
      if (!slot) {
        if (slots.size >= MAX_REMOTE_AVATARS) return null;
        slot = acquire(rec);
        if (!slot) return null;
      }
      if (slot.name !== rec.n) { slot.name = rec.n; drawTag(slot, rec.n); }
      if (slot.color !== rec.c) { slot.color = rec.c; paintSlot(slot, rec.c); }
      if (!slot.init) {
        slot.tx = slot.x = rec.x; slot.ty = slot.y = rec.y; slot.tz = slot.z = rec.z;
        slot.targetYaw = rec.yaw;
        slot.init = true;
        slot.root.position.set(rec.x, rec.y, rec.z);
        slot.root.rotation.y = rec.yaw;
        slot.yaw = rec.yaw;
        return slot;
      }
      const nx = rec.x, ny = rec.y, nz = rec.z;
      const movedX = nx - slot.tx, movedZ = nz - slot.tz;
      const jump = Math.hypot(nx - slot.tx, nz - slot.tz, ny - slot.ty);
      const posChanged = Math.abs(movedX) > 0.004 || Math.abs(movedZ) > 0.004 || Math.abs(ny - slot.ty) > 0.004;
      if (posChanged) {
        if (jump > 24) {
          slot.x = nx; slot.y = ny; slot.z = nz;
          slot.root.position.set(nx, ny, nz);
        }
        const horizontal = Math.hypot(movedX, movedZ);
        if (horizontal > 0.03) slot.targetYaw = Math.atan2(movedX, movedZ);
        slot.tx = nx; slot.ty = ny; slot.tz = nz;
      }
      return slot;
    }
    function setVisible(v) {
      for (const slot of slots.values()) slot.root.visible = !!v;
    }
    function update(records, visible, dt, now) {
      if (disposed) return;
      const wanted = [];
      for (const rec of records) {
        if (rec.id === sessionId) continue;
        wanted.push(rec);
      }
      wanted.sort((a, b) => (b.ts || 0) - (a.ts || 0));
      const wantedIds = new Set(wanted.map((r) => r.id));
      for (const id of Array.from(slots.keys())) if (!wantedIds.has(id)) release(id);
      if (visible) {
        for (const rec of wanted) {
          const slot = findSlot(rec, now);
          if (!slot) continue;
          slot.root.visible = true;
          const k = 1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 11);
          const px = slot.root.position.x, pz = slot.root.position.z, py = slot.root.position.y;
          slot.root.position.x += (slot.tx - px) * k;
          slot.root.position.y += (slot.ty - py) * k;
          slot.root.position.z += (slot.tz - pz) * k;
          const yd = angleDelta(slot.targetYaw, slot.yaw);
          slot.yaw += yd * (1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 12));
          slot.root.rotation.y = slot.yaw;
          const remain = Math.hypot(slot.tx - slot.root.position.x, slot.tz - slot.root.position.z);
          const targetAmp = remain > 0.06 ? 1 : 0;
          slot.amp += (targetAmp - slot.amp) * (1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 9));
          if (targetAmp) slot.phase += dt * (5.2 + Math.min(3.4, remain * 2.1));
          const swing = Math.sin(slot.phase) * 0.62 * slot.amp;
          const armSwing = Math.sin(slot.phase) * 0.46 * slot.amp;
          const lk = 1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 12);
          slot.legL.rotation.x += (swing - slot.legL.rotation.x) * lk;
          slot.legR.rotation.x += (-swing - slot.legR.rotation.x) * lk;
          slot.armL.rotation.x += (-armSwing - slot.armL.rotation.x) * lk;
          slot.armR.rotation.x += (armSwing - slot.armR.rotation.x) * lk;
          slot.armL.rotation.z = 0.06;
          slot.armR.rotation.z = -0.06;
          const idle = Math.sin(now * 0.0021 + (slot.owner ? slot.owner.charCodeAt(1) || 0 : 0)) * 0.007;
          slot.body.position.y = Math.abs(Math.sin(slot.phase * 2)) * 0.026 * slot.amp + idle * (1 - slot.amp);
          slot.root.visible = true;
        }
      } else {
        for (const slot of slots.values()) slot.root.visible = false;
      }
    }
    function disposeAll() {
      for (const slot of Array.from(slots.values())) release(slot.owner);
      for (const id of Array.from(slots.keys())) release(id);
      disposed = true;
      for (const s of free) { if (s.tagCtx) { try { s.tagCtx.clearRect(0, 0, s.tagCanvas.width, s.tagCanvas.height); } catch (_) {} } }
      free.length = 0;
      for (const g of geos) { try { g.dispose(); } catch (_) {} }
      for (const m of mats) { try { m.dispose(); } catch (_) {} }
      for (const t of nameTextures) { try { t.dispose(); } catch (_) {} }
      geos.length = 0; mats.length = 0; nameTextures.length = 0;
    }
    return { update, setVisible, disposeAll, get count() { return slots.size; } };
  }
  let remoteLayer = null;
  function ensureRemoteLayer() {
    if (remoteLayer) return remoteLayer;
    const c = window.__campus;
    if (!c || !c.scene || !THREE) return null;
    remoteLayer = createRemoteLayer(c.scene);
    return remoteLayer;
  }

  // ---- networking -----------------------------------------------------------
  let active = false;
  let netEpoch = 0;
  let desiredOnline = false;
  let heartbeatTimer = 0, reconcileTimer = 0, reconcileDue = 0, sseRetryTimer = 0;
  let heartbeatInFlight = false, heartbeatQueued = false;
  let reconcileInFlight = false, wantReconcile = false;
  let sseConnected = false;
  let lastPublishStartedAt = 0, lastOwnPublishLocal = 0, lastImmediateAt = 0;
  let lastOrphanCleanupAt = 0;
  const activeRequests = new Set();
  const net = { sseController: null, cleanupPromise: null };
  let app = null, player = null;

  function armReconcile(delay) {
    if (!active || document.hidden) return;
    const at = Date.now() + Math.max(0, delay || 0);
    if (reconcileTimer && reconcileDue <= at) return;
    if (reconcileTimer) { clearTimeout(reconcileTimer); reconcileTimer = 0; }
    reconcileDue = at;
    reconcileTimer = setTimeout(() => {
      reconcileTimer = 0; reconcileDue = 0;
      runReconcile();
    }, Math.max(5, at - Date.now()));
  }
  function kickHeartbeat(delay) {
    if (!active) return;
    if (heartbeatTimer) { clearTimeout(heartbeatTimer); heartbeatTimer = 0; }
    heartbeatTimer = setTimeout(runHeartbeat, Math.max(0, delay || 0));
  }
  function armSSE(delay) {
    if (!active || document.hidden || net.sseController) return;
    if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = 0; }
    sseRetryTimer = setTimeout(() => { sseRetryTimer = 0; runSSE(netEpoch); }, Math.max(10, delay || 0));
  }
  function clearNetTimers() {
    if (heartbeatTimer) { clearTimeout(heartbeatTimer); heartbeatTimer = 0; }
    if (reconcileTimer) { clearTimeout(reconcileTimer); reconcileTimer = 0; }
    if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = 0; }
    reconcileDue = 0;
  }
  function abortAllRequests() {
    for (const ctl of Array.from(activeRequests)) { try { ctl.abort(); } catch (_) {} }
  }
  async function requestJson(url, opts) {
    opts = opts || {};
    const ctl = new AbortController();
    activeRequests.add(ctl);
    let timer = 0;
    const timerMs = opts.timeout || REQUEST_TIMEOUT_MS;
    timer = setTimeout(() => { try { ctl.abort(); } catch (_) {} }, timerMs);
    try {
      const init = { method: opts.method || 'GET', signal: ctl.signal, cache: 'no-store', credentials: 'omit' };
      if (opts.keepalive) init.keepalive = true;
      if (opts.body !== undefined) {
        init.body = JSON.stringify(opts.body);
        init.headers = { 'Content-Type': 'application/json' };
      }
      const res = await fetch(url, init);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (opts.noBody) return null;
      const text = await res.text();
      if (!text) return null;
      try { return JSON.parse(text); } catch (_) { return null; }
    } finally {
      clearTimeout(timer);
      activeRequests.delete(ctl);
    }
  }
  function readOwnPose() {
    const p = player || (window.__campus && window.__campus.player) || null;
    const prev = state.lastPublished || { x: 39.8, y: 0, z: 183.2, yaw: 0, pitch: -0.035 };
    const pick = (v, lo, hi, fb) => finiteIn(v, lo, hi) ? v : fb;
    return {
      x: clamp(pick(p && p.x, PL.minX, PL.maxX, prev.x), PL.minX, PL.maxX),
      y: clamp(pick(p && p.y, 0, ALT_MAX, prev.y), 0, ALT_MAX),
      z: clamp(pick(p && p.z, PL.minZ, PL.maxZ, prev.z), PL.minZ, PL.maxZ),
      yaw: normalizeYaw(pick(p && p.yaw, -1e6, 1e6, prev.yaw)),
      pitch: clamp(pick(p && p.pitch, -PITCH_MAX, PITCH_MAX, prev.pitch), -PITCH_MAX, PITCH_MAX)
    };
  }
  function buildOwnPayload() {
    const pose = readOwnPose();
    return {
      n: normalizeName(state.profile.name) || '访客',
      c: validColor(state.profile.color) ? state.profile.color : 'teal',
      x: Math.round(pose.x * 1000) / 1000,
      y: Math.round(pose.y * 1000) / 1000,
      z: Math.round(pose.z * 1000) / 1000,
      yaw: Math.round(pose.yaw * 10000) / 10000,
      pitch: Math.round(pose.pitch * 1000) / 1000,
      ts: { '.sv': 'timestamp' }
    };
  }
  function optimisticOwn(now) {
    const pose = readOwnPose();
    return {
      id: sessionId, n: normalizeName(state.profile.name) || '访客', c: state.profile.color || 'teal',
      x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch,
      ts: now + (Number.isFinite(state.serverOffset) ? state.serverOffset : 0), seenAt: now, optimistic: true
    };
  }
  function replaceOwn(map, own) {
    const next = new Map(map);
    next.set(sessionId, own);
    state.players = next;
  }
  function markOnline() {
    if (!active) return;
    if (state.mode !== 'online') { state.mode = 'online'; renderUI(); }
    else renderStatus();
  }
  function markTrouble() {
    if (!active) return;
    if (state.mode !== 'retrying') { state.mode = 'retrying'; renderUI(); }
    else renderStatus();
  }
  async function runHeartbeat() {
    heartbeatTimer = 0;
    if (!active) return;
    if (heartbeatInFlight) { heartbeatQueued = true; return; }
    heartbeatInFlight = true;
    heartbeatQueued = false;
    const epoch = netEpoch;
    const payload = buildOwnPayload();
    const localAt = Date.now();
    lastPublishStartedAt = localAt;
    lastOwnPublishLocal = localAt;
    let ok = false;
    try {
      await requestJson(PLAYERS_PATH + sessionId + '.json', { method: 'PUT', body: payload, timeout: 6500 });
      if (!active || epoch !== netEpoch) return;
      ok = true;
      state.publishFailures = 0;
      state.lastPublishOkAt = Date.now();
      state.lastPublished = { x: payload.x, y: payload.y, z: payload.z, yaw: payload.yaw, pitch: payload.pitch, n: payload.n, c: payload.c };
      const own = optimisticOwn(Date.now());
      own.ts = own.ts; own.seenAt = Date.now();
      replaceOwn(state.players, own);
      markOnline();
      renderUI();
    } catch (err) {
      if (!active || epoch !== netEpoch) return;
      state.publishFailures = Math.min(9, state.publishFailures + 1);
      if (!document.hidden) markTrouble();
      renderUI();
    } finally {
      if (epoch === netEpoch) {
        heartbeatInFlight = false;
        if (active) {
          let delay;
          if (document.hidden) delay = HEARTBEAT_HIDDEN_MS;
          else if (!ok) delay = Math.min(9000, HEARTBEAT_MS * Math.pow(2, Math.min(state.publishFailures, 2)));
          else if (heartbeatQueued) delay = 45;
          else delay = HEARTBEAT_MS;
          heartbeatQueued = false;
          kickHeartbeat(delay);
        }
      }
    }
  }
  async function runReconcile() {
    if (!active || document.hidden) return;
    if (reconcileInFlight) { wantReconcile = true; return; }
    reconcileInFlight = true;
    state.reconcileCount++;
    const epoch = netEpoch;
    const started = Date.now();
    state.lastReconcileStart = started;
    let ok = false;
    try {
      const data = await requestJson(BASE + '.json', { timeout: 7000 });
      if (!active || epoch !== netEpoch) return;
      applySnapshot(data, Date.now());
      ok = true;
      state.lastReconcileOkAt = Date.now();
      markOnline();
    } catch (err) {
      if (!active || epoch !== netEpoch) return;
      state.reconcileFailCount++;
      if (!document.hidden) markTrouble();
    } finally {
      if (epoch === netEpoch) {
        reconcileInFlight = false;
        if (active && !document.hidden) {
          if (wantReconcile) {
            wantReconcile = false;
            armReconcile(Math.max(0, state.lastReconcileStart + SSE_MIN_GAP_MS - Date.now()));
          } else {
            armReconcile(ok ? (sseConnected ? POLL_SAFETY_MS : POLL_FALLBACK_MS) : POLL_FALLBACK_MS);
          }
        } else wantReconcile = false;
      }
    }
  }
  function applySnapshot(data, now) {
    if (data !== null && !isObj(data)) throw new Error('bad snapshot');
    const root = data === null ? {} : data;
    if (has(root, 'players') && root.players !== null && !isObj(root.players)) throw new Error('bad players');
    if (has(root, 'chat') && root.chat !== null && !isObj(root.chat)) throw new Error('bad chat');
    const offset = state.serverOffset;
    const serverNow = now + (Number.isFinite(offset) ? offset : 0);
    const playersRaw = isObj(root.players) ? root.players : {};
    const chatRaw = isObj(root.chat) ? root.chat : {};

    if (isObj(playersRaw) && isObj(playersRaw[sessionId]) && validTs(playersRaw[sessionId].ts) && lastOwnPublishLocal > 0) {
      const sample = playersRaw[sessionId].ts - lastOwnPublishLocal;
      if (Math.abs(sample) < 3600000) state.serverOffset = state.serverOffset ? state.serverOffset * 0.7 + sample * 0.3 : sample;
    }
    const sNow2 = now + state.serverOffset;

    const nextPlayers = new Map();
    const pkeys = Object.keys(playersRaw).slice(0, MAX_PLAYERS);
    for (const id of pkeys) {
      if (!has(playersRaw, id)) continue;
      const rec = validatePlayer(id, playersRaw[id]);
      if (!rec) continue;
      if (sNow2 - rec.ts > PLAYER_TTL + 2500 || rec.ts - sNow2 > 120000) continue;
      nextPlayers.set(id, { ...rec, seenAt: now, optimistic: false });
    }
    const ownPrev = state.players.get(sessionId);
    if (active && !nextPlayers.has(sessionId) && ownPrev && now - ownPrev.seenAt < PLAYER_TTL + 2500) {
      nextPlayers.set(sessionId, ownPrev);
    }

    const nextChats = new Map();
    const sids = Object.keys(chatRaw).slice(0, 100);
    for (const sid of sids) {
      if (!has(chatRaw, sid) || !isObj(chatRaw[sid])) continue;
      const bucket = chatRaw[sid];
      const mids = Object.keys(bucket).slice(0, MAX_MESSAGES);
      for (const mid of mids) {
        if (!has(bucket, mid)) continue;
        const rec = validateMessage(sid, mid, bucket[mid]);
        if (!rec) continue;
        if (sNow2 - rec.ts > CHAT_TTL + 1500 || rec.ts - sNow2 > 120000) continue;
        nextChats.set(rec.key, { ...rec, seenAt: now, optimistic: false });
      }
    }
    for (const [key, rec] of state.chats) {
      if (!nextChats.has(key) && rec.optimistic && now < (rec.optimisticUntil || 0)) nextChats.set(key, rec);
    }
    state.players = nextPlayers;
    state.chats = nextChats;
    renderUI();
  }
  function handleSSEEvent(ev) {
    if (!active || document.hidden) return;
    if (ev.event === 'keep-alive') return;
    let parsed;
    try { parsed = JSON.parse(ev.data); } catch (_) { return; }
    if (parsed === null) return;
    state.sseEventCount++;
    state.sseLastEventAt = Date.now();
    notifyServerActivity();
  }
  function notifyServerActivity() {
    if (!active || document.hidden) return;
    if (reconcileInFlight) { wantReconcile = true; return; }
    const delay = Math.max(0, state.lastReconcileStart + SSE_MIN_GAP_MS - Date.now());
    armReconcile(delay);
  }
  async function runSSE(epoch) {
    if (!active || document.hidden || net.sseController) return;
    if (epoch !== netEpoch) return;
    const ctl = new AbortController();
    net.sseController = ctl;
    let failed = false;
    try {
      const res = await fetch(BASE + '.json', {
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
        cache: 'no-store',
        credentials: 'omit',
        signal: ctl.signal
      });
      if (!res.ok || !res.body) throw new Error('SSE unavailable');
      if (!active || document.hidden || net.sseController !== ctl) { try { ctl.abort(); } catch (_) {} return; }
      sseConnected = true; state.sseConnected = true; state.sseFailures = 0;
      state.sseOpenCount++;
      state.sseLastOpenAt = Date.now();
      renderUI();
      notifyServerActivity();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSSEParser(handleSSEEvent);
      while (active && !document.hidden && net.sseController === ctl) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) parser.push(decoder.decode(value, { stream: true }));
      }
      if (active && !document.hidden && net.sseController === ctl) {
        try { parser.push(decoder.decode()); parser.flush(); } catch (_) {}
        failed = true;
      }
    } catch (err) {
      if (active && !document.hidden && net.sseController === ctl) failed = true;
    } finally {
      if (net.sseController === ctl) {
        net.sseController = null;
        try { ctl.abort(); } catch (_) {}
        if (sseConnected) { sseConnected = false; state.sseConnected = false; }
        if (failed && active && !document.hidden) {
          state.sseFailures = Math.min(8, state.sseFailures + 1);
          armReconcile(300);
          armSSE(Math.min(15000, 1200 * Math.pow(2, Math.min(state.sseFailures - 1, 4))));
        }
        renderStatus();
      }
    }
  }
  function pauseRealtime() {
    if (!active) return;
    if (reconcileTimer) { clearTimeout(reconcileTimer); reconcileTimer = 0; reconcileDue = 0; }
    if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = 0; }
    if (net.sseController) {
      const ctl = net.sseController;
      net.sseController = null;
      try { ctl.abort(); } catch (_) {}
    }
    sseConnected = false; state.sseConnected = false;
    kickHeartbeat(HEARTBEAT_HIDDEN_MS);
    renderStatus();
  }
  function resumeRealtime() {
    if (!active) return;
    kickHeartbeat(0);
    armReconcile(0);
    armSSE(0);
    renderStatus();
  }
  function cleanupOwn(keepalive) {
    const opts = { method: 'DELETE', timeout: keepalive ? 3500 : 4500, noBody: false };
    if (keepalive) opts.keepalive = true;
    return Promise.allSettled([
      requestJson(PLAYERS_PATH + sessionId + '.json', opts),
      requestJson(CHAT_PATH + sessionId + '.json', opts)
    ]);
  }
  function connect() {
    if (URL_DISABLED) return false;
    if (active) return true;
    readProfileFromUI(true);
    readOwnPose();
    active = true;
    desiredOnline = true;
    netEpoch++;
    state.mode = 'connecting';
    state.active = true;
    state.sseConnected = false;
    state.players = new Map();
    state.chats = new Map();
    state.sending = false;
    state.draftAttempt = null;
    state.chatError = '';
    state.lastReconcileStart = 0;
    state.lastReconcileOkAt = 0;
    state.lastPublishOkAt = 0;
    state.publishFailures = 0;
    state.sseFailures = 0;
    state.lastPublished = null;
    state.serverOffset = 0;
    heartbeatInFlight = false; heartbeatQueued = false;
    reconcileInFlight = false; wantReconcile = false;
    sseConnected = false;
    lastOwnPublishLocal = 0;
    const epoch = netEpoch;
    replaceOwn(state.players, optimisticOwn(Date.now()));
    renderUI();
    renderMessages();
    kickHeartbeat(0);
    armReconcile(20);
    armSSE(0);
    return true;
  }
  function disconnect(reason) {
    reason = reason || 'manual';
    if (reason === 'manual' || reason === 'leave') desiredOnline = false;
    const wasActive = active;
    if (!wasActive) {
      if (!URL_DISABLED && state.mode !== 'disabled') { state.mode = 'idle'; renderUI(); }
      return Promise.resolve();
    }
    const hadInFlight = heartbeatInFlight || reconcileInFlight || activeRequests.size > 0;
    netEpoch++;
    active = false;
    state.active = false;
    clearNetTimers();
    if (net.sseController) {
      const ctl = net.sseController;
      net.sseController = null;
      try { ctl.abort(); } catch (_) {}
    }
    abortAllRequests();
    sseConnected = false; state.sseConnected = false;
    heartbeatInFlight = false; heartbeatQueued = false;
    reconcileInFlight = false; wantReconcile = false;
    state.mode = URL_DISABLED ? 'disabled' : 'idle';
    state.players = new Map();
    state.chats = new Map();
    state.sending = false;
    state.draftAttempt = null;
    state.chatError = '';
    state.lastReconcileStart = 0;
    state.lastReconcileOkAt = 0;
    state.lastPublishOkAt = 0;
    state.publishFailures = 0;
    state.sseFailures = 0;
    state.lastPublished = null;
    state.serverOffset = 0;
    if (remoteLayer) { try { remoteLayer.disposeAll(); } catch (_) {} remoteLayer = null; }
    renderUI();
    renderMessages();
    if (uiState.open) {
      try { (ui.connect && !ui.connect.hidden ? ui.connect : ui.close).focus({ preventScroll: true }); } catch (_) {}
    }
    const pageLeaving = reason === 'pagehide';
    const cleanup = (async () => {
      if (!pageLeaving && hadInFlight) await sleep(70);
      try { await cleanupOwn(pageLeaving); } catch (_) {}
    })();
    net.cleanupPromise = cleanup;
    cleanup.catch(() => {});
    return cleanup;
  }
  function reconnect() {
    if (URL_DISABLED) return false;
    if (!active) return connect();
    netEpoch++;
    clearNetTimers();
    if (net.sseController) {
      const ctl = net.sseController;
      net.sseController = null;
      try { ctl.abort(); } catch (_) {}
    }
    sseConnected = false; state.sseConnected = false;
    heartbeatInFlight = false; heartbeatQueued = false;
    reconcileInFlight = false; wantReconcile = false;
    state.publishFailures = 0; state.sseFailures = 0;
    state.lastReconcileStart = 0;
    state.mode = 'connecting';
    renderUI();
    kickHeartbeat(0);
    armReconcile(10);
    armSSE(0);
    return true;
  }
  function flushNow() {
    if (!active) return false;
    kickHeartbeat(0);
    armReconcile(Math.max(0, state.lastReconcileStart + SSE_MIN_GAP_MS - Date.now()));
    return true;
  }

  // ---- UI rendering ---------------------------------------------------------
  function statusInfo() {
    if (state.mode === 'disabled') return { key: 'off', text: '在线模式已关闭' };
    if (state.mode === 'connecting') return { key: 'connecting', text: '正在连接…' };
    if (state.mode === 'retrying') return { key: 'retry', text: '连接不稳定，正在重试…' };
    if (state.mode === 'online') return { key: 'online', text: sseConnected ? '已连接 · 实时同步' : '已连接 · 自动轮询' };
    return { key: 'off', text: '尚未连接' };
  }
  function renderStatus() {
    if (!ui.statusText) return;
    const info = statusInfo();
    const n = active ? state.players.size : 0;
    const sig = info.key + '|' + info.text + '|' + n + '|' + active + '|' + state.mode;
    if (sig === uiState.statusSig) return;
    uiState.statusSig = sig;
    if (ui.status) ui.status.dataset.state = info.key;
    if (ui.statusText.textContent !== info.text) ui.statusText.textContent = info.text;
    if (ui.count) ui.count.textContent = active ? (n + ' 人在线') : '未连接';
    if (ui.trigger) {
      ui.trigger.dataset.state = info.key;
      const badgeText = active && n > 0 ? (n > 99 ? '99+' : String(n)) : '';
      const showBadge = badgeText !== '';
      if (ui.badge) {
        ui.badge.hidden = !showBadge;
        if (ui.badge.textContent !== badgeText) ui.badge.textContent = badgeText;
      }
      const label = active ? ('在线漫游：' + info.text + '，' + n + ' 人在线') : '在线漫游，未连接';
      if (ui.trigger.getAttribute('aria-label') !== label) ui.trigger.setAttribute('aria-label', label);
    }
  }
  function renderControls() {
    if (!ui.connect) return;
    if (ui.connect.hidden !== active) ui.connect.hidden = active;
    if (ui.disconnect.hidden !== !active) ui.disconnect.hidden = !active;
    if (ui.connect.disabled !== active) ui.connect.disabled = active;
    if (ui.send) {
      if (ui.send.disabled !== state.sending) ui.send.disabled = state.sending;
      ui.send.classList.toggle('is-loading', state.sending);
    }
    if (ui.input && ui.input.readOnly !== state.sending) ui.input.readOnly = state.sending;
    if (ui.sendLabel) {
      const t = state.sending ? '发送中…' : '发送';
      if (ui.sendLabel.textContent !== t) ui.sendLabel.textContent = t;
    }
    if (ui.formError) {
      const err = state.chatError || '';
      if (ui.formError.textContent !== err) ui.formError.textContent = err;
      if (ui.formError.hidden !== !err) ui.formError.hidden = !err;
    }
  }
  function renderRoster() {
    if (!ui.roster) return;
    const recs = Array.from(state.players.values()).sort((a, b) => {
      if (a.id === sessionId) return -1;
      if (b.id === sessionId) return 1;
      return a.n.localeCompare(b.n, 'zh-CN');
    });
    const sig = state.mode + '|' + recs.map((r) => r.id + ':' + r.n + ':' + r.c + ':' + (r.optimistic ? 1 : 0)).join(',');
    if (ui.rosterHint) {
      const hint = active ? (recs.length + ' 人同游 · 含你自己') : '连接后出现';
      if (ui.rosterHint.textContent !== hint) ui.rosterHint.textContent = hint;
    }
    if (sig === uiState.rosterSig) return;
    uiState.rosterSig = sig;
    while (ui.roster.firstChild) ui.roster.removeChild(ui.roster.firstChild);
    if (!recs.length) {
      const li = document.createElement('li');
      li.className = 'online-roster__empty';
      li.textContent = state.mode === 'idle' ? '连接后，这里会显示同游的同学。'
        : state.mode === 'retrying' ? '暂时找不到同游频道，正在重试…'
          : state.mode === 'connecting' ? '正在寻找同游的同学…'
            : '等待其他同学加入…';
      ui.roster.appendChild(li);
      return;
    }
    const shown = recs.slice(0, MAX_ROSTER);
    for (const rec of shown) {
      const li = document.createElement('li');
      li.className = 'online-roster__item' + (rec.id === sessionId ? ' is-self' : '');
      const dot = document.createElement('span');
      dot.className = 'online-roster__dot';
      dot.dataset.color = rec.c;
      dot.setAttribute('aria-hidden', 'true');
      dot.textContent = firstChar(rec.n);
      const nm = document.createElement('span');
      nm.className = 'online-roster__name';
      nm.textContent = rec.n;
      li.append(dot, nm);
      if (rec.id === sessionId) {
        const tag = document.createElement('span');
        tag.className = 'online-roster__self';
        tag.textContent = '我';
        li.appendChild(tag);
      }
      ui.roster.appendChild(li);
    }
    if (recs.length > shown.length) {
      const more = document.createElement('li');
      more.className = 'online-roster__empty';
      more.textContent = '另有 ' + (recs.length - shown.length) + ' 位同游同学';
      ui.roster.appendChild(more);
    }
  }
  function formatClock(ts) {
    try {
      const d = new Date(ts);
      if (!Number.isFinite(d.getTime())) return '--:--';
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (_) { return '--:--'; }
  }
  function buildMsgNode(key) {
    const li = document.createElement('li');
    li.className = 'online-msg';
    li.dataset.key = key;
    const avatar = document.createElement('span');
    avatar.className = 'online-msg__avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'online-msg__body';
    const meta = document.createElement('div');
    meta.className = 'online-msg__meta';
    const name = document.createElement('strong');
    name.className = 'online-msg__name';
    const self = document.createElement('span');
    self.className = 'online-msg__self';
    self.textContent = '我';
    const time = document.createElement('time');
    time.className = 'online-msg__time';
    const text = document.createElement('p');
    text.className = 'online-msg__text';
    meta.append(name, self, time);
    body.append(meta, text);
    li.append(avatar, body);
    li._refs = { avatar, name, self, time, text };
    return li;
  }
  function syncMsgNode(node, rec, now) {
    const own = rec.sid === sessionId;
    const pending = !!rec.pending;
    const sig = [rec.ts, rec.n, rec.c, rec.m, own ? 1 : 0, pending ? 1 : 0].join('|');
    if (node.dataset.sig === sig) return false;
    node.dataset.sig = sig;
    node.className = 'online-msg' + (own ? ' is-self' : '') + (pending ? ' is-pending' : '');
    const refs = node._refs;
    refs.avatar.dataset.color = rec.c;
    refs.avatar.textContent = firstChar(rec.n);
    refs.name.textContent = rec.n;
    refs.self.hidden = !own;
    refs.time.textContent = pending ? '发送中…' : formatClock(rec.ts);
    try { refs.time.dateTime = new Date(rec.ts).toISOString(); } catch (_) { refs.time.removeAttribute('datetime'); }
    if (refs.text.textContent !== rec.m) refs.text.textContent = rec.m;
    return true;
  }
  function renderMessages() {
    if (!ui.messages) return;
    const list = Array.from(state.chats.values())
      .sort((a, b) => (a.ts - b.ts) || a.key.localeCompare(b.key))
      .slice(-MAX_DISPLAY_MESSAGES);
    const wanted = new Set(list.map((r) => r.key));
    for (const [key, node] of Array.from(uiState.msgNodes.entries())) {
      if (!wanted.has(key)) {
        if (node.parentNode) node.parentNode.removeChild(node);
        uiState.msgNodes.delete(key);
      }
    }
    const nearBottom = ui.messages.scrollHeight - ui.messages.scrollTop - ui.messages.clientHeight < 56;
    let appendedOwn = false;
    let changed = false;
    for (const rec of list) {
      let node = uiState.msgNodes.get(rec.key);
      if (!node) {
        node = buildMsgNode(rec.key);
        uiState.msgNodes.set(rec.key, node);
        ui.messages.appendChild(node);
        appendedOwn = rec.sid === sessionId;
        changed = true;
      }
      syncMsgNode(node, rec, Date.now());
      // Keep ascending ts order even if a delayed message arrives with an older ts.
      if (node.nextSibling) {
        const nextKey = node.nextSibling.dataset && node.nextSibling.dataset.key;
        if (nextKey && uiState.msgNodes.has(nextKey)) {
          const nextRec = state.chats.get(nextKey);
          if (nextRec && rec.ts > nextRec.ts) {
            ui.messages.appendChild(node);
            appendedOwn = appendedOwn || rec.sid === sessionId;
          }
        }
      }
    }
    const has = list.length > 0;
    if (ui.empty) {
      if (ui.empty.hidden !== has) ui.empty.hidden = has;
      if (!has) {
        const msg = state.mode === 'idle' ? '连接后，就可以和同游的同学打招呼。'
          : state.mode === 'connecting' ? '正在连接同聊频道…'
            : state.mode === 'retrying' ? '消息暂时没有同步上，正在重试；先写一条草稿也可以。'
              : '这里很安静，来写下第一句问候吧。';
        if (ui.empty.textContent !== msg) ui.empty.textContent = msg;
      }
    }
    if (uiState.open && (nearBottom || appendedOwn) && changed) {
      ui.messages.scrollTop = ui.messages.scrollHeight;
    }
  }
  function renderUI() {
    renderStatus();
    renderRoster();
    renderMessages();
    renderControls();
    renderTrigger();
  }
  function renderTrigger() {
    // trigger visibility itself is controlled in tick (requires app state)
  }
  function updateDraftCount() {
    if (!ui.input || !ui.draftCount) return;
    const n = Array.from(ui.input.value).length;
    ui.draftCount.textContent = n + ' / ' + CHAT_MAX;
    ui.draftCount.classList.toggle('is-near', n >= CHAT_MAX - 20);
  }
  function enforceChatLimit() {
    if (!ui.input) return;
    const cps = Array.from(ui.input.value);
    if (cps.length > CHAT_MAX) {
      const caret = ui.input.selectionStart;
      ui.input.value = cps.slice(0, CHAT_MAX).join('');
      try { ui.input.setSelectionRange(Math.min(caret, ui.input.value.length), Math.min(caret, ui.input.value.length)); } catch (_) {}
    }
    updateDraftCount();
  }
  function setChatError(msg) {
    state.chatError = msg || '';
    renderControls();
  }
  async function submitChat() {
    if (!active) { setChatError('请先点击下方“连接在线校园”，再发送留言。'); return; }
    if (state.sending) return;
    if (uiState.composing) return;
    readProfileFromUI(true);
    const raw = ui.input ? ui.input.value : '';
    const text = normalizeChat(raw);
    if (!text) {
      setChatError(raw.trim() ? '留言里有不支持的控制字符，或内容超过 160 字。' : '先写点什么再发送吧。');
      return;
    }
    if (Array.from(text).length > CHAT_MAX) { setChatError('留言最多 ' + CHAT_MAX + ' 字。'); return; }
    if (ui.input.value !== text) ui.input.value = text;
    updateDraftCount();
    let attempt = state.draftAttempt;
    if (!attempt || attempt.text !== text) {
      attempt = { text, mid: newMessageId() };
      state.draftAttempt = attempt;
    }
    const key = sessionId + ':' + attempt.mid;
    const epoch = netEpoch;
    const now = Date.now();
    const optimistic = {
      key, mid: attempt.mid, sid: sessionId, n: state.profile.name, c: state.profile.color, m: text,
      ts: now + (state.serverOffset || 0), seenAt: now, optimistic: true, pending: true, optimisticUntil: now + 16000
    };
    const next = new Map(state.chats); next.set(key, optimistic); state.chats = next;
    state.sending = true;
    state.chatError = '';
    renderUI();
    if (ui.input) ui.input.readOnly = true;
    try {
      await requestJson(CHAT_PATH + sessionId + '/' + attempt.mid + '.json', {
        method: 'PUT',
        body: { n: state.profile.name, c: state.profile.color, m: text, ts: { '.sv': 'timestamp' } },
        timeout: CHAT_TIMEOUT_MS
      });
      if (epoch !== netEpoch || !active) return;
      const sentAt = Date.now();
      const cur = state.chats.get(key);
      if (cur) {
        const doneMsg = { ...cur, pending: false, optimistic: true, optimisticUntil: sentAt + 12000, seenAt: sentAt };
        const m2 = new Map(state.chats); m2.set(key, doneMsg); state.chats = m2;
      }
      state.sending = false;
      state.draftAttempt = null;
      state.chatError = '';
      if (ui.input && ui.input.value.trim() === text) { ui.input.value = ''; updateDraftCount(); }
      if (ui.input) ui.input.readOnly = false;
      markOnline();
      notifyServerActivity();
      renderUI();
    } catch (err) {
      if (epoch !== netEpoch || !active) return;
      state.sending = false;
      const cur = state.chats.get(key);
      if (cur && cur.pending) {
        const m2 = new Map(state.chats); m2.delete(key); state.chats = m2;
      }
      if (ui.input) ui.input.readOnly = false;
      state.chatError = '发送失败，内容已保留，可再次点击发送重试。';
      markTrouble();
      renderUI();
      // Keep the same message id on retry, so a lost response cannot create a duplicate.
    }
  }

  // ---- panel focus / keyboard isolation ------------------------------------
  function focusableInPanel() {
    if (!ui.panel) return [];
    // Note: never use a bare [href] selector here — it matches SVG <use href="#...">,
    // which is not keyboard-focusable and breaks Shift+Tab wrap-around.
    return Array.from(ui.panel.querySelectorAll('button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.hidden && el.offsetParent !== null && el.getClientRects().length > 0 && el.tabIndex >= 0);
  }
  function openPanel() {
    if (URL_DISABLED || uiState.open || !ui.panel) return;
    uiState.open = true;
    uiState.returnFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : ui.trigger;
    ui.scrim.hidden = false;
    ui.panel.hidden = false;
    document.body.classList.add('is-online-open');
    ui.trigger.setAttribute('aria-expanded', 'true');
    ui.trigger.hidden = false;
    readProfileFromUI(false);
    renderUI();
    updateDraftCount();
    if (ui.messages) ui.messages.scrollTop = ui.messages.scrollHeight;
    // Focus synchronously: relying on rAF can leave keyboard focus on the trigger
    // for a long time on slow/software-rendered devices.
    try { (ui.close || ui.panel).focus({ preventScroll: true }); } catch (_) {}
  }
  function closePanel(restoreFocus) {
    if (!uiState.open) return;
    uiState.open = false;
    ui.panel.hidden = true;
    ui.scrim.hidden = true;
    document.body.classList.remove('is-online-open');
    ui.trigger.setAttribute('aria-expanded', 'false');
    const target = uiState.returnFocus && uiState.returnFocus.isConnected ? uiState.returnFocus : ui.trigger;
    uiState.returnFocus = null;
    if (restoreFocus !== false && target && !target.hidden && target.offsetParent !== null) {
      try { target.focus({ preventScroll: true }); } catch (_) {}
    }
  }
  function isEditableTarget(target) {
    return target === ui.input || target === ui.name || (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT'));
  }
  function onKeyCapture(e) {
    if (!uiState.open) return;
    const target = e.target;
    // Key events never reach the game while the online drawer is open.
    try { e.stopImmediatePropagation(); } catch (_) { e.stopPropagation(); }
    if (e.type === 'keyup') return;
    if (e.key === 'Escape') {
      if (e.isComposing) return;
      e.preventDefault();
      closePanel(true);
      return;
    }
    if (e.key === 'Tab') {
      const items = focusableInPanel();
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      const current = document.activeElement;
      if (!ui.panel.contains(current)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll: true });
      } else if (e.shiftKey && current === first) {
        e.preventDefault(); last.focus({ preventScroll: true });
      } else if (!e.shiftKey && current === last) {
        e.preventDefault(); first.focus({ preventScroll: true });
      }
      return;
    }
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      if (target === ui.input) {
        if (e.shiftKey) return; // let textarea insert a newline
        e.preventDefault();
        if (!e.repeat) submitChat();
        return;
      }
      if (target === ui.name) {
        e.preventDefault();
        const changed = readProfileFromUI(false);
        ui.name.blur();
        if (changed && active) flushNow();
        return;
      }
    }
  }
  function stopBubble(e) { e.stopPropagation(); }
  function bindUI() {
    if (!ui.trigger || !ui.panel) return;
    ui.trigger.addEventListener('click', () => {
      if (URL_DISABLED) return;
      if (uiState.open) closePanel(true); else openPanel();
    });
    ui.close.addEventListener('click', () => closePanel(true));
    ui.scrim.addEventListener('click', () => closePanel(true));
    for (const type of ['pointerdown', 'pointerup', 'pointermove', 'click', 'dblclick', 'wheel', 'touchstart', 'touchend', 'touchmove', 'contextmenu']) {
      ui.panel.addEventListener(type, stopBubble, { passive: type === 'wheel' || type.startsWith('touch') });
    }
    ui.scrim.addEventListener('pointerdown', stopBubble);
    ui.connect.addEventListener('click', () => { connect(); });
    ui.disconnect.addEventListener('click', () => {
      disconnect('manual').then(() => { if (ui.disconnect) ui.disconnect.blur(); });
    });
    ui.name.addEventListener('change', () => {
      const changed = readProfileFromUI(false);
      if (changed && active) flushNow();
    });
    for (const b of ui.swatches) {
      b.addEventListener('click', () => {
        const c = b.dataset.color;
        if (!validColor(c) || state.profile.color === c) return;
        state.profile.color = c;
        syncSwatches();
        persistProfile();
        if (active) { flushNow(); renderUI(); }
      });
    }
    ui.input.addEventListener('compositionstart', () => { uiState.composing = true; });
    ui.input.addEventListener('compositionend', () => { uiState.composing = false; enforceChatLimit(); });
    ui.input.addEventListener('input', () => { if (!uiState.composing) enforceChatLimit(); else updateDraftCount(); setChatError(''); });
    ui.composer.addEventListener('submit', (e) => { e.preventDefault(); submitChat(); });
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keyup', onKeyCapture, true);
  }
  let onlineHandler = null, offlineHandler = null, visibilityHandler = null, pagehideHandler = null, pageshowHandler = null;
  function bindLifecycle() {
    onlineHandler = () => { if (active && !document.hidden) reconnect(); };
    offlineHandler = () => { if (active) renderUI(); };
    visibilityHandler = () => {
      if (!active) return;
      if (document.hidden) pauseRealtime(); else resumeRealtime();
    };
    pagehideHandler = () => {
      if (!active) return;
      disconnect('pagehide');
    };
    pageshowHandler = (e) => {
      if (e.persisted && desiredOnline && !URL_DISABLED && !active) connect();
    };
    window.addEventListener('online', onlineHandler);
    window.addEventListener('offline', offlineHandler);
    document.addEventListener('visibilitychange', visibilityHandler);
    window.addEventListener('pagehide', pagehideHandler);
    window.addEventListener('pageshow', pageshowHandler);
  }

  // ---- tick: expire local ephemeral state, animation, trigger positioning ----
  function pruneLocal(now) {
    let changed = false;
    for (const [id, rec] of state.players) {
      if (id === sessionId) continue;
      if (now - rec.seenAt > PLAYER_TTL + 2500) { state.players.delete(id); changed = true; }
    }
    for (const [key, rec] of state.chats) {
      let expired;
      if (rec.optimistic) expired = now > (rec.optimisticUntil || 0);
      else expired = (now + (state.serverOffset || 0) - rec.ts) > CHAT_TTL + 1200;
      if (expired) { state.chats.delete(key); changed = true; }
    }
    if (changed) renderUI();
  }
  function considerImmediatePublish(now) {
    if (!active || document.hidden || heartbeatInFlight || heartbeatQueued) return;
    if (state.publishFailures > 0 || !state.lastPublished) return;
    if (now - lastPublishStartedAt < 360 || now - lastImmediateAt < 300) return;
    if (!player) return;
    const live = readOwnPose();
    const lp = state.lastPublished;
    if (!lp) return;
    const moved = Math.hypot(live.x - lp.x, live.z - lp.z) > 1.15 || Math.abs(live.y - lp.y) > 0.65;
    const turned = Math.abs(angleDelta(live.yaw, lp.yaw)) > 0.3 || Math.abs(live.pitch - lp.pitch) > 0.32;
    if (moved || turned || lp.n !== state.profile.name || lp.c !== state.profile.color) {
      lastImmediateAt = now;
      kickHeartbeat(35);
    }
  }
  function tick(dt, now) {
    const c = window.__campus;
    if (!c || !c.app || !c.app.ready) return;
    app = c.app;
    player = c.player;
    const wall = Date.now();
    if (ui.trigger) {
      if (wall - uiState.lastChromeCheck >= 90) {
        uiState.lastChromeCheck = wall;
        const show = !URL_DISABLED && app.mode === 'walk';
        if (ui.trigger.hidden === show) ui.trigger.hidden = !show;
        if (uiState.open && (app.mode !== 'walk' || app.modal || app.infoOpen)) closePanel(false);
      }
    }
    if (wall - uiState.lastPruneAt >= 350) {
      uiState.lastPruneAt = wall;
      pruneLocal(wall);
      if (active) renderStatus();
    }
    if (active) considerImmediatePublish(wall);
    if (active) {
      if (!remoteLayer) ensureRemoteLayer();
      if (remoteLayer) {
        const visible = !!(!app.firstPerson && !app.infoOpen && (app.mode === 'walk' || app.mode === 'teleport' || app.mode === 'intro'));
        try {
          remoteLayer.update(Array.from(state.players.values()), visible, Math.min(0.05, Math.max(0, Number(dt) || 0)), wall);
        } catch (_) { remoteLayer.setVisible(false); }
      }
    } else if (remoteLayer) {
      remoteLayer.setVisible(false);
    }
  }

  // ---- boot / diagnostics ---------------------------------------------------
  function init() {
    if (!ui.trigger || !ui.panel) return;
    bindUI();
    bindLifecycle();
    renderUI();
    updateDraftCount();
    if (AUTO_ON) {
      let tries = 0;
      const timer = setInterval(() => {
        tries++;
        const c = window.__campus;
        if (c && c.app && c.app.ready && c.player) {
          clearInterval(timer);
          if (!active && !URL_DISABLED) connect();
        } else if (tries > 900) clearInterval(timer);
      }, 100);
    }
  }
  function getSnapshot() {
    return {
      version: '9.0.0', disabledByUrl: URL_DISABLED, auto: AUTO_ON,
      mode: state.mode, active, sseConnected, sending: state.sending,
      selfId: sessionId, profile: { ...state.profile },
      playerCount: state.players.size,
      players: Array.from(state.players.values()).map((r) => ({
        id: r.id, n: r.n, c: r.c, x: r.x, y: r.y, z: r.z, yaw: r.yaw, pitch: r.pitch, ts: r.ts, optimistic: !!r.optimistic, self: r.id === sessionId
      })),
      messageCount: state.chats.size,
      messages: Array.from(state.chats.values()).sort((a, b) => a.ts - b.ts).map((r) => ({
        key: r.key, n: r.n, c: r.c, m: r.m, ts: r.ts, self: r.sid === sessionId, pending: !!r.pending
      })),
      chatError: state.chatError,
      remoteAvatars: remoteLayer ? remoteLayer.count : 0,
      serverOffset: state.serverOffset,
      lastReconcileOkAt: state.lastReconcileOkAt, lastPublishOkAt: state.lastPublishOkAt,
      publishFailures: state.publishFailures, sseFailures: state.sseFailures,
      sseEventCount: state.sseEventCount, sseLastEventAt: state.sseLastEventAt,
      sseOpenCount: state.sseOpenCount, sseLastOpenAt: state.sseLastOpenAt,
      reconcileCount: state.reconcileCount, reconcileFailCount: state.reconcileFailCount
    };
  }
  function destroy() {
    if (active) disconnect('destroy');
    try { closePanel(false); } catch (_) {}
    window.removeEventListener('keydown', onKeyCapture, true);
    window.removeEventListener('keyup', onKeyCapture, true);
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    if (offlineHandler) window.removeEventListener('offline', offlineHandler);
    if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);
    if (pagehideHandler) window.removeEventListener('pagehide', pagehideHandler);
    if (pageshowHandler) window.removeEventListener('pageshow', pageshowHandler);
    if (ui.scrim) ui.scrim.hidden = true;
    if (ui.panel) ui.panel.hidden = true;
    document.body.classList.remove('is-online-open');
  }
  window.__campusMultiplayer = Object.freeze({
    version: '9.0.0',
    tick,
    connect,
    disconnect,
    reconnect,
    flushNow,
    openPanel,
    closePanel: () => closePanel(true),
    getSnapshot,
    destroy,
    _test: Object.freeze({
      createSSEParser, normalizeName, normalizeChat, validatePlayer, validateMessage, validateColor: validColor, validateId: (v) => typeof v === 'string' && ID_RE.test(v),
      constants: Object.freeze({ NAME_MAX, CHAT_MAX, PLAYER_TTL, CHAT_TTL, HEARTBEAT_MS, COLOR_KEYS, PL, ALT_MAX, PITCH_MAX })
    })
  });
  init();
})();
