/* PK Thi đấu trực tuyến giữa các người chơi (MQTT realtime, không cần backend)
 * - Tạo phòng / Vào phòng qua danh sách phòng đang mở hoặc mã phòng 4 ký tự
 * - Mời người đang online (gửi thông báo bump lên qua sự kiện window)
 * - Chọn đáp án biết ngay đúng/sai + đáp án đúng & giải thích bên dưới
 * - KHÔNG thể quay lại câu trước (chỉ đi tới)
 * - KHÔNG đếm ngược / không giới hạn thời gian, nhưng tính TỔNG THỜI GIAN hoàn thành
 * - Bảng xếp hạng trực tiếp theo: (1) Số câu đúng nhiều hơn, (2) Tổng thời gian nhanh hơn
 */
(() => {
  "use strict";

  const BROKER_URL = "wss://broker.hivemq.com:8884/mqtt";
  const ROOT = "webhoc-shtt-hungiui999-7f3a9c";
  const PK_ROOMS_PREFIX = ROOT + "/pk/rooms/";
  const PK_ROOM_PREFIX = ROOT + "/pk/room/";
  const PK_INVITE_TOPIC = ROOT + "/pk/invite";
  const ROOM_STALE_MS = 10 * 60 * 1000;
  const NAME_KEY = "webhoc_presence_name";
  const PK_CACHE_KEY = "webhoc_pk_cache_v1";
  const PK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getClientId() {
    let id = sessionStorage.getItem("webhoc_presence_cid");
    if (!id) {
      id = "c" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem("webhoc_presence_cid", id);
    }
    return id;
  }

  function getPlayerName() {
    return (localStorage.getItem(NAME_KEY) || "").trim().slice(0, 30) || "Người chơi";
  }

  function randomRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function fmtMs(ms) {
    const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function fmtMsPrecise(ms) {
    const safe = Math.max(0, Number(ms) || 0);
    const totalSec = Math.floor(safe / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    const tenths = Math.floor((safe % 1000) / 100);
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + tenths;
  }

  // Gộp toàn bộ ngân hàng câu hỏi (giáo trình + ngân hàng đề)
  function getAllQuestions() {
    const book = (window.QUESTIONS_DATA || []).map((q) => Object.assign({}, q, { kind: "book" }));
    const bank = ((window.BANK_DATA && window.BANK_DATA.questions) || []).map((q) =>
      Object.assign({}, q, { kind: "bank", page: null, isHighlight: false })
    );
    return book.concat(bank);
  }

  function getQuestionMap() {
    return new Map(getAllQuestions().map((q) => [q.id, q]));
  }

  const SOURCES = [
    { id: "all", label: "Tất cả câu hỏi (Giáo trình + Ngân hàng đề)" },
    { id: "book", label: "📖 Giáo trình tr.18–68 (114 câu)" },
    { id: "highlight", label: "🖍️ Trọng tâm đánh dấu trên sách" },
    { id: "bank-shtt", label: "🏫 Ngân hàng đề: Quyền & Luật SHTT" },
    { id: "bank-generic", label: "🏫 Ngân hàng đề: Thuốc Generic & NCPT" },
    { id: "bank-nhan", label: "🏫 Ngân hàng đề: Ghi nhãn thuốc" },
    { id: "bank-dklh", label: "🏫 Ngân hàng đề: Đăng ký lưu hành" },
    { id: "bank-ttt", label: "🏫 Ngân hàng đề: Thông tin thuốc & ADR" },
    { id: "set-cot1", label: "📄 Đề Cột 1 – Mã đề 462 (20 câu)" },
    { id: "set-tn1a", label: "📄 Đề TN Cột 1A (27 câu)" },
    { id: "set-tn2a", label: "📄 Đề TN Cột 2A (37 câu)" }
  ];

  function pickPool(sourceId) {
    const all = getAllQuestions();
    if (sourceId === "book") return all.filter((q) => q.kind === "book");
    if (sourceId === "highlight") return all.filter((q) => q.isHighlight);
    if (sourceId.startsWith("bank-")) {
      const t = sourceId.slice(5);
      return all.filter((q) => q.kind === "bank" && q.topic === t);
    }
    if (sourceId.startsWith("set-")) {
      const sk = sourceId.slice(4);
      const ids = (window.BANK_DATA && window.BANK_DATA.sets && window.BANK_DATA.sets[sk] && window.BANK_DATA.sets[sk].ids) || [];
      const set = new Set(ids);
      return all.filter((q) => set.has(q.id));
    }
    return all;
  }

  const state = {
    myId: getClientId(),
    connected: false,
    client: null,
    openRooms: new Map(), // roomId -> meta
    // Setup form
    createSource: "all",
    createCount: 15,
    joinCodeInput: "",
    // Current room
    room: null, // { roomId, hostId, status, title, sourceLabel, total, items: [...], startedAt }
    players: new Map(), // playerId -> { id, name, joinedAt, answered, correct, total, finished, elapsedMs, ts }
    // Local play state (strictly forward-only!)
    play: {
      index: 0,
      locked: false,
      selected: null,
      startedAt: 0,
      finished: false,
      elapsedMs: 0,
      records: [] // [{ item, selected, correct }]
    },
    stopwatchTimer: null,
    roomHeartbeatTimer: null
  };

  function isViewActive() {
    const el = document.getElementById("view-pk");
    return !!(el && el.classList.contains("active"));
  }

  function stopStopwatch() {
    if (state.stopwatchTimer) {
      clearInterval(state.stopwatchTimer);
      state.stopwatchTimer = null;
    }
  }

  function startStopwatch() {
    stopStopwatch();
    state.stopwatchTimer = setInterval(() => {
      if (!state.room || state.play.finished) {
        stopStopwatch();
        return;
      }
      const el = document.getElementById("pk-stopwatch");
      if (el) el.textContent = "⏱️ " + fmtMs(Date.now() - state.play.startedAt);
    }, 500);
  }

  function stopRoomHeartbeat() {
    if (state.roomHeartbeatTimer) {
      clearInterval(state.roomHeartbeatTimer);
      state.roomHeartbeatTimer = null;
    }
  }

  // ==================== CACHE ĐÁP ÁN PK KHI MẤT KẾT NỐI / TẢI LẠI ====================
  function savePkCache() {
    if (!state.room) return;
    try {
      const payload = {
        savedAt: Date.now(),
        room: {
          roomId: state.room.roomId,
          hostId: state.room.hostId,
          hostName: state.room.hostName || "",
          status: state.room.status,
          title: state.room.title,
          sourceId: state.room.sourceId || state.createSource,
          sourceLabel: state.room.sourceLabel || "",
          total: state.room.total,
          spec: state.room.spec || [],
          startedAt: state.room.startedAt || 0
        },
        play: {
          index: state.play.index,
          locked: state.play.locked,
          selected: state.play.selected,
          startedAt: state.play.startedAt,
          finished: state.play.finished,
          elapsedMs: state.play.elapsedMs,
          records: state.play.records.map((r) => ({
            id: r.item ? r.item.id : r.id,
            selected: r.selected,
            correct: r.correct
          }))
        }
      };
      localStorage.setItem(PK_CACHE_KEY, JSON.stringify(payload));
    } catch (e) {
      // ignore storage errors
    }
  }

  function clearPkCache() {
    try {
      localStorage.removeItem(PK_CACHE_KEY);
    } catch (e) {
      // ignore
    }
  }

  function restorePkCache() {
    try {
      const raw = localStorage.getItem(PK_CACHE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !data.room || !data.room.roomId) return false;
      if (Date.now() - (Number(data.savedAt) || 0) > PK_CACHE_TTL_MS) {
        clearPkCache();
        return false;
      }
      const r = data.room;
      const items = r.status === "playing" ? hydrateQuestions(r.spec) : [];
      if (r.status === "playing" && !items.length) {
        clearPkCache();
        return false;
      }
      state.room = Object.assign({}, r, { items });
      const p = data.play || {};
      const byId = new Map(items.map((it) => [it.id, it]));
      const records = (p.records || [])
        .map((rec) => ({
          item: byId.get(rec.id) || null,
          selected: rec.selected,
          correct: !!rec.correct
        }))
        .filter((rec) => rec.item);

      state.play = {
        index: Math.min(Number(p.index) || 0, Math.max(0, items.length - 1)),
        locked: !!p.locked,
        selected: typeof p.selected === "number" ? p.selected : null,
        startedAt: Number(p.startedAt) || Date.now(),
        finished: !!p.finished,
        elapsedMs: Number(p.elapsedMs) || 0,
        records
      };
      // Khôi phục bản ghi người chơi cục bộ ngay để bảng xếp hạng có tên mình dù chưa có mạng
      state.players.set(state.myId, {
        id: state.myId,
        name: getPlayerName(),
        joinedAt: state.play.startedAt || Date.now(),
        answered: state.play.records.length,
        correct: state.play.records.filter((x) => x.correct).length,
        total: state.room.total,
        finished: state.play.finished,
        elapsedMs: state.play.finished ? state.play.elapsedMs : Math.max(0, Date.now() - state.play.startedAt),
        ts: Date.now()
      });
      if (state.room.status === "playing" && !state.play.finished) {
        startStopwatch();
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  // ==================== MQTT ====================
  function ensureConnected() {
    if (state.client || typeof window.mqtt === "undefined") return;
    const c = window.mqtt.connect(BROKER_URL, {
      clientId: "webhoc_pk_" + state.myId,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 5000,
      connectTimeout: 10000
    });
    state.client = c;

    c.on("connect", () => {
      state.connected = true;
      c.subscribe([PK_ROOMS_PREFIX + "+", PK_INVITE_TOPIC], { qos: 0 });
      if (state.room) {
        subscribeRoomTopics(state.room.roomId);
        publishMyPlayerState();
        if (state.room.hostId === state.myId) {
          publishRoomListing();
          if (state.room.status === "playing" && state.room.spec && state.room.spec.length) {
            publishRoomState(state.room.spec);
          }
        }
      }
      render();
    });

    c.on("close", () => {
      state.connected = false;
      render();
    });
    c.on("offline", () => {
      state.connected = false;
      render();
    });
    c.on("error", () => {
      state.connected = false;
      render();
    });
    c.on("message", handleMqttMessage);

    window.addEventListener("pagehide", () => {
      // Giữ nguyên cache localStorage để nếu mất mạng / reload vẫn khôi phục đáp án đã chọn!
      savePkCache();
    });
  }

  function subscribeRoomTopics(roomId) {
    if (!state.client || !state.connected) return;
    state.client.subscribe(
      [PK_ROOM_PREFIX + roomId + "/state", PK_ROOM_PREFIX + roomId + "/player/+"],
      { qos: 0 }
    );
  }

  function unsubscribeRoomTopics(roomId) {
    if (!state.client || !state.connected) return;
    try {
      state.client.unsubscribe([PK_ROOM_PREFIX + roomId + "/state", PK_ROOM_PREFIX + roomId + "/player/+"]);
    } catch (e) {
      // ignore
    }
  }

  function publishRoomListing() {
    if (!state.client || !state.connected || !state.room || state.room.hostId !== state.myId) return;
    const payload = {
      roomId: state.room.roomId,
      hostId: state.room.hostId,
      hostName: getPlayerName(),
      title: state.room.title,
      sourceLabel: state.room.sourceLabel,
      count: state.room.total,
      status: state.room.status,
      playerCount: Math.max(1, state.players.size),
      ts: Date.now()
    };
    state.client.publish(PK_ROOMS_PREFIX + state.room.roomId, JSON.stringify(payload), { qos: 0, retain: true });
  }

  function clearRoomListing(roomId) {
    if (!state.client || !state.connected || !roomId) return;
    try {
      state.client.publish(PK_ROOMS_PREFIX + roomId, "", { qos: 0, retain: true });
    } catch (e) {
      // ignore
    }
  }

  function publishRoomState(specList) {
    if (!state.client || !state.connected || !state.room) return;
    const payload = {
      roomId: state.room.roomId,
      hostId: state.room.hostId,
      hostName: state.room.hostName || getPlayerName(),
      status: state.room.status,
      title: state.room.title,
      sourceLabel: state.room.sourceLabel,
      total: state.room.total,
      startedAt: state.room.startedAt || 0,
      spec: specList || state.room.spec || [],
      ts: Date.now()
    };
    state.client.publish(PK_ROOM_PREFIX + state.room.roomId + "/state", JSON.stringify(payload), { qos: 0, retain: true });
  }

  function publishMyPlayerState() {
    if (!state.client || !state.connected || !state.room) return;
    const p = {
      id: state.myId,
      name: getPlayerName(),
      joinedAt: (state.players.get(state.myId) && state.players.get(state.myId).joinedAt) || Date.now(),
      answered: state.play.records.length,
      correct: state.play.records.filter((r) => r.correct).length,
      total: state.room.total,
      finished: state.play.finished,
      elapsedMs: state.play.finished ? state.play.elapsedMs : state.play.startedAt ? Date.now() - state.play.startedAt : 0,
      ts: Date.now()
    };
    state.players.set(state.myId, p);
    state.client.publish(
      PK_ROOM_PREFIX + state.room.roomId + "/player/" + state.myId,
      JSON.stringify(p),
      { qos: 0, retain: true }
    );
  }

  function broadcastInvite() {
    if (!state.client || !state.connected || !state.room) return;
    const payload = {
      id: state.myId + "_" + Date.now(),
      roomId: state.room.roomId,
      hostId: state.myId,
      hostName: getPlayerName(),
      title: state.room.title,
      count: state.room.total,
      ts: Date.now()
    };
    state.client.publish(PK_INVITE_TOPIC, JSON.stringify(payload), { qos: 0, retain: false });
  }

  function hydrateQuestions(spec) {
    const qMap = getQuestionMap();
    const out = [];
    (spec || []).forEach((s) => {
      const q = qMap.get(s.id);
      if (!q) return;
      const perm = Array.isArray(s.perm) && s.perm.length === q.options.length ? s.perm : q.options.map((_, i) => i);
      const opts = perm.map((idx) => q.options[idx]);
      const ans = perm.indexOf(q.answer);
      out.push({
        id: q.id,
        question: q.question,
        options: opts,
        answer: ans >= 0 ? ans : 0,
        explanation: q.explanation || "",
        doubt: q.doubt || "",
        page: q.page || null
      });
    });
    return out;
  }

  function beginLocalPlay(items) {
    state.play = {
      index: 0,
      locked: false,
      selected: null,
      startedAt: Date.now(),
      finished: false,
      elapsedMs: 0,
      records: []
    };
    state.room.items = items;
    state.room.status = "playing";
    savePkCache();
    startStopwatch();
    publishMyPlayerState();
    render();
  }

  function handleMqttMessage(topic, buf) {
    const text = buf ? buf.toString() : "";

    // Mời PK từ người khác -> bump lên góc trên màn hình (kể cả khi đang ở tab khác!)
    if (topic === PK_INVITE_TOPIC) {
      if (!text) return;
      let inv;
      try {
        inv = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!inv || inv.hostId === state.myId) return;
      if (state.room && state.room.roomId === inv.roomId) return;
      showPkInviteBump(inv);
      return;
    }

    // Danh sách phòng đang mở
    if (topic.startsWith(PK_ROOMS_PREFIX)) {
      const rid = topic.slice(PK_ROOMS_PREFIX.length);
      if (!text) {
        state.openRooms.delete(rid);
        if (isViewActive()) render();
        return;
      }
      let meta;
      try {
        meta = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!meta || !meta.roomId || Date.now() - (Number(meta.ts) || 0) > ROOM_STALE_MS) {
        state.openRooms.delete(rid);
      } else {
        state.openRooms.set(rid, meta);
      }
      if (isViewActive()) render();
      return;
    }

    if (!state.room) return;
    const roomPrefix = PK_ROOM_PREFIX + state.room.roomId + "/";
    if (!topic.startsWith(roomPrefix)) return;
    const rest = topic.slice(roomPrefix.length);

    if (rest === "state") {
      if (!text) return;
      let st;
      try {
        st = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!st || st.roomId !== state.room.roomId) return;
      const prevStatus = state.room.status;
      state.room.hostId = st.hostId;
      state.room.hostName = st.hostName;
      state.room.title = st.title || state.room.title;
      state.room.sourceLabel = st.sourceLabel || state.room.sourceLabel;
      state.room.total = st.total || state.room.total;
      state.room.spec = st.spec || state.room.spec;

      if (st.status === "playing" && prevStatus !== "playing") {
        const items = hydrateQuestions(st.spec);
        if (items.length) {
          state.room.total = items.length;
          beginLocalPlay(items);
          return;
        }
      } else if (st.status === "waiting" && prevStatus === "playing") {
        // Chủ phòng tạo ván mới
        stopStopwatch();
        state.room.status = "waiting";
        state.play = { index: 0, locked: false, selected: null, startedAt: 0, finished: false, elapsedMs: 0, records: [] };
        publishMyPlayerState();
      }
      render();
      return;
    }

    if (rest.startsWith("player/")) {
      const pid = rest.slice("player/".length);
      if (!text) {
        state.players.delete(pid);
        if (state.room.hostId === state.myId) publishRoomListing();
        render();
        return;
      }
      let p;
      try {
        p = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!p || !p.id) return;
      state.players.set(pid, p);
      if (state.room.hostId === state.myId) publishRoomListing();
      render();
    }
  }

  // ==================== ROOM ACTIONS ====================
  function createRoom() {
    ensureConnected();
    const pool = pickPool(state.createSource);
    if (!pool.length) {
      window.alert("Không có câu hỏi nào trong chủ đề đã chọn.");
      return;
    }
    const srcObj = SOURCES.find((s) => s.id === state.createSource) || SOURCES[0];
    const total = Math.min(state.createCount, pool.length);
    const roomId = randomRoomCode();

    state.players.clear();
    state.room = {
      roomId,
      hostId: state.myId,
      hostName: getPlayerName(),
      status: "waiting",
      title: `Phòng PK #${roomId}`,
      sourceId: state.createSource,
      sourceLabel: srcObj.label,
      total,
      spec: [],
      items: [],
      startedAt: 0
    };
    state.play = { index: 0, locked: false, selected: null, startedAt: 0, finished: false, elapsedMs: 0, records: [] };

    subscribeRoomTopics(roomId);
    publishMyPlayerState();
    publishRoomState([]);
    publishRoomListing();

    stopRoomHeartbeat();
    state.roomHeartbeatTimer = setInterval(() => {
      if (state.room && state.room.hostId === state.myId) publishRoomListing();
    }, 30000);

    savePkCache();
    render();
  }

  function joinRoom(roomCode) {
    const code = String(roomCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 4) {
      window.alert("Vui lòng nhập mã phòng gồm 4 ký tự (ví dụ: K7M2).");
      return;
    }
    ensureConnected();
    if (state.room && state.room.roomId === code) {
      render();
      return;
    }
    if (state.room) leaveRoom(true);

    const meta = state.openRooms.get(code);
    state.players.clear();
    state.room = {
      roomId: code,
      hostId: meta ? meta.hostId : "",
      hostName: meta ? meta.hostName : "",
      status: "waiting",
      title: meta ? meta.title : `Phòng PK #${code}`,
      sourceLabel: meta ? meta.sourceLabel : "Đang tải thông tin phòng...",
      total: meta ? meta.count : 15,
      spec: [],
      items: [],
      startedAt: 0
    };
    state.play = { index: 0, locked: false, selected: null, startedAt: 0, finished: false, elapsedMs: 0, records: [] };

    subscribeRoomTopics(code);
    publishMyPlayerState();
    savePkCache();
    render();
  }

  function startMatch() {
    if (!state.room || state.room.hostId !== state.myId) return;
    const pool = shuffle(pickPool(state.room.sourceId || state.createSource));
    const chosen = pool.slice(0, Math.min(state.room.total, pool.length));
    const spec = chosen.map((q) => ({
      id: q.id,
      perm: shuffle(q.options.map((_, i) => i))
    }));
    state.room.total = chosen.length;
    state.room.spec = spec;
    state.room.status = "playing";
    state.room.startedAt = Date.now();
    publishRoomState(spec);
    publishRoomListing();
    beginLocalPlay(hydrateQuestions(spec));
  }

  function resetToLobby() {
    if (!state.room || state.room.hostId !== state.myId) return;
    stopStopwatch();
    state.room.status = "waiting";
    state.room.spec = [];
    state.room.items = [];
    state.play = { index: 0, locked: false, selected: null, startedAt: 0, finished: false, elapsedMs: 0, records: [] };
    publishRoomState([]);
    publishMyPlayerState();
    publishRoomListing();
    savePkCache();
    render();
  }

  function leaveRoom(silent) {
    stopStopwatch();
    stopRoomHeartbeat();
    if (state.room && state.client && state.connected) {
      const rid = state.room.roomId;
      try {
        state.client.publish(PK_ROOM_PREFIX + rid + "/player/" + state.myId, "", { qos: 0, retain: true });
        if (state.room.hostId === state.myId) clearRoomListing(rid);
      } catch (e) {
        // ignore
      }
      unsubscribeRoomTopics(rid);
    }
    state.room = null;
    state.players.clear();
    state.play = { index: 0, locked: false, selected: null, startedAt: 0, finished: false, elapsedMs: 0, records: [] };
    clearPkCache();
    if (!silent) render();
  }

  function selectOption(optIdx) {
    if (!state.room || state.room.status !== "playing" || state.play.finished || state.play.locked) return;
    const item = state.room.items[state.play.index];
    if (!item) return;

    state.play.locked = true;
    state.play.selected = optIdx;
    const isCorrect = optIdx === item.answer;
    state.play.records.push({ item, selected: optIdx, correct: isCorrect });

    // Nếu đây là câu cuối cùng -> chốt tổng thời gian hoàn thành ngay khi chọn đáp án!
    if (state.play.index >= state.room.items.length - 1) {
      state.play.elapsedMs = Date.now() - state.play.startedAt;
      stopStopwatch();
    }
    savePkCache();
    publishMyPlayerState();
    render();
  }

  function nextQuestion() {
    if (!state.room || !state.play.locked) return;
    if (state.play.index < state.room.items.length - 1) {
      state.play.index++;
      state.play.locked = false;
      state.play.selected = null;
      savePkCache();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      state.play.finished = true;
      if (!state.play.elapsedMs) state.play.elapsedMs = Date.now() - state.play.startedAt;
      stopStopwatch();
      savePkCache();
      publishMyPlayerState();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function rankedPlayers() {
    const list = Array.from(state.players.values());
    return list.sort((a, b) => {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return (a.elapsedMs || 0) - (b.elapsedMs || 0);
      if (b.answered !== a.answered) return b.answered - a.answered;
      return (a.joinedAt || 0) - (b.joinedAt || 0);
    });
  }

  // ==================== BUMP THÔNG BÁO MỜI PK ====================
  function showPkInviteBump(inv) {
    let stack = document.querySelector(".pr-bump-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "pr-bump-stack";
      document.body.appendChild(stack);
    }
    const card = document.createElement("div");
    card.className = "pr-bump-card";
    card.innerHTML = `
      <div class="pr-bump-head">
        <span class="pr-bump-sender">⚔️ ${esc(inv.hostName)} mời thi đấu PK!</span>
        <span class="pr-bump-tag">#${esc(inv.roomId)}</span>
        <button type="button" class="pr-bump-close" aria-label="Đóng">✕</button>
      </div>
      <div class="pr-bump-body">Phòng <strong>${esc(inv.title)}</strong> (${inv.count} câu). Bấm tham gia để đấu trực tiếp!</div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-sm btn-primary" data-join-inv="${esc(inv.roomId)}" style="flex:1;">⚔️ Vào phòng ngay</button>
        <button type="button" class="btn btn-sm btn-outline" data-dismiss-inv="1">Để sau</button>
      </div>
    `;
    stack.appendChild(card);
    const timer = setTimeout(() => card.remove(), 15000);
    const close = () => {
      clearTimeout(timer);
      card.remove();
    };
    card.querySelector(".pr-bump-close").addEventListener("click", close);
    card.querySelector("[data-dismiss-inv]").addEventListener("click", close);
    card.querySelector("[data-join-inv]").addEventListener("click", () => {
      close();
      const navBtn = document.querySelector('.nav-btn[data-view="pk"]');
      if (navBtn) navBtn.click();
      joinRoom(inv.roomId);
    });
  }

  // ==================== RENDER ====================
  function renderLeaderboardCard(title) {
    const players = rankedPlayers();
    const medals = ["🥇", "🥈", "🥉"];
    return `
      <aside class="card pk-board-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <h3 style="font-size:0.96rem;">${esc(title || "🏆 Bảng xếp hạng trực tiếp")}</h3>
          <span class="badge badge-primary">${players.length} người</span>
        </div>
        <div class="pk-player-list">
          ${players
            .map((p, idx) => {
              const isMe = p.id === state.myId;
              const isHost = state.room && p.id === state.room.hostId;
              const pct = p.total ? Math.round((p.answered / p.total) * 100) : 0;
              const medal = idx < 3 && (p.answered > 0 || p.finished) ? medals[idx] : `#${idx + 1}`;
              return `
                <div class="pk-player-row ${isMe ? "is-me" : ""}">
                  <div class="pk-player-top">
                    <span class="pk-rank">${medal}</span>
                    <strong class="pk-pname">${esc(p.name)}${isMe ? " (bạn)" : ""}${isHost ? " 👑" : ""}</strong>
                    <span class="badge ${p.finished ? "badge-success" : "badge-neutral"}">
                      ${p.finished ? `🏁 ${fmtMsPrecise(p.elapsedMs)}` : `${p.answered}/${p.total}`}
                    </span>
                  </div>
                  <div class="pk-player-sub">
                    <span>Đúng: <strong>${p.correct}/${p.answered}</strong></span>
                    <div class="progress-track" style="flex:1;"><div class="progress-fill ${p.finished ? "done" : ""}" style="width:${pct}%;"></div></div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </aside>
    `;
  }

  function renderHome(container) {
    const rooms = Array.from(state.openRooms.values())
      .filter((r) => Date.now() - (Number(r.ts) || 0) <= ROOM_STALE_MS)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0));

    container.innerHTML = `
      <div style="margin-bottom:18px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div>
          <h2 style="font-size:1.35rem;">⚔️ Đấu trường PK Trắc nghiệm trực tuyến</h2>
          <p style="font-size:0.88rem; color:var(--text-light);">Cùng trả lời chung một bộ câu hỏi — chọn đáp án biết ngay đúng/sai &amp; giải thích, <strong>không thể quay lại</strong>, không giới hạn thời gian nhưng <strong>xếp hạng theo số câu đúng &amp; tổng thời gian hoàn thành</strong>.</p>
        </div>
        <span class="badge ${state.connected ? "badge-success" : "badge-neutral"}">${state.connected ? "🟢 Đã kết nối máy chủ PK" : "⏳ Đang kết nối..."}</span>
      </div>

      <div class="pk-home-grid">
        <div class="card">
          <h3 style="margin-bottom:12px;">🏟️ Tạo phòng PK mới</h3>
          <div class="setup-group">
            <label style="display:block; font-size:0.86rem; font-weight:700; margin-bottom:6px;">Chọn nguồn câu hỏi</label>
            <select id="pk-source-select" class="page-select" style="width:100%; padding:9px 10px;">
              ${SOURCES.map((s) => `<option value="${esc(s.id)}" ${state.createSource === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
            </select>
          </div>
          <div class="setup-group">
            <label style="display:block; font-size:0.86rem; font-weight:700; margin-bottom:6px;">Số lượng câu hỏi</label>
            <div class="option-pills">
              ${[10, 15, 20, 30]
                .map((n) => `<button type="button" class="choice-chip ${state.createCount === n ? "selected" : ""}" data-pk-cnt="${n}">${n} câu</button>`)
                .join("")}
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-lg btn-block" id="pk-create-btn" ${state.connected ? "" : "disabled"}>
            ⚔️ Tạo phòng &amp; Chờ đối thủ
          </button>
        </div>

        <div class="card">
          <h3 style="margin-bottom:12px;">🚪 Tham gia phòng PK</h3>
          <form id="pk-join-form" style="display:flex; gap:8px; margin-bottom:16px;">
            <input
              type="text"
              id="pk-code-input"
              maxlength="4"
              value="${esc(state.joinCodeInput)}"
              placeholder="Nhập mã phòng 4 ký tự (vd: K7M2)"
              style="flex:1; padding:9px 12px; border:1px solid var(--border-strong); border-radius:8px; text-transform:uppercase; font-weight:700; letter-spacing:0.1em;"
            />
            <button type="submit" class="btn btn-primary" ${state.connected ? "" : "disabled"}>Vào phòng</button>
          </form>

          <h4 style="font-size:0.9rem; margin-bottom:8px; color:var(--text-muted);">Phòng đang mở (${rooms.length})</h4>
          <div style="display:flex; flex-direction:column; gap:8px;">
            ${
              rooms.length
                ? rooms
                    .map(
                      (r) => `
                  <div class="history-item">
                    <div>
                      <strong>#${esc(r.roomId)} · ${esc(r.hostName)}</strong>
                      <div class="module-card-meta">${esc(r.sourceLabel)} · ${r.count} câu · ${r.playerCount || 1} người</div>
                    </div>
                    <button type="button" class="btn btn-sm ${r.status === "waiting" ? "btn-primary" : "btn-outline"}" data-join-room="${esc(r.roomId)}">
                      ${r.status === "waiting" ? "⚔️ Tham gia" : "👀 Đang đấu"}
                    </button>
                  </div>`
                    )
                    .join("")
                : `<div style="font-size:0.86rem; color:var(--text-light); padding:10px 0;">Chưa có phòng nào đang mở. Hãy tạo phòng mới và bấm <strong>📣 Mời mọi người đang online</strong>!</div>`
            }
          </div>
        </div>
      </div>
    `;

    document.getElementById("pk-source-select").addEventListener("change", (e) => {
      state.createSource = e.target.value;
    });
    container.querySelectorAll("[data-pk-cnt]").forEach((b) =>
      b.addEventListener("click", () => {
        state.createCount = Number(b.dataset.pkCnt);
        render();
      })
    );
    document.getElementById("pk-create-btn").addEventListener("click", createRoom);
    document.getElementById("pk-join-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = document.getElementById("pk-code-input").value;
      state.joinCodeInput = val;
      joinRoom(val);
    });
    container.querySelectorAll("[data-join-room]").forEach((b) =>
      b.addEventListener("click", () => joinRoom(b.dataset.joinRoom))
    );
  }

  function renderLobby(container) {
    const r = state.room;
    const isHost = r.hostId === state.myId;
    const players = rankedPlayers();

    container.innerHTML = `
      <div class="pk-active-layout">
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:14px;">
            <div>
              <span class="badge badge-primary">Mã phòng: #${esc(r.roomId)}</span>
              <h2 style="margin-top:6px;">🏟️ Sảnh chờ PK — ${esc(r.title)}</h2>
            </div>
            <button type="button" class="btn btn-sm btn-danger-soft" id="pk-leave-btn">← Rời phòng</button>
          </div>

          <div class="block-highlight" style="margin-bottom:16px;">
            <h4>Luật thi đấu phòng này</h4>
            <ul>
              <li><strong>Nguồn câu hỏi:</strong> ${esc(r.sourceLabel)} · <strong>${r.total} câu</strong> (cùng đề, cùng thứ tự cho mọi người).</li>
              <li><strong>Chế độ trả lời:</strong> Chọn đáp án biết ngay đúng/sai và xem giải thích bên dưới — <strong>không thể quay lại câu trước</strong>.</li>
              <li><strong>Tính điểm:</strong> Không giới hạn thời gian, nhưng tính <strong>tổng thời gian hoàn thành</strong> (ưu tiên số câu đúng, bằng điểm xét ai nhanh hơn).</li>
            </ul>
          </div>

          <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            ${
              isHost
                ? `
              <button type="button" class="btn btn-primary btn-lg" id="pk-start-btn">🚀 Bắt đầu thi đấu (${players.length} người)</button>
              <button type="button" class="btn btn-outline" id="pk-invite-btn">📣 Mời mọi người đang online</button>
            `
                : `<div class="badge badge-warning" style="padding:8px 14px; font-size:0.88rem;">⏳ Đang chờ chủ phòng (${esc(r.hostName || "Chủ phòng")}) bấm Bắt đầu...</div>`
            }
            <button type="button" class="btn btn-ghost btn-sm" id="pk-copy-code">📋 Chép mã #${esc(r.roomId)}</button>
          </div>
        </div>

        ${renderLeaderboardCard("👥 Người chơi trong phòng")}
      </div>
    `;

    document.getElementById("pk-leave-btn").addEventListener("click", () => leaveRoom(false));
    const startBtn = document.getElementById("pk-start-btn");
    if (startBtn) startBtn.addEventListener("click", startMatch);
    const invBtn = document.getElementById("pk-invite-btn");
    if (invBtn) {
      invBtn.addEventListener("click", () => {
        broadcastInvite();
        invBtn.textContent = "✓ Đã gửi lời mời bump lên!";
        setTimeout(() => {
          if (invBtn) invBtn.textContent = "📣 Mời mọi người đang online";
        }, 2500);
      });
    }
    document.getElementById("pk-copy-code").addEventListener("click", (e) => {
      if (navigator.clipboard) navigator.clipboard.writeText(r.roomId).catch(() => {});
      e.target.textContent = "✓ Đã chép #" + r.roomId;
    });
  }

  function renderPlaying(container) {
    const r = state.room;
    const item = r.items[state.play.index];
    if (!item) return;

    const locked = state.play.locked;
    const sel = state.play.selected;
    const isLast = state.play.index >= r.items.length - 1;
    const elapsed = state.play.elapsedMs || Date.now() - state.play.startedAt;
    const correctSoFar = state.play.records.filter((x) => x.correct).length;

    const stepsHtml = r.items
      .map((_, i) => {
        let cls = "pk-step-dot";
        if (i < state.play.records.length) {
          cls += state.play.records[i].correct ? " ok" : " bad";
        } else if (i === state.play.index) {
          cls += " cur";
        }
        return `<span class="${cls}" title="Câu ${i + 1}">${i + 1}</span>`;
      })
      .join("");

    const optionsHtml = item.options
      .map((optText, idx) => {
        let cls = "";
        if (locked) {
          if (idx === item.answer) cls = "correct";
          else if (idx === sel) cls = "wrong";
        }
        return `
          <button class="quiz-option ${cls}" data-pk-opt="${idx}" ${locked ? "disabled" : ""}>
            <span class="opt-letter">${LETTERS[idx]}</span>
            <span>${esc(optText)}</span>
          </button>
        `;
      })
      .join("");

    const expHtml = locked
      ? `
      <div class="explanation-box ${sel === item.answer ? "exp-correct" : "exp-wrong"}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
          <strong>${
            sel === item.answer
              ? "✓ Chính xác!"
              : "✕ Sai rồi — Đáp án đúng là " + LETTERS[item.answer] + ": " + esc(item.options[item.answer])
          }</strong>
          ${item.page ? `<span class="badge badge-neutral">Trang ${item.page}</span>` : ""}
        </div>
        ${item.explanation ? `<p style="font-size:0.9rem;">${esc(item.explanation)}</p>` : ""}
        ${item.doubt ? `<p style="font-size:0.83rem; margin-top:6px; color:var(--warning);">⚠️ Lưu ý: ${esc(item.doubt)}</p>` : ""}
      </div>
    `
      : "";

    container.innerHTML = `
      <div class="pk-active-layout">
        <div class="quiz-topbar" style="grid-column:1/-1;">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-ghost" id="pk-quit-match">← Rời trận</button>
            <strong>⚔️ ${esc(r.title)}</strong>
            <span class="badge badge-primary">Câu ${state.play.index + 1} / ${r.items.length}</span>
            <span class="badge badge-success">Đúng: ${correctSoFar}</span>
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <span class="badge badge-neutral" title="Không giới hạn thời gian — chỉ tính tổng thời gian hoàn thành">🚫 Không quay lại</span>
            <span class="timer-pill" id="pk-stopwatch" style="background:var(--primary-soft); color:var(--primary); border-color:var(--primary-border);">⏱️ ${fmtMs(elapsed)}</span>
          </div>
        </div>

        <div class="question-card">
          ${
            !state.connected
              ? `<div class="block-case" style="margin-bottom:14px;">⚠️ <strong>Đang mất kết nối mạng</strong> — Đáp án bạn chọn (đã lưu ${state.play.records.length}/${r.items.length} câu) đang được cache an toàn trên máy và sẽ tự đồng bộ khi có mạng lại!</div>`
              : ""
          }
          <div class="pk-steps-bar" aria-label="Tiến độ câu hỏi (không thể quay lại)">
            ${stepsHtml}
          </div>

          <div class="question-text">${esc(item.question)}</div>

          <div class="options-stack">
            ${optionsHtml}
          </div>

          ${expHtml}

          <div style="display:flex; justify-content:flex-end; margin-top:20px;">
            <button type="button" class="btn btn-primary btn-lg" id="pk-next-btn" ${locked ? "" : "disabled"}>
              ${isLast ? "🏁 Hoàn thành &amp; Xem bảng xếp hạng" : "Câu tiếp theo →"}
            </button>
          </div>
        </div>

        ${renderLeaderboardCard("🏆 Bảng xếp hạng trực tiếp")}
      </div>
    `;

    container.querySelectorAll("[data-pk-opt]").forEach((btn) =>
      btn.addEventListener("click", () => selectOption(Number(btn.dataset.pkOpt)))
    );
    document.getElementById("pk-next-btn").addEventListener("click", nextQuestion);
    document.getElementById("pk-quit-match").addEventListener("click", () => {
      if (window.confirm("Bạn muốn rời khỏi trận PK đang diễn ra?")) leaveRoom(false);
    });
  }

  function renderFinished(container) {
    const r = state.room;
    const isHost = r.hostId === state.myId;
    const total = r.items.length;
    const correct = state.play.records.filter((x) => x.correct).length;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const players = rankedPlayers();
    const myRank = players.findIndex((p) => p.id === state.myId) + 1;

    const reviewHtml = state.play.records
      .map(
        (rec, idx) => `
      <article class="review-item">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
          <span class="badge ${rec.correct ? "badge-success" : "badge-danger"}">Câu ${idx + 1}: ${rec.correct ? "Đúng" : "Sai"}</span>
          ${rec.item.page ? `<span class="badge badge-neutral">Trang ${rec.item.page}</span>` : ""}
        </div>
        <p style="font-weight:700; margin-bottom:8px;">${esc(rec.item.question)}</p>
        <div style="font-size:0.88rem; margin-bottom:6px;">
          <span style="color:var(--success); font-weight:700;">Đáp án đúng (${LETTERS[rec.item.answer]}):</span> ${esc(rec.item.options[rec.item.answer])}
          ${!rec.correct ? `<div style="color:var(--danger);">Bạn đã chọn (${LETTERS[rec.selected]}): ${esc(rec.item.options[rec.selected])}</div>` : ""}
        </div>
        ${rec.item.explanation ? `<div style="font-size:0.85rem; color:var(--text-muted); background:var(--surface-alt); padding:8px 10px; border-radius:6px;"><strong>Giải thích:</strong> ${esc(rec.item.explanation)}</div>` : ""}
      </article>`
      )
      .join("");

    container.innerHTML = `
      <div class="pk-active-layout">
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
            <div>
              <span class="badge badge-success">🏁 Đã hoàn thành trận PK #${esc(r.roomId)}</span>
              ${!state.connected ? `<span class="badge badge-warning">⚠️ Chờ có mạng để đồng bộ điểm</span>` : ""}
              <h2 style="margin-top:6px;">Hạng hiện tại của bạn: #${myRank} / ${players.length}</h2>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              ${isHost ? `<button type="button" class="btn btn-primary" id="pk-play-again">🔄 Chơi ván mới</button>` : ""}
              <button type="button" class="btn btn-outline" id="pk-leave-done">← Rời phòng</button>
            </div>
          </div>

          <div class="hero-stats" style="grid-template-columns: repeat(3, minmax(110px, 1fr)); margin-bottom:18px;">
            <div class="card" style="text-align:center; padding:14px;">
              <div style="font-size:1.6rem; font-weight:800; color:var(--primary);">${correct}/${total}</div>
              <div style="font-size:0.82rem; color:var(--text-light);">Số câu đúng (${pct}%)</div>
            </div>
            <div class="card" style="text-align:center; padding:14px;">
              <div style="font-size:1.6rem; font-weight:800; color:var(--success);">${fmtMsPrecise(state.play.elapsedMs)}</div>
              <div style="font-size:0.82rem; color:var(--text-light);">Tổng thời gian</div>
            </div>
            <div class="card" style="text-align:center; padding:14px;">
              <div style="font-size:1.6rem; font-weight:800; color:var(--warning);">#${myRank}</div>
              <div style="font-size:0.82rem; color:var(--text-light);">Xếp hạng trực tiếp</div>
            </div>
          </div>

          <h3 style="margin-bottom:12px;">Xem lại bài làm (${total} câu)</h3>
          ${reviewHtml}
        </div>

        ${renderLeaderboardCard("🏆 Bảng xếp hạng chung cuộc")}
      </div>
    `;

    const again = document.getElementById("pk-play-again");
    if (again) again.addEventListener("click", resetToLobby);
    document.getElementById("pk-leave-done").addEventListener("click", () => leaveRoom(false));
  }

  function render() {
    const container = document.getElementById("view-pk");
    if (!container) return;
    if (!state.room) {
      renderHome(container);
    } else if (state.room.status === "waiting") {
      renderLobby(container);
    } else if (state.play.finished) {
      renderFinished(container);
    } else {
      renderPlaying(container);
    }
  }

  // Phím tắt 1-4 / A-D chọn đáp án, Enter / ArrowRight sang câu tiếp (TUYỆT ĐỐI KHÔNG CÓ ArrowLeft quay lại)
  document.addEventListener("keydown", (e) => {
    if (!isViewActive() || !state.room || state.room.status !== "playing" || state.play.finished) return;
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
    const keyMap = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
    const k = e.key.toLowerCase();
    if (k in keyMap && !state.play.locked) {
      selectOption(keyMap[k]);
    } else if ((e.key === "Enter" || e.key === "ArrowRight") && state.play.locked) {
      e.preventDefault();
      nextQuestion();
    }
  });

  let pkCacheRestored = false;
  function ensurePkCacheRestored() {
    if (pkCacheRestored) return;
    pkCacheRestored = true;
    restorePkCache();
  }

  window.addEventListener("webhoc:view", (e) => {
    if (e.detail === "pk") {
      ensurePkCacheRestored();
      ensureConnected();
      render();
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    // Khôi phục trận PK đang dở (nếu lỡ mất mạng / tải lại trang)
    ensurePkCacheRestored();
    if (isViewActive()) render();
    // Kết nối sẵn để nhận thông báo mời PK bump lên và tự đồng bộ lại đáp án đã cache
    setTimeout(ensureConnected, 800);
  });
})();
