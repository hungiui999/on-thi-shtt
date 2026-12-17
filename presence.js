/* Presence + Nhắn tin trực tiếp (Bump lên) + Tự động tải lại khi có bản mới trên main
 * Dùng máy chủ MQTT công cộng (HiveMQ) qua WebSocket bảo mật, không cần backend riêng.
 * - Presence (retained): <ROOT>/presence/<clientId>
 * - Nhắn riêng (non-retained): <ROOT>/dm/<targetClientId>
 * - Chat chung (non-retained): <ROOT>/chat/all
 * - Tự động kiểm tra version.json mỗi 30 giây và buộc tải lại trang nếu có bản mới.
 */
(() => {
  "use strict";

  const BROKER_URL = "wss://broker.hivemq.com:8884/mqtt";
  const ROOT = "webhoc-shtt-hungiui999-7f3a9c";
  const TOPIC_PREFIX = ROOT + "/presence/";
  const DM_PREFIX = ROOT + "/dm/";
  const GROUP_TOPIC = ROOT + "/chat/all";
  const HEARTBEAT_MS = 20000;
  const STALE_MS = 60000;
  const MAX_SKEW_MS = 90000;
  const UPDATE_CHECK_MS = 30000;
  const NAME_KEY = "webhoc_presence_name";
  const CHAT_CACHE_KEY = "webhoc_chat_cache_v1";
  const CHAT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_NAME = 30;
  const MAX_MSG = 300;
  const MAX_HISTORY = 50;

  const VIEW_LABELS = {
    dashboard: "🏠 Tổng quan",
    study: "📖 Học bài",
    flashcards: "🃏 Thẻ ghi nhớ",
    quiz: "📝 Trắc nghiệm",
    pk: "⚔️ Thi đấu PK",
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

  function cleanMsg(raw) {
    return String(raw || "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_MSG);
  }

  function getClientId() {
    let id = sessionStorage.getItem("webhoc_presence_cid");
    if (!id) {
      id = "c" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem("webhoc_presence_cid", id);
    }
    return id;
  }

  function fmtTime(ts) {
    const d = new Date(ts || Date.now());
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function playTing() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1174, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
    } catch (e) {
      // Autoplay bị trình duyệt chặn -> bỏ qua nhẹ nhàng
    }
  }

  const me = {
    id: getClientId(),
    name: cleanName(localStorage.getItem(NAME_KEY)),
    view: "dashboard",
    joinedAt: Date.now()
  };

  const peers = new Map(); // id -> { name, view, joinedAt, lastSeen }
  const threads = new Map(); // threadKey ("all" | peerId) -> [{ fromId, fromName, text, ts, mine }]
  const unreadByThread = new Map(); // threadKey -> number
  const seenMsgIds = new Set();

  let client = null;
  let connected = false;
  let panelOpen = false;
  let activeThread = null; // null (list) | "all" | peerId
  let initialSyncDone = false;
  let updateBannerShown = false;

  // ==================== AUTO-RELOAD KHI CÓ CODE MỚI TRÊN MAIN ====================
  function cleanVersionQueryParam() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("v") && window.APP_VERSION && url.searchParams.get("v") === window.APP_VERSION) {
        url.searchParams.delete("v");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      }
    } catch (e) {
      // ignore
    }
  }

  function showUpdateBanner(newVer, autoReload) {
    if (updateBannerShown) return;
    updateBannerShown = true;
    const bar = document.createElement("div");
    bar.className = "pr-update-bar";
    bar.innerHTML = autoReload
      ? `<span>🔄 Đã có bản cập nhật mới (${esc(newVer)}) — Đang tự động tải lại...</span>`
      : `<span>🔄 Đã có bản cập nhật mới (${esc(newVer)}).</span><button type="button" class="pr-update-btn">Tải lại ngay</button>`;
    document.body.appendChild(bar);
    const btn = bar.querySelector(".pr-update-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        window.location.replace(window.location.pathname + "?v=" + encodeURIComponent(newVer) + "&t=" + Date.now() + window.location.hash);
      });
    }
  }

  async function checkForUpdate() {
    if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return;
    if (!window.APP_VERSION) return;
    try {
      const res = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const remoteVer = data && typeof data.version === "string" ? data.version.trim() : "";
      if (!remoteVer || remoteVer === window.APP_VERSION) return;

      const alreadyTried = sessionStorage.getItem("webhoc_reloaded_for") === remoteVer;
      if (alreadyTried) {
        showUpdateBanner(remoteVer, false);
        return;
      }
      sessionStorage.setItem("webhoc_reloaded_for", remoteVer);
      showUpdateBanner(remoteVer, true);
      setTimeout(() => {
        window.location.replace(window.location.pathname + "?v=" + encodeURIComponent(remoteVer) + window.location.hash);
      }, 1200);
    } catch (e) {
      // Bỏ qua nếu đang mất mạng
    }
  }

  // ==================== STYLES ====================
  function injectStyles() {
    const css = `
      .pr-widget { position: fixed; right: 18px; bottom: 18px; z-index: 90; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font-family: inherit; }
      .pr-pill { position: relative; display: inline-flex; align-items: center; gap: 8px; padding: 9px 14px; border-radius: 999px; border: 1px solid #bbf7d0; background: #ffffff; color: #0f172a; font-weight: 700; font-size: 0.88rem; cursor: pointer; box-shadow: 0 8px 22px rgba(15,23,42,0.16); }
      .pr-pill:hover { border-color: #15803d; }
      .pr-pill.pr-off { border-color: #e2e8f0; color: #64748b; }
      .pr-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 0 rgba(34,197,94,0.6); animation: prPulse 1.8s infinite; }
      .pr-off .pr-dot { background: #94a3b8; animation: none; }
      .pr-unread-badge { background: #dc2626; color: #fff; font-size: 0.72rem; font-weight: 800; padding: 1px 6px; border-radius: 999px; line-height: 1.4; }
      @keyframes prPulse { 0% { box-shadow: 0 0 0 0 rgba(34,197,94,0.55); } 70% { box-shadow: 0 0 0 8px rgba(34,197,94,0); } 100% { box-shadow: 0 0 0 0 rgba(34,197,94,0); } }

      .pr-panel { width: min(350px, calc(100vw - 24px)); max-height: 70vh; display: flex; flex-direction: column; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; box-shadow: 0 18px 42px rgba(15,23,42,0.22); overflow: hidden; }
      .pr-panel[hidden] { display: none !important; }
      .pr-panel-inner { padding: 14px; overflow-y: auto; }
      .pr-panel-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 6px; flex-wrap: wrap; }
      .pr-panel-head strong { font-size: 0.94rem; }
      .pr-head-actions { display: flex; gap: 6px; align-items: center; }
      .pr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
      .pr-item { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 10px; background: #f8fafc; border: 1px solid #f1f5f9; }
      .pr-item.pr-me { background: #eff6ff; border-color: #bfdbfe; }
      .pr-avatar { width: 32px; height: 32px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 800; font-size: 0.9rem; }
      .pr-meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }
      .pr-name { font-weight: 700; font-size: 0.87rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pr-sub { font-size: 0.75rem; color: #64748b; }
      .pr-link { background: none; border: none; color: #1d4ed8; font-weight: 600; font-size: 0.8rem; cursor: pointer; padding: 3px 6px; border-radius: 6px; }
      .pr-link:hover { background: #eff6ff; }
      .pr-msg-btn { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; border-radius: 8px; padding: 4px 9px; font-size: 0.76rem; font-weight: 700; cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
      .pr-msg-btn:hover { background: #1d4ed8; color: #fff; border-color: #1d4ed8; }
      .pr-note { margin-top: 10px; font-size: 0.72rem; color: #94a3b8; line-height: 1.4; }

      /* Chat thread inside panel */
      .pr-chat-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
      .pr-chat-title { flex: 1; min-width: 0; font-weight: 700; font-size: 0.9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pr-chat-msgs { height: 260px; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #fcfdff; }
      .pr-chat-empty { margin: auto; text-align: center; font-size: 0.82rem; color: #94a3b8; padding: 16px; }
      .pr-bubble-row { display: flex; flex-direction: column; max-width: 86%; }
      .pr-bubble-row.mine { align-self: flex-end; align-items: flex-end; }
      .pr-bubble-row.theirs { align-self: flex-start; align-items: flex-start; }
      .pr-bubble-meta { font-size: 0.7rem; color: #64748b; margin-bottom: 2px; padding: 0 4px; }
      .pr-bubble { padding: 8px 11px; border-radius: 12px; font-size: 0.86rem; line-height: 1.42; word-break: break-word; }
      .pr-bubble-row.mine .pr-bubble { background: #1d4ed8; color: #fff; border-bottom-right-radius: 3px; }
      .pr-bubble-row.theirs .pr-bubble { background: #e2e8f0; color: #0f172a; border-bottom-left-radius: 3px; }
      .pr-chat-form { display: flex; gap: 6px; padding: 9px 10px; border-top: 1px solid #e2e8f0; background: #fff; }
      .pr-chat-input { flex: 1; min-width: 0; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.86rem; outline: none; font-family: inherit; }
      .pr-chat-input:focus { border-color: #1d4ed8; }
      .pr-chat-send { padding: 8px 13px; border: none; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 700; font-size: 0.84rem; cursor: pointer; }
      .pr-chat-send:hover { background: #1e40af; }

      /* Bump-up popup notification */
      .pr-bump-stack { position: fixed; top: 72px; right: 18px; z-index: 125; display: flex; flex-direction: column; gap: 10px; width: min(350px, calc(100vw - 24px)); pointer-events: none; }
      .pr-bump-card { pointer-events: auto; background: #ffffff; border: 2px solid #2563eb; border-radius: 14px; box-shadow: 0 18px 40px rgba(29, 78, 216, 0.24); padding: 12px 14px; animation: prBumpIn 0.42s cubic-bezier(0.22, 1.35, 0.36, 1) forwards; }
      @keyframes prBumpIn {
        0% { opacity: 0; transform: translateY(-18px) scale(0.92); }
        65% { opacity: 1; transform: translateY(3px) scale(1.02); }
        100% { opacity: 1; transform: translateY(0) scale(1); }
      }
      .pr-bump-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
      .pr-bump-sender { font-weight: 800; font-size: 0.88rem; color: #0f172a; }
      .pr-bump-tag { font-size: 0.72rem; font-weight: 700; color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; padding: 1px 7px; border-radius: 999px; }
      .pr-bump-close { margin-left: auto; background: none; border: none; color: #64748b; font-size: 1rem; cursor: pointer; padding: 2px 5px; line-height: 1; }
      .pr-bump-close:hover { color: #0f172a; }
      .pr-bump-body { font-size: 0.9rem; color: #0f172a; background: #f8fafc; border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; word-break: break-word; line-height: 1.45; }
      .pr-bump-reply { display: flex; gap: 6px; }
      .pr-bump-reply input { flex: 1; min-width: 0; padding: 6px 9px; border: 1px solid #cbd5e1; border-radius: 7px; font-size: 0.82rem; outline: none; font-family: inherit; }
      .pr-bump-reply input:focus { border-color: #1d4ed8; }
      .pr-bump-reply button { padding: 6px 10px; border: none; border-radius: 7px; background: #1d4ed8; color: #fff; font-weight: 700; font-size: 0.8rem; cursor: pointer; }
      .pr-bump-reply .pr-bump-open { background: #f1f5f9; color: #334155; }

      .pr-toast-wrap { position: fixed; left: 50%; top: 74px; transform: translateX(-50%); z-index: 120; display: flex; flex-direction: column; gap: 8px; align-items: center; pointer-events: none; }
      .pr-toast { background: #0f172a; color: #fff; padding: 9px 16px; border-radius: 999px; font-size: 0.86rem; font-weight: 600; box-shadow: 0 10px 26px rgba(15,23,42,0.3); animation: prToast 3.6s ease forwards; }
      @keyframes prToast { 0% { opacity: 0; transform: translateY(-8px); } 10% { opacity: 1; transform: translateY(0); } 85% { opacity: 1; } 100% { opacity: 0; transform: translateY(-6px); } }

      .pr-update-bar { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 150; background: #1e3a8a; color: #fff; padding: 10px 18px; border-radius: 999px; box-shadow: 0 12px 32px rgba(15,23,42,0.32); display: flex; align-items: center; gap: 12px; font-size: 0.88rem; font-weight: 700; }
      .pr-update-btn { background: #fff; color: #1e3a8a; border: none; border-radius: 999px; padding: 5px 12px; font-weight: 800; font-size: 0.8rem; cursor: pointer; }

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
        .pr-pill { padding: 7px 11px; font-size: 0.78rem; opacity: 0.94; }
        .pr-pill .pr-long { display: none; }
        .pr-bump-stack { top: 12px; right: 12px; left: 12px; width: auto; }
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

  function totalUnread() {
    let sum = 0;
    unreadByThread.forEach((n) => (sum += n));
    return sum;
  }

  function saveChatCache() {
    try {
      const obj = { savedAt: Date.now(), threads: {}, unread: {} };
      threads.forEach((arr, k) => {
        obj.threads[k] = arr.slice(-MAX_HISTORY);
      });
      unreadByThread.forEach((v, k) => {
        if (v > 0) obj.unread[k] = v;
      });
      localStorage.setItem(CHAT_CACHE_KEY, JSON.stringify(obj));
    } catch (e) {
      // ignore
    }
  }

  function restoreChatCache() {
    try {
      const raw = localStorage.getItem(CHAT_CACHE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || Date.now() - (Number(data.savedAt) || 0) > CHAT_CACHE_TTL_MS) {
        localStorage.removeItem(CHAT_CACHE_KEY);
        return;
      }
      if (data.threads && typeof data.threads === "object") {
        Object.keys(data.threads).forEach((k) => {
          if (Array.isArray(data.threads[k])) threads.set(k, data.threads[k].slice(-MAX_HISTORY));
        });
      }
      if (data.unread && typeof data.unread === "object") {
        Object.keys(data.unread).forEach((k) => {
          const n = Number(data.unread[k]) || 0;
          if (n > 0) unreadByThread.set(k, n);
        });
      }
    } catch (e) {
      // ignore
    }
  }

  function pushToThread(threadKey, msg) {
    if (!threads.has(threadKey)) threads.set(threadKey, []);
    const arr = threads.get(threadKey);
    arr.push(msg);
    if (arr.length > MAX_HISTORY) arr.shift();
    saveChatCache();
  }

  let widget, pill, panel, toastWrap, bumpStack;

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

    bumpStack = document.createElement("div");
    bumpStack.className = "pr-bump-stack";
    document.body.appendChild(bumpStack);

    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      panelOpen = !panelOpen;
      if (panelOpen && activeThread) unreadByThread.set(activeThread, 0);
      render();
    });
    document.addEventListener("click", (e) => {
      if (panelOpen && !widget.contains(e.target) && !e.target.closest(".pr-bump-card")) {
        panelOpen = false;
        render();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && panelOpen) {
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

  function openChat(threadKey) {
    activeThread = threadKey;
    panelOpen = true;
    unreadByThread.set(threadKey, 0);
    saveChatCache();
    render();
    const inp = panel.querySelector(".pr-chat-input");
    if (inp) setTimeout(() => inp.focus(), 20);
  }

  function sendChatMessage(threadKey, rawText) {
    const text = cleanMsg(rawText);
    if (!text || !client || !connected || !me.name) return false;
    const msgId = me.id + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    seenMsgIds.add(msgId);
    const payload = {
      v: 1,
      id: msgId,
      fromId: me.id,
      fromName: me.name,
      toId: threadKey === "all" ? "all" : threadKey,
      text,
      ts: Date.now()
    };
    const topic = threadKey === "all" ? GROUP_TOPIC : DM_PREFIX + threadKey;
    client.publish(topic, JSON.stringify(payload), { qos: 0, retain: false });
    pushToThread(threadKey, { fromId: me.id, fromName: me.name, text, ts: payload.ts, mine: true });
    render();
    return true;
  }

  function showBumpNotification(threadKey, msg) {
    if (!bumpStack) return;
    playTing();

    const isGroup = threadKey === "all";
    const card = document.createElement("div");
    card.className = "pr-bump-card";
    card.innerHTML = `
      <div class="pr-bump-head">
        <span class="pr-avatar" style="width:28px;height:28px;font-size:0.8rem;background:${colorFor(msg.fromName + msg.fromId)}">${esc(initial(msg.fromName))}</span>
        <span class="pr-bump-sender">${esc(msg.fromName)}</span>
        <span class="pr-bump-tag">${isGroup ? "📢 Chat chung" : "💬 Nhắn riêng"}</span>
        <button type="button" class="pr-bump-close" aria-label="Đóng">✕</button>
      </div>
      <div class="pr-bump-body">${esc(msg.text)}</div>
      <form class="pr-bump-reply">
        <input type="text" maxlength="${MAX_MSG}" placeholder="Trả lời nhanh..." />
        <button type="submit">Gửi</button>
        <button type="button" class="pr-bump-open" title="Mở khung chat">Mở</button>
      </form>
    `;

    // Giới hạn tối đa 3 thẻ bump cùng lúc
    while (bumpStack.children.length >= 3) {
      bumpStack.firstElementChild.remove();
    }
    bumpStack.appendChild(card);

    let timer = setTimeout(() => card.remove(), 12000);
    const input = card.querySelector("input");
    input.addEventListener("focus", () => clearTimeout(timer));
    input.addEventListener("keydown", (e) => e.stopPropagation());

    card.querySelector(".pr-bump-close").addEventListener("click", () => {
      clearTimeout(timer);
      card.remove();
    });
    card.querySelector(".pr-bump-open").addEventListener("click", () => {
      clearTimeout(timer);
      card.remove();
      openChat(threadKey);
    });
    card.querySelector(".pr-bump-reply").addEventListener("submit", (e) => {
      e.preventDefault();
      if (sendChatMessage(threadKey, input.value)) {
        clearTimeout(timer);
        card.remove();
        toast("✓ Đã gửi trả lời tới " + (isGroup ? "Chat chung" : msg.fromName));
      }
    });
  }

  function render() {
    if (!pill) return;
    const list = onlineList();
    const count = list.length;
    const unread = totalUnread();

    pill.classList.toggle("pr-off", !connected);
    const labelHtml = connected
      ? count + '<span class="pr-long"> người</span> đang online' + (unread > 0 ? ` <span class="pr-unread-badge">${unread}</span>` : "")
      : "Đang kết nối...";
    pill.querySelector(".pr-label").innerHTML = labelHtml;

    panel.hidden = !panelOpen;
    if (!panelOpen) return;

    if (activeThread !== null) {
      const isGroup = activeThread === "all";
      const peer = !isGroup ? peers.get(activeThread) : null;
      const title = isGroup ? "📢 Chat chung (mọi người)" : "💬 " + (peer ? peer.name : "Người dùng đã rời");
      const msgs = threads.get(activeThread) || [];

      panel.innerHTML = `
        <div class="pr-chat-head">
          <button type="button" class="pr-link" id="pr-chat-back">← Danh sách</button>
          <span class="pr-chat-title">${esc(title)}</span>
          <button type="button" class="pr-bump-close" id="pr-panel-close" aria-label="Đóng">✕</button>
        </div>
        <div class="pr-chat-msgs" id="pr-chat-scroll">
          ${
            msgs.length
              ? msgs
                  .map(
                    (m) => `
              <div class="pr-bubble-row ${m.mine ? "mine" : "theirs"}">
                <span class="pr-bubble-meta">${m.mine ? "Bạn" : esc(m.fromName)} · ${fmtTime(m.ts)}</span>
                <div class="pr-bubble">${esc(m.text)}</div>
              </div>`
                  )
                  .join("")
              : `<div class="pr-chat-empty">${isGroup ? "Gửi tin nhắn để tất cả người đang online đều thấy bump lên." : "Gửi tin nhắn riêng — người nhận sẽ thấy tin nhắn bump lên ngay lập tức."}</div>`
          }
        </div>
        <form class="pr-chat-form" id="pr-chat-form">
          <input class="pr-chat-input" maxlength="${MAX_MSG}" placeholder="${connected ? "Nhập tin nhắn..." : "Đang kết nối..."}" ${connected ? "" : "disabled"} />
          <button class="pr-chat-send" type="submit" ${connected ? "" : "disabled"}>Gửi</button>
        </form>
      `;

      const scroller = panel.querySelector("#pr-chat-scroll");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;

      panel.querySelector("#pr-chat-back").addEventListener("click", (e) => {
        e.stopPropagation();
        activeThread = null;
        render();
      });
      panel.querySelector("#pr-panel-close").addEventListener("click", (e) => {
        e.stopPropagation();
        panelOpen = false;
        render();
      });

      const chatInput = panel.querySelector(".pr-chat-input");
      chatInput.addEventListener("keydown", (e) => e.stopPropagation());
      panel.querySelector("#pr-chat-form").addEventListener("submit", (e) => {
        e.preventDefault();
        if (sendChatMessage(activeThread, chatInput.value)) {
          const inp = panel.querySelector(".pr-chat-input");
          if (inp) inp.focus();
        }
      });
      return;
    }

    const groupUnread = unreadByThread.get("all") || 0;

    panel.innerHTML = `
      <div class="pr-panel-inner">
        <div class="pr-panel-head">
          <strong>🟢 Đang truy cập (${count})</strong>
          <div class="pr-head-actions">
            <button class="pr-msg-btn" type="button" id="pr-open-group">📢 Chat chung${groupUnread ? ` <span class="pr-unread-badge">${groupUnread}</span>` : ""}</button>
            <button class="pr-link" type="button" id="pr-rename">✏️ Đổi tên</button>
            <button class="pr-bump-close" type="button" id="pr-panel-close" aria-label="Đóng">✕</button>
          </div>
        </div>
        <ul class="pr-list">
          ${list
            .map((p) => {
              const u = unreadByThread.get(p.id) || 0;
              return `
            <li class="pr-item ${p.isMe ? "pr-me" : ""}">
              <span class="pr-avatar" style="background:${colorFor(p.name + p.id)}">${esc(initial(p.name))}</span>
              <span class="pr-meta">
                <span class="pr-name">${esc(p.name || "Ẩn danh")}${p.isMe ? " (bạn)" : ""}</span>
                <span class="pr-sub">${esc(VIEW_LABELS[p.view] || "Đang xem")} · ${esc(sinceText(p.joinedAt))}</span>
              </span>
              ${
                p.isMe
                  ? ""
                  : `<button class="pr-msg-btn" type="button" data-dm-id="${esc(p.id)}">💬 Nhắn${u ? ` <span class="pr-unread-badge">${u}</span>` : ""}</button>`
              }
            </li>`;
            })
            .join("")}
        </ul>
        <div class="pr-note">${connected ? "Bấm 💬 Nhắn để gửi tin trực tiếp — tin nhắn sẽ bump lên màn hình người nhận." : "Chưa kết nối được máy chủ trực tuyến, đang thử lại..."}</div>
      </div>
    `;

    panel.querySelector("#pr-rename").addEventListener("click", (e) => {
      e.stopPropagation();
      askName(true);
    });
    panel.querySelector("#pr-panel-close").addEventListener("click", (e) => {
      e.stopPropagation();
      panelOpen = false;
      render();
    });
    panel.querySelector("#pr-open-group").addEventListener("click", (e) => {
      e.stopPropagation();
      openChat("all");
    });
    panel.querySelectorAll("[data-dm-id]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openChat(btn.dataset.dmId);
      })
    );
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
          <p>Tên này sẽ hiện cho những người khác đang mở cùng trang web để dễ nhắn tin.</p>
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

  function handleIncomingChat(topic, text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return;
    }
    if (!data || typeof data !== "object") return;
    if (!data.fromId || data.fromId === me.id) return;
    if (data.id && seenMsgIds.has(data.id)) return;
    if (data.id) seenMsgIds.add(data.id);

    const fromName = cleanName(data.fromName) || "Người dùng";
    const msgText = cleanMsg(data.text);
    if (!msgText) return;

    const isGroup = topic === GROUP_TOPIC;
    const threadKey = isGroup ? "all" : data.fromId;
    const msg = {
      fromId: data.fromId,
      fromName,
      text: msgText,
      ts: Number(data.ts) || Date.now(),
      mine: false
    };
    pushToThread(threadKey, msg);

    const viewingThisThread = panelOpen && activeThread === threadKey;
    if (!viewingThisThread) {
      unreadByThread.set(threadKey, (unreadByThread.get(threadKey) || 0) + 1);
      saveChatCache();
      showBumpNotification(threadKey, msg);
    } else {
      playTing();
    }
    render();
  }

  function handleMessage(topic, payloadBuf) {
    const text = payloadBuf ? payloadBuf.toString() : "";
    if (topic === GROUP_TOPIC || topic === DM_PREFIX + me.id) {
      if (text) handleIncomingChat(topic, text);
      return;
    }

    if (!topic.startsWith(TOPIC_PREFIX)) return;
    const id = topic.slice(TOPIC_PREFIX.length);
    if (!id || id === me.id || id.length > 40) return;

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
    if (Math.abs(Date.now() - ts) > MAX_SKEW_MS) return;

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
      client.subscribe([TOPIC_PREFIX + "+", DM_PREFIX + me.id, GROUP_TOPIC], { qos: 0 }, () => {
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

    setInterval(publishSelf, HEARTBEAT_MS);
    setInterval(prune, 10000);

    window.addEventListener("pagehide", () => {
      clearSelf();
      try {
        client.end(true);
      } catch (e) {
        // ignore
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        publishSelf();
        checkForUpdate();
      }
    });
  }

  window.addEventListener("webhoc:view", (e) => {
    me.view = e.detail;
    publishSelf();
    render();
  });

  async function start() {
    cleanVersionQueryParam();
    restoreChatCache();
    injectStyles();
    buildWidget();
    render();
    setInterval(checkForUpdate, UPDATE_CHECK_MS);
    setTimeout(checkForUpdate, 5000);
    if (!me.name) await askName(false);
    connect();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
