/* Presence: hiện danh sách người đang truy cập (tên do người dùng tự đặt)
 * Dùng máy chủ MQTT công cộng (HiveMQ) qua WebSocket bảo mật, không cần backend riêng.
 * - Mỗi tab gửi bản tin "retained" lên topic riêng: <ROOT>/presence/<clientId>
 * - Nhịp tim 20 giây/lần; ai quá 60 giây không có tín hiệu sẽ bị coi là đã rời.
 * - Khi đóng tab / mất kết nối: xóa bản tin retained (Last Will) để biến mất khỏi danh sách.
 */
(() => {
  "use strict";

  const BROKER_URL = "wss://broker.hivemq.com:8884/mqtt";
  const ROOT = "webhoc-shtt-hungiui999-7f3a9c";
  const TOPIC_PREFIX = ROOT + "/presence/";
  const HEARTBEAT_MS = 20000;
  const STALE_MS = 60000;
  const MAX_SKEW_MS = 90000;
  const NAME_KEY = "webhoc_presence_name";
  const MAX_NAME = 30;

  const VIEW_LABELS = {
    dashboard: "🏠 Tổng quan",
    study: "📖 Học bài",
    flashcards: "🃏 Thẻ ghi nhớ",
    quiz: "📝 Trắc nghiệm",
    gallery: "🖼️ Xem ảnh"
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cleanName(raw) {
    return String(raw || "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_NAME);
  }

  function getClientId() {
    let id = sessionStorage.getItem("webhoc_presence_cid");
    if (!id) {
      id = "c" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem("webhoc_presence_cid", id);
    }
    return id;
  }

  const me = {
    id: getClientId(),
    name: cleanName(localStorage.getItem(NAME_KEY)),
    view: "dashboard",
    joinedAt: Date.now()
  };

  const peers = new Map(); // id -> { name, view, joinedAt, lastSeen }
  let client = null;
  let heartbeatTimer = null;
  let pruneTimer = null;
  let connected = false;
  let panelOpen = false;
  let initialSyncDone = false;

  // ==================== UI ====================
  function injectStyles() {
    const css = `
      .pr-widget { position: fixed; right: 18px; bottom: 18px; z-index: 90; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font-family: inherit; }
      .pr-pill { display: inline-flex; align-items: center; gap: 8px; padding: 9px 14px; border-radius: 999px; border: 1px solid #bbf7d0; background: #ffffff; color: #0f172a; font-weight: 700; font-size: 0.88rem; cursor: pointer; box-shadow: 0 8px 22px rgba(15,23,42,0.16); }
      .pr-pill:hover { border-color: #15803d; }
      .pr-pill.pr-off { border-color: #e2e8f0; color: #64748b; }
      .pr-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 0 rgba(34,197,94,0.6); animation: prPulse 1.8s infinite; }
      .pr-off .pr-dot { background: #94a3b8; animation: none; }
      @keyframes prPulse { 0% { box-shadow: 0 0 0 0 rgba(34,197,94,0.55); } 70% { box-shadow: 0 0 0 8px rgba(34,197,94,0); } 100% { box-shadow: 0 0 0 0 rgba(34,197,94,0); } }
      .pr-panel { width: min(320px, calc(100vw - 36px)); max-height: 60vh; overflow-y: auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; box-shadow: 0 18px 42px rgba(15,23,42,0.2); padding: 14px; }
      .pr-panel-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 8px; }
      .pr-panel-head strong { font-size: 0.95rem; }
      .pr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
      .pr-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 10px; background: #f8fafc; border: 1px solid #f1f5f9; }
      .pr-item.pr-me { background: #eff6ff; border-color: #bfdbfe; }
      .pr-avatar { width: 32px; height: 32px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 800; font-size: 0.9rem; }
      .pr-meta { display: flex; flex-direction: column; min-width: 0; }
      .pr-name { font-weight: 700; font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pr-sub { font-size: 0.76rem; color: #64748b; }
      .pr-link { background: none; border: none; color: #1d4ed8; font-weight: 600; font-size: 0.8rem; cursor: pointer; padding: 2px 4px; }
      .pr-note { margin-top: 10px; font-size: 0.72rem; color: #94a3b8; line-height: 1.4; }
      .pr-toast-wrap { position: fixed; left: 50%; top: 74px; transform: translateX(-50%); z-index: 120; display: flex; flex-direction: column; gap: 8px; align-items: center; pointer-events: none; }
      .pr-toast { background: #0f172a; color: #fff; padding: 9px 16px; border-radius: 999px; font-size: 0.86rem; font-weight: 600; box-shadow: 0 10px 26px rgba(15,23,42,0.3); animation: prToast 3.6s ease forwards; }
      @keyframes prToast { 0% { opacity: 0; transform: translateY(-8px); } 10% { opacity: 1; transform: translateY(0); } 85% { opacity: 1; } 100% { opacity: 0; transform: translateY(-6px); } }
      .pr-modal { position: fixed; inset: 0; z-index: 130; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,0.6); backdrop-filter: blur(3px); }
      .pr-modal-box { width: min(420px, 100%); background: #fff; border-radius: 16px; padding: 22px; box-shadow: 0 24px 50px rgba(15,23,42,0.3); }
      .pr-modal-box h3 { font-size: 1.15rem; margin: 0 0 6px; }
      .pr-modal-box p { font-size: 0.88rem; color: #475569; margin: 0 0 14px; }
      .pr-input { width: 100%; padding: 11px 14px; border: 1.5px solid #cbd5e1; border-radius: 10px; font-size: 1rem; outline: none; font-family: inherit; }
      .pr-input:focus { border-color: #1d4ed8; box-shadow: 0 0 0 3px rgba(29,78,216,0.12); }
      .pr-modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
      .pr-err { color: #dc2626; font-size: 0.8rem; margin-top: 6px; min-height: 1em; }
      @media (max-width: 680px) {
        .pr-widget { right: 10px; bottom: 10px; }
        .pr-pill { padding: 7px 11px; font-size: 0.78rem; opacity: 0.92; }
        .pr-pill .pr-long { display: none; }
      }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
  }

  function colorFor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return "hsl(" + (h % 360) + ", 62%, 46%)";
  }

  function initial(name) {
    const t = (name || "?").trim();
    return t ? t[0].toUpperCase() : "?";
  }

  function sinceText(ts) {
    const m = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (m < 1) return "vừa vào";
    if (m < 60) return m + " phút";
    return Math.floor(m / 60) + " giờ " + (m % 60) + " phút";
  }

  let widget, pill, panel, toastWrap;

  function buildWidget() {
    widget = document.createElement("div");
    widget.className = "pr-widget";
    widget.innerHTML = `<div class="pr-panel" hidden></div><button class="pr-pill pr-off" type="button" aria-label="Người đang truy cập"><span class="pr-dot"></span><span class="pr-label">Đang kết nối...</span></button>`;
    document.body.appendChild(widget);
    pill = widget.querySelector(".pr-pill");
    panel = widget.querySelector(".pr-panel");
    toastWrap = document.createElement("div");
    toastWrap.className = "pr-toast-wrap";
    document.body.appendChild(toastWrap);

    pill.addEventListener("click", () => {
      panelOpen = !panelOpen;
      render();
    });
    document.addEventListener("click", (e) => {
      if (panelOpen && !widget.contains(e.target)) {
        panelOpen = false;
        render();
      }
    });
  }

  function onlineList() {
    const list = [{ id: me.id, name: me.name, view: me.view, joinedAt: me.joinedAt, isMe: true }];
    peers.forEach((p, id) => list.push({ id, name: p.name, view: p.view, joinedAt: p.joinedAt, isMe: false }));
    return list.sort((a, b) => (a.isMe ? -1 : b.isMe ? 1 : a.joinedAt - b.joinedAt));
  }

  function render() {
    if (!pill) return;
    const list = onlineList();
    const count = list.length;
    pill.classList.toggle("pr-off", !connected);
    pill.querySelector(".pr-label").innerHTML = connected
      ? count + '<span class="pr-long"> người</span> đang online'
      : "Đang kết nối...";

    panel.hidden = !panelOpen;
    if (!panelOpen) return;

    panel.innerHTML = `
      <div class="pr-panel-head">
        <strong>🟢 Đang truy cập (${count})</strong>
        <button class="pr-link" type="button" id="pr-rename">✏️ Đổi tên</button>
      </div>
      <ul class="pr-list">
        ${list
          .map(
            (p) => `
          <li class="pr-item ${p.isMe ? "pr-me" : ""}">
            <span class="pr-avatar" style="background:${colorFor(p.name + p.id)}">${esc(initial(p.name))}</span>
            <span class="pr-meta">
              <span class="pr-name">${esc(p.name || "Ẩn danh")}${p.isMe ? " (bạn)" : ""}</span>
              <span class="pr-sub">${esc(VIEW_LABELS[p.view] || "Đang xem")} · ${esc(sinceText(p.joinedAt))}</span>
            </span>
          </li>`
          )
          .join("")}
      </ul>
      <div class="pr-note">${connected ? "Cập nhật trực tiếp. Tên chỉ dùng để hiển thị, không lưu trên máy chủ riêng." : "Chưa kết nối được máy chủ trực tuyến, đang thử lại..."}</div>
    `;
    panel.querySelector("#pr-rename").addEventListener("click", (e) => {
      e.stopPropagation();
      askName(true);
    });
  }

  function toast(text) {
    if (!toastWrap) return;
    const el = document.createElement("div");
    el.className = "pr-toast";
    el.textContent = text;
    toastWrap.appendChild(el);
    setTimeout(() => el.remove(), 3700);
  }

  function askName(isRename) {
    return new Promise((resolve) => {
      const modal = document.createElement("div");
      modal.className = "pr-modal";
      modal.innerHTML = `
        <div class="pr-modal-box" role="dialog" aria-modal="true">
          <h3>${isRename ? "Đổi tên hiển thị" : "👋 Chào bạn! Bạn tên gì?"}</h3>
          <p>Tên này sẽ hiện cho những người khác đang mở cùng trang web.</p>
          <input class="pr-input" maxlength="${MAX_NAME}" placeholder="Nhập tên của bạn..." value="${esc(me.name)}" />
          <div class="pr-err"></div>
          <div class="pr-modal-actions">
            ${isRename ? `<button class="btn btn-ghost" type="button" data-act="cancel">Hủy</button>` : ""}
            <button class="btn btn-primary" type="button" data-act="ok">${isRename ? "Lưu" : "Vào học"}</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      const input = modal.querySelector(".pr-input");
      const err = modal.querySelector(".pr-err");
      setTimeout(() => input.focus(), 30);

      function done(save) {
        if (save) {
          const n = cleanName(input.value);
          if (!n) {
            err.textContent = "Vui lòng nhập tên (tối đa " + MAX_NAME + " ký tự).";
            input.focus();
            return;
          }
          me.name = n;
          localStorage.setItem(NAME_KEY, n);
          publishSelf();
          render();
        }
        modal.remove();
        resolve();
      }
      modal.querySelector('[data-act="ok"]').addEventListener("click", () => done(true));
      const cancel = modal.querySelector('[data-act="cancel"]');
      if (cancel) cancel.addEventListener("click", () => done(false));
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(true);
        if (e.key === "Escape" && isRename) done(false);
      });
    });
  }

  // ==================== MQTT ====================
  function selfPayload() {
    return JSON.stringify({ v: 1, name: me.name, view: me.view, joinedAt: me.joinedAt, ts: Date.now() });
  }

  function publishSelf() {
    if (!client || !connected || !me.name) return;
    client.publish(TOPIC_PREFIX + me.id, selfPayload(), { qos: 0, retain: true });
  }

  function clearSelf() {
    if (!client || !connected) return;
    try {
      client.publish(TOPIC_PREFIX + me.id, "", { qos: 0, retain: true });
    } catch (e) {
      // ignore
    }
  }

  function handleMessage(topic, payloadBuf) {
    if (!topic.startsWith(TOPIC_PREFIX)) return;
    const id = topic.slice(TOPIC_PREFIX.length);
    if (!id || id === me.id || id.length > 40) return;
    const text = payloadBuf ? payloadBuf.toString() : "";

    if (!text) {
      const p = peers.get(id);
      if (p) {
        peers.delete(id);
        if (initialSyncDone) toast("👋 " + p.name + " đã rời trang");
        render();
      }
      return;
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return;
    }
    if (!data || typeof data !== "object") return;
    const name = cleanName(data.name);
    const ts = Number(data.ts) || 0;
    if (!name) return;
    if (Math.abs(Date.now() - ts) > MAX_SKEW_MS) return; // bản tin cũ còn sót lại

    const isNew = !peers.has(id);
    peers.set(id, {
      name,
      view: VIEW_LABELS[data.view] ? data.view : "dashboard",
      joinedAt: Number(data.joinedAt) || Date.now(),
      lastSeen: Date.now()
    });
    if (isNew && initialSyncDone) toast("🟢 " + name + " vừa truy cập");
    render();
  }

  function prune() {
    const now = Date.now();
    let changed = false;
    peers.forEach((p, id) => {
      if (now - p.lastSeen > STALE_MS) {
        peers.delete(id);
        changed = true;
      }
    });
    if (changed || panelOpen) render();
  }

  function connect() {
    if (typeof window.mqtt === "undefined") {
      render();
      return;
    }
    client = window.mqtt.connect(BROKER_URL, {
      clientId: "webhoc_" + me.id,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
      will: { topic: TOPIC_PREFIX + me.id, payload: "", qos: 0, retain: true }
    });

    client.on("connect", () => {
      connected = true;
      initialSyncDone = false;
      client.subscribe(TOPIC_PREFIX + "+", { qos: 0 }, () => {
        publishSelf();
        setTimeout(() => {
          initialSyncDone = true;
        }, 2500);
      });
      render();
    });
    client.on("message", handleMessage);
    client.on("close", () => {
      connected = false;
      render();
    });
    client.on("offline", () => {
      connected = false;
      render();
    });
    client.on("error", () => {
      connected = false;
      render();
    });

    heartbeatTimer = setInterval(publishSelf, HEARTBEAT_MS);
    pruneTimer = setInterval(prune, 10000);

    window.addEventListener("pagehide", () => {
      clearSelf();
      try {
        client.end(true);
      } catch (e) {
        // ignore
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") publishSelf();
    });
  }

  window.addEventListener("webhoc:view", (e) => {
    me.view = e.detail;
    publishSelf();
    render();
  });

  async function start() {
    injectStyles();
    buildWidget();
    render();
    if (!me.name) await askName(false);
    connect();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
