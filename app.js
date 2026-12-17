(() => {
  "use strict";

  const STORAGE_KEY = "webhoc_shtt_v1";
  const PAGES = window.PAGES_DATA || [];
  const LESSONS = window.LESSONS_DATA || [];
  const TABLES = window.CHEATSHEET_TABLES || [];
  const FLASHCARDS = window.FLASHCARDS_DATA || [];
  const QUESTIONS = window.QUESTIONS_DATA || [];
  // Ngân hàng đề kiểm tra (từ tài liệu Google Drive) — không gắn trang sách
  const BANK = window.BANK_DATA || { topics: {}, sets: {}, questions: [] };
  const BANK_TOPICS = BANK.topics || {};
  const BANK_QS = (BANK.questions || []).map((q) => Object.assign({}, q, { kind: "bank", page: null, lessonId: null, type: "bank", isHighlight: false }));
  const ALL_QS = QUESTIONS.concat(BANK_QS);
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  const PAGE_MAP = new Map(PAGES.map((p) => [p.page, p]));
  const LESSON_MAP = new Map(LESSONS.map((l) => [l.id, l]));
  const QUESTION_MAP = new Map(ALL_QS.map((q) => [q.id, q]));

  function qGroupKey(q) {
    return q.kind === "bank" ? "bank:" + q.topic : q.lessonId;
  }

  function qGroupLabel(q) {
    if (q.kind === "bank") return "🏫 Ngân hàng đề · " + (BANK_TOPICS[q.topic] || "Khác");
    const l = LESSON_MAP.get(q.lessonId);
    return l ? l.unit + ": " + l.title : "";
  }

  function toSessionItem(q, shuffle) {
    const indexedOpts = q.options.map((text, idx) => ({ text, isRight: idx === q.answer }));
    const finalOpts = shuffle ? shuffleArray(indexedOpts) : indexedOpts;
    return {
      id: q.id,
      kind: q.kind || "book",
      topic: q.topic || null,
      lessonId: q.lessonId,
      page: q.page,
      type: q.type,
      isHighlight: q.isHighlight,
      question: q.question,
      options: finalOpts.map((o) => o.text),
      answer: finalOpts.findIndex((o) => o.isRight),
      explanation: q.explanation,
      doubt: q.doubt || "",
      selected: null,
      locked: false
    };
  }

  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Tự động gạch chân các ý chính (mốc thời hạn, con số, điều luật, từ khóa loại trừ & khái niệm cốt lõi)
  const KP_WARN_RE = /(\b(?:tháng thứ\s*\d+|tối đa\s*\d+\s*(?:năm|tháng|lần)|24\s*giờ\s*ngày\s*31\s*tháng\s*12|01\/07\/2006|50\/2005\/QH11|\d+(?:[.,]\d+)?\s*(?:%|năm|tháng|ngày|giờ|lần|triệu USD|tỷ đồng|quốc gia)|2\/3|1\/3|1777|1952|KHÔNG|BẮT BUỘC|VÔ THỜI HẠN|CHỨNG CỨ|PHÁP LÝ|THƯƠNG MẠI|NHÀ NƯỚC|ĐÃ RÚT|TỪ CHỐI|CHƯA TỪNG ĐƯỢC NỘP|HÌNH THỨC|NỘI DUNG|PHẦN LỚN NHẤT|ĐỔI MỚI MẠNH MẼ NHẤT|CẤP VĂN BẰNG BẢO HỘ|SỬ DỤNG HỢP PHÁP|BẢO MẬT|LẬP THÀNH VĂN BẢN|MUA)\b|vô thời hạn|không phải là hiểu biết thông thường|không được thẩm định nội dung|không trở thành chủ sở hữu|không có quyền chiếm hữu|không cần phải có văn bằng bảo hộ|không cần văn bằng bảo hộ|không bảo hộ nội dung|không mất tính mới|mất tính mới|không được phép|không trả nhuận bút|ngoại trừ)/gu;

  const KP_MAIN_RE = /(Khoản\s+\d+\s+Điều\s+\d+|Điều\s+\d+(?:\s+Luật\s+SHTT|\s+BLDS)?|Thông tư\s+\d+\/\d+(?:\/[A-Z0-9\-]+)?|Nghị định\s+(?:số\s+)?\d+\/\d+(?:\/[A-Z0-9\-]+)?|Thỏa ước TRIPS|Hiệp định Thương mại Việt[–-]Mỹ|tính mới thương mại|tính mới|trình độ sáng tạo|tính sáng tạo|khả năng áp dụng công nghiệp|tính nguyên gốc|khả năng phân biệt|hình thức thể hiện|tài sản vô hình|duy trì hiệu lực|gia hạn hiệu lực|chấm dứt hiệu lực|hủy bỏ hiệu lực|nguyên tắc nộp đơn đầu tiên|nguyên tắc ưu tiên|thẩm định hình thức|thẩm định nội dung|thẩm định lại|nhãn hiệu nổi tiếng|nhãn hiệu tập thể|nhãn hiệu chứng nhận|nhãn hiệu liên kết|tên thương mại|chỉ dẫn địa lý|bí mật kinh doanh|kiểu dáng công nghiệp|thiết kế bố trí|giải pháp hữu ích|quyền nhân thân|quyền tài sản|tương đương sinh học|cảnh giác dược|thử nghiệm lâm sàng(?:\s+pha\s+\d)?|GMP[\s\-–]+(?:WHO|EU)|USPTO|WHO[\-–]UMC|VCPMC|CISAC|first to file|first to use|dễ nhận biết,\s*dễ ghi nhớ|khác biệt đáng kể|đại diện hợp pháp tại Việt Nam|Sổ đăng ký quốc gia|Công báo SHCN|Cục Bản quyền tác giả|Bộ Khoa học và Công nghệ|Bộ Văn hóa, Thể thao và Du lịch|Bộ Nông nghiệp và Phát triển nông thôn|Honda DREAM II|Humphry Davy|hãng bia BASS|Colgate|Unilever|Truyện Kiều|Tình thôi xót xa)/giu;

  function formatKeyPoints(raw) {
    let html = esc(raw);
    const tokens = [];
    const protect = (match, cls) => {
      const idx = tokens.length;
      tokens.push(`<u class="${cls}">${match}</u>`);
      return `\u0000KP${idx}\u0000`;
    };
    // Hỗ trợ cú pháp đánh dấu tường minh nếu có
    html = html.replace(/!!(.+?)!!/g, (_, m) => protect(m, "kp kp-warn"));
    html = html.replace(/==(.+?)==/g, (_, m) => protect(m, "kp"));
    // Gạch chân đỏ: mốc thời hạn, số liệu, từ khóa bẫy/loại trừ
    html = html.replace(KP_WARN_RE, (m) => protect(m, "kp kp-warn"));
    // Gạch chân xanh: điều luật, khái niệm cốt lõi, vụ án/ví dụ
    html = html.replace(KP_MAIN_RE, (m) => protect(m, "kp"));
    return html.replace(/\u0000KP(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  }

  let underlineEnabled = localStorage.getItem("webhoc_underline_kp") !== "0";
  function applyUnderlineMode() {
    document.body.classList.toggle("no-kp-underline", !underlineEnabled);
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          completedLessons: Array.isArray(parsed.completedLessons) ? parsed.completedLessons : [],
          knownFlashcards: Array.isArray(parsed.knownFlashcards) ? parsed.knownFlashcards : [],
          correctIds: Array.isArray(parsed.correctIds) ? parsed.correctIds : [],
          wrongIds: Array.isArray(parsed.wrongIds) ? parsed.wrongIds : [],
          flaggedIds: Array.isArray(parsed.flaggedIds) ? parsed.flaggedIds : [],
          examHistory: Array.isArray(parsed.examHistory) ? parsed.examHistory : []
        };
      }
    } catch (e) {
      // Ignore storage parse error
    }
    return {
      completedLessons: [],
      knownFlashcards: [],
      correctIds: [],
      wrongIds: [],
      flaggedIds: [],
      examHistory: []
    };
  }

  const state = {
    view: "dashboard",
    progress: loadProgress(),
    study: {
      lessonId: LESSONS[0] ? LESSONS[0].id : null,
      subTab: "lesson", // 'lesson' | 'tables'
      showImagePane: true,
      currentPage: 18,
      paneZoom: 100
    },
    flashcards: {
      lessonFilter: "all",
      onlyUnknown: false,
      onlyHighlight: false,
      cards: [],
      index: 0,
      flipped: false
    },
    quiz: {
      phase: "setup", // 'setup' | 'active' | 'results'
      config: {
        mode: "practice", // 'practice' | 'exam'
        source: "all", // 'all' | 'lessons' | 'highlight' | 'timeline' | 'case' | 'distinction' | 'wrong' | 'flagged'
        selectedLessons: LESSONS.map((l) => l.id),
        bankTopics: Object.keys(BANK_TOPICS),
        ids: [],
        count: 20,
        minutes: 25,
        shuffleQuestions: true,
        shuffleOptions: true,
        showRefImageInPractice: false
      },
      session: null,
      timerId: null
    },
    gallery: {
      search: "",
      filter: "all" // 'all' | 'b2' | 'b3' | 'annotated'
    },
    modal: {
      open: false,
      page: 18,
      zoom: 100
    }
  };

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
    } catch (e) {
      // Ignore quota errors
    }
  }

  const SESSION_KEY = "webhoc_ui_session_v1";
  let restoringSession = false;

  function saveUiSession() {
    if (restoringSession) return;
    try {
      const payload = {
        savedAt: Date.now(),
        view: state.view,
        study: state.study,
        gallery: state.gallery,
        flashcards: {
          lessonFilter: state.flashcards.lessonFilter,
          onlyUnknown: state.flashcards.onlyUnknown,
          onlyHighlight: state.flashcards.onlyHighlight,
          cardIds: state.flashcards.cards.map((c) => c.id),
          index: state.flashcards.index,
          flipped: state.flashcards.flipped
        },
        quiz: {
          phase: state.quiz.phase,
          config: state.quiz.config,
          session: state.quiz.session
            ? Object.assign({}, state.quiz.session, { savedAt: Date.now() })
            : null
        }
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (e) {
      // Ignore storage quota errors
    }
  }

  function startExamCountdownIfNeeded() {
    clearQuizTimer();
    const sess = state.quiz.session;
    if (!sess || sess.mode !== "exam" || sess.submitted || state.quiz.phase !== "active") return;
    state.quiz.timerId = setInterval(() => {
      if (!state.quiz.session || state.quiz.phase !== "active") {
        clearQuizTimer();
        return;
      }
      state.quiz.session.remainingSec--;
      const timerEl = document.getElementById("quiz-timer-display");
      if (timerEl) timerEl.textContent = "⏱️ " + formatDuration(state.quiz.session.remainingSec);
      if (state.quiz.session.remainingSec <= 0) {
        submitQuizSession();
      }
    }, 1000);
  }

  function restoreUiSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return false;
      restoringSession = true;

      if (data.study && typeof data.study === "object") {
        if (data.study.lessonId && LESSON_MAP.has(data.study.lessonId)) state.study.lessonId = data.study.lessonId;
        if (data.study.subTab === "lesson" || data.study.subTab === "tables") state.study.subTab = data.study.subTab;
        if (typeof data.study.showImagePane === "boolean") state.study.showImagePane = data.study.showImagePane;
        if (PAGE_MAP.has(Number(data.study.currentPage))) state.study.currentPage = Number(data.study.currentPage);
        if (typeof data.study.paneZoom === "number") state.study.paneZoom = Math.min(220, Math.max(60, data.study.paneZoom));
      }

      if (data.gallery && typeof data.gallery === "object") {
        if (typeof data.gallery.search === "string") state.gallery.search = data.gallery.search;
        if (["all", "b2", "b3", "annotated"].includes(data.gallery.filter)) state.gallery.filter = data.gallery.filter;
      }

      if (data.flashcards && typeof data.flashcards === "object") {
        state.flashcards.lessonFilter = data.flashcards.lessonFilter || "all";
        state.flashcards.onlyUnknown = !!data.flashcards.onlyUnknown;
        state.flashcards.onlyHighlight = !!data.flashcards.onlyHighlight;
        const fcMap = new Map(FLASHCARDS.map((c) => [c.id, c]));
        const restoredDeck = Array.isArray(data.flashcards.cardIds)
          ? data.flashcards.cardIds.map((id) => fcMap.get(id)).filter(Boolean)
          : [];
        if (restoredDeck.length) {
          state.flashcards.cards = restoredDeck;
          state.flashcards.index = Math.min(Number(data.flashcards.index) || 0, restoredDeck.length - 1);
          state.flashcards.flipped = !!data.flashcards.flipped;
        } else {
          rebuildFlashcardDeck(true);
        }
      } else {
        rebuildFlashcardDeck(true);
      }

      if (data.quiz && typeof data.quiz === "object") {
        if (data.quiz.config && typeof data.quiz.config === "object") {
          Object.assign(state.quiz.config, data.quiz.config);
        }
        if (data.quiz.session && Array.isArray(data.quiz.session.items) && data.quiz.session.items.length) {
          const s = data.quiz.session;
          if (s.mode === "exam" && !s.submitted && s.savedAt) {
            const awaySec = Math.max(0, Math.floor((Date.now() - Number(s.savedAt)) / 1000));
            s.remainingSec = Math.max(1, (Number(s.remainingSec) || 60) - awaySec);
          }
          state.quiz.session = s;
          state.quiz.phase = ["setup", "active", "results"].includes(data.quiz.phase) ? data.quiz.phase : "active";
          startExamCountdownIfNeeded();
        }
      }

      const validViews = ["dashboard", "study", "flashcards", "quiz", "pk", "gallery"];
      const targetView = validViews.includes(data.view) ? data.view : "dashboard";
      restoringSession = false;
      setView(targetView);
      return true;
    } catch (e) {
      restoringSession = false;
      return false;
    }
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function loadProgressiveImage(imgEl, pageNum) {
    const thumb = getThumbUrl(pageNum);
    const full = getImageUrl(pageNum);
    if (!imgEl || !full) return;
    if (thumb) imgEl.src = thumb;
    const pre = new Image();
    pre.onload = () => {
      if (imgEl.dataset.targetPage === String(pageNum)) {
        imgEl.src = full;
      }
    };
    pre.src = full;
    // Preload adjacent pages gently
    [pageNum - 1, pageNum + 1].forEach((adj) => {
      if (PAGE_MAP.has(adj)) {
        const adjImg = new Image();
        adjImg.src = getImageUrl(adj);
      }
    });
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
  }

  function getImageUrl(pageNum) {
    const p = PAGE_MAP.get(Number(pageNum));
    return p ? "assets/pages/page-" + p.page + ".jpg" : "";
  }

  function getThumbUrl(pageNum) {
    const p = PAGE_MAP.get(Number(pageNum));
    return p ? p.thumb : "";
  }

  function setView(viewName) {
    state.view = viewName;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === "view-" + viewName);
    });

    if (viewName === "dashboard") renderDashboard();
    else if (viewName === "study") renderStudy();
    else if (viewName === "flashcards") renderFlashcards();
    else if (viewName === "quiz") renderQuiz();
    else if (viewName === "gallery") renderGallery();
    saveUiSession();
    window.dispatchEvent(new CustomEvent("webhoc:view", { detail: viewName }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ==================== DASHBOARD ====================
  function renderDashboard() {
    const container = document.getElementById("view-dashboard");
    const completedCount = state.progress.completedLessons.length;
    const knownFcCount = state.progress.knownFlashcards.length;
    const masteredQCount = state.progress.correctIds.length;
    const wrongCount = state.progress.wrongIds.length;
    const flaggedCount = state.progress.flaggedIds.length;
    const bestScore = state.progress.examHistory.reduce(
      (max, item) => Math.max(max, item.score10 || 0),
      0
    );

    const highlightQsCount = QUESTIONS.filter((q) => q.isHighlight).length;

    const bankTopicCards = Object.keys(BANK_TOPICS)
      .map((t) => {
        const qs = BANK_QS.filter((q) => q.topic === t);
        if (!qs.length) return "";
        const solved = qs.filter((q) => state.progress.correctIds.includes(q.id)).length;
        const pct = Math.round((solved / qs.length) * 100);
        return `
          <article class="module-card">
            <div>
              <div class="module-card-top">
                <span class="badge badge-warning">🏫 Ngân hàng đề</span>
                <span class="badge badge-neutral">${pct}% câu đúng</span>
              </div>
              <h3>${esc(BANK_TOPICS[t])}</h3>
              <p class="module-card-meta">${qs.length} câu trắc nghiệm từ đề kiểm tra</p>
            </div>
            <div>
              <div class="progress-track" style="margin-bottom: 12px;"><div class="progress-fill" style="width:${pct}%;"></div></div>
              <div class="module-card-actions">
                <button class="btn btn-sm btn-primary" data-action="bank-practice" data-topic="${esc(t)}">💡 Luyện tập</button>
                <button class="btn btn-sm btn-outline" data-action="bank-exam" data-topic="${esc(t)}">⏱️ Thi 20 câu</button>
              </div>
            </div>
          </article>`;
      })
      .join("");

    const bankSetButtons = Object.keys(BANK.sets || {})
      .map((sk) => {
        const s = BANK.sets[sk];
        if (!s || !s.ids || s.ids.length < 5) return "";
        return `<button class="btn btn-sm btn-outline" data-action="bank-set" data-set="${esc(sk)}">📄 ${esc(s.label)} (${s.ids.length} câu)</button>`;
      })
      .join("");

    const bankSectionHtml = BANK_QS.length
      ? `
      <div class="section-heading">
        <h2>🏫 Ngân hàng đề kiểm tra (${BANK_QS.length} câu)</h2>
        <button class="btn btn-sm btn-primary" id="qa-bank-mock">⏱️ Thi thử 40 câu (45 phút)</button>
      </div>
      <p style="font-size:0.86rem; color:var(--text-light); margin:-6px 0 12px;">Gồm đề Cột 1, Cột 2, đề mã 462 và bộ tổng hợp SHTT–Generic. Đáp án theo tài liệu gốc, đã được rà soát; câu nào tài liệu ghi không thống nhất sẽ có dòng ⚠️ Lưu ý.</p>
      ${bankSetButtons ? `<div class="option-pills" style="margin-bottom: 14px;">${bankSetButtons}</div>` : ""}
      <div class="curriculum-grid" style="margin-bottom: 8px;">${bankTopicCards}</div>
    `
      : "";

    const moduleCardsHtml = LESSONS.map((lesson) => {
      const qs = QUESTIONS.filter((q) => q.lessonId === lesson.id);
      const solved = qs.filter((q) => state.progress.correctIds.includes(q.id)).length;
      const pct = qs.length ? Math.round((solved / qs.length) * 100) : 0;
      const isDone = state.progress.completedLessons.includes(lesson.id);

      return `
        <article class="module-card">
          <div>
            <div class="module-card-top">
              <span class="badge badge-primary">${esc(lesson.unit)} · ${esc(lesson.pageRange)}</span>
              ${
                isDone
                  ? `<span class="badge badge-success">✓ Đã học</span>`
                  : `<span class="badge badge-neutral">${pct}% câu đúng</span>`
              }
            </div>
            <h3>${esc(lesson.title)}</h3>
            <p class="module-card-meta">${lesson.sections.length} mục nội dung · ${qs.length} câu hỏi trắc nghiệm</p>
          </div>
          <div>
            <div class="progress-track" style="margin-bottom: 12px;">
              <div class="progress-fill ${isDone ? "done" : ""}" style="width: ${pct}%;"></div>
            </div>
            <div class="module-card-actions">
              <button class="btn btn-sm btn-primary" data-action="open-lesson" data-lesson="${esc(lesson.id)}">
                📖 Học bài
              </button>
              <button class="btn btn-sm btn-outline" data-action="quiz-lesson" data-lesson="${esc(lesson.id)}">
                📝 Trắc nghiệm (${qs.length})
              </button>
              <button class="btn btn-sm btn-ghost" data-action="open-page-modal" data-page="${lesson.pages[0]}">
                🖼️ Tr.${lesson.pages[0]}
              </button>
            </div>
          </div>
        </article>
      `;
    }).join("");

    const historyHtml = state.progress.examHistory.length
      ? state.progress.examHistory
          .slice()
          .reverse()
          .slice(0, 6)
          .map(
            (h) => `
          <div class="history-item">
            <div>
              <strong>${esc(h.title)}</strong>
              <div class="module-card-meta">${esc(h.date)} · ${h.correct}/${h.total} câu đúng · ${formatDuration(h.elapsedSec)}</div>
            </div>
            <span class="badge ${h.score10 >= 8 ? "badge-success" : h.score10 >= 5 ? "badge-warning" : "badge-danger"}">
              ${h.score10.toFixed(1)} / 10 điểm
            </span>
          </div>
        `
          )
          .join("")
      : `<div class="card" style="color: var(--text-light); font-size: 0.9rem;">Chưa có lịch sử bài thi nào. Hãy chọn một chế độ kiểm tra ở trên để bắt đầu!</div>`;

    container.innerHTML = `
      <div class="hero-banner">
        <div class="hero-copy">
          <span class="hero-kicker">Giáo trình Sở hữu trí tuệ · 51 trang ảnh (tr. 18–68)</span>
          <h1>Học bài &amp; Thi Trắc nghiệm Luật Sở hữu Trí tuệ</h1>
          <p>Tổng hợp đầy đủ <strong>Bài 2 &amp; Bài 3</strong> từ 51 trang sách gốc (kèm đối chiếu ảnh phóng to) và ngân hàng <strong>${ALL_QS.length} câu hỏi</strong> (${QUESTIONS.length} câu giáo trình + ${BANK_QS.length} câu từ các đề kiểm tra Cột 1, Cột 2 &amp; bộ tổng hợp SHTT–Generic).</p>
        </div>
        <div class="hero-stats">
          <div class="hero-stat-box">
            <div class="hero-stat-val">${completedCount}/${LESSONS.length}</div>
            <div class="hero-stat-lbl">Chuyên đề đã học</div>
          </div>
          <div class="hero-stat-box">
            <div class="hero-stat-val">${masteredQCount}/${ALL_QS.length}</div>
            <div class="hero-stat-lbl">Câu đã trả lời đúng</div>
          </div>
          <div class="hero-stat-box">
            <div class="hero-stat-val">${knownFcCount}/${FLASHCARDS.length}</div>
            <div class="hero-stat-lbl">Thẻ nhớ đã thuộc</div>
          </div>
          <div class="hero-stat-box">
            <div class="hero-stat-val">${bestScore ? bestScore.toFixed(1) : "—"}</div>
            <div class="hero-stat-lbl">Điểm thi cao nhất</div>
          </div>
        </div>
      </div>

      <div class="section-heading">
        <h2>Bắt đầu nhanh</h2>
      </div>
      <div class="quick-actions-grid">
        <button class="quick-card" id="qa-pk-arena" style="border-color: var(--primary-border); background: var(--primary-soft);">
          <span class="quick-card-ico">⚔️</span>
          <h3>Thi đấu PK trực tuyến</h3>
          <p>Tạo hoặc vào phòng PK, biết đúng/sai &amp; đáp án ngay, không quay lại, đua tổng thời gian hoàn thành.</p>
        </button>
        <button class="quick-card" id="qa-mock-exam">
          <span class="quick-card-ico">⚡</span>
          <h3>Thi thử 30 câu (30 phút)</h3>
          <p>Đề ngẫu nhiên toàn bộ Bài 2 &amp; Bài 3, xáo trộn đáp án, chấm điểm thang 10 và xem trang sách trích dẫn.</p>
        </button>
        <button class="quick-card" id="qa-highlight-quiz">
          <span class="quick-card-ico">🖍️</span>
          <h3>Trọng tâm đánh dấu trên sách (${highlightQsCount} câu)</h3>
          <p>Luyện các mốc thời hạn và khái niệm được khoanh tròn đỏ, gạch chân và ghi chú bút xanh trên sách.</p>
        </button>
        <button class="quick-card" id="qa-wrong-quiz">
          <span class="quick-card-ico">🔁</span>
          <h3>Ôn câu sai (${wrongCount}) &amp; Gắn sao (${flaggedCount})</h3>
          <p>${wrongCount > 0 ? "Luyện lại ngay những câu bạn từng chọn nhầm để không mất điểm." : "Bạn chưa có câu sai nào — hãy làm bài luyện tập để theo dõi."}</p>
        </button>
        <button class="quick-card" id="qa-cheatsheet">
          <span class="quick-card-ico">📊</span>
          <h3>Bảng Mốc thời hạn &amp; So sánh</h3>
          <p>Tra cứu nhanh 20 năm, 42/36 tháng, 19 tháng, 18/9/7/6 tháng và bảng so sánh Tác giả – SHCN.</p>
        </button>
      </div>

      ${bankSectionHtml}

      <div class="section-heading">
        <h2>Lộ trình 8 Chuyên đề (Trang 18–68)</h2>
        <button class="btn btn-sm btn-outline" id="qa-open-gallery">🖼️ Duyệt 51 trang ảnh gốc</button>
      </div>
      <div class="curriculum-grid">
        ${moduleCardsHtml}
      </div>

      <div class="section-heading">
        <h2>Lịch sử thi thử gần đây</h2>
        <button class="btn btn-sm btn-danger-soft" id="btn-reset-progress">🗑️ Đặt lại tiến độ</button>
      </div>
      <div class="history-list">
        ${historyHtml}
      </div>
    `;

    container.querySelectorAll("[data-action='open-lesson']").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lid = btn.dataset.lesson;
        const lesson = LESSON_MAP.get(lid);
        state.study.lessonId = lid;
        state.study.subTab = "lesson";
        if (lesson && lesson.pages.length) state.study.currentPage = lesson.pages[0];
        setView("study");
      });
    });

    container.querySelectorAll("[data-action='quiz-lesson']").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lid = btn.dataset.lesson;
        startQuickQuiz({ mode: "practice", source: "lessons", selectedLessons: [lid], count: 999, title: LESSON_MAP.get(lid).title });
      });
    });

    container.querySelectorAll("[data-action='open-page-modal']").forEach((btn) => {
      btn.addEventListener("click", () => openModal(Number(btn.dataset.page)));
    });

    document.getElementById("qa-pk-arena").addEventListener("click", () => setView("pk"));

    document.getElementById("qa-mock-exam").addEventListener("click", () => {
      startQuickQuiz({ mode: "exam", source: "all", count: 30, minutes: 30, title: "Thi thử 30 câu (Bài 2 & 3)" });
    });

    document.getElementById("qa-highlight-quiz").addEventListener("click", () => {
      startQuickQuiz({ mode: "practice", source: "highlight", count: highlightQsCount, title: "Trọng tâm đánh dấu trên sách" });
    });

    document.getElementById("qa-wrong-quiz").addEventListener("click", () => {
      if (state.progress.wrongIds.length > 0) {
        startQuickQuiz({ mode: "practice", source: "wrong", count: state.progress.wrongIds.length, title: "Ôn lại các câu làm sai" });
      } else if (state.progress.flaggedIds.length > 0) {
        startQuickQuiz({ mode: "practice", source: "flagged", count: state.progress.flaggedIds.length, title: "Ôn các câu đã gắn sao" });
      } else {
        setView("quiz");
      }
    });

    document.getElementById("qa-cheatsheet").addEventListener("click", () => {
      state.study.subTab = "tables";
      setView("study");
    });

    document.getElementById("qa-open-gallery").addEventListener("click", () => setView("gallery"));

    const bankMock = document.getElementById("qa-bank-mock");
    if (bankMock) {
      bankMock.addEventListener("click", () => {
        startQuickQuiz({ mode: "exam", source: "bank", count: 40, minutes: 45, title: "Thi thử ngân hàng đề (40 câu)" });
      });
    }
    container.querySelectorAll("[data-action='bank-practice']").forEach((btn) =>
      btn.addEventListener("click", () => {
        const t = btn.dataset.topic;
        startQuickQuiz({ mode: "practice", source: "bank", bankTopics: [t], count: 30, title: "Luyện tập: " + (BANK_TOPICS[t] || t) });
      })
    );
    container.querySelectorAll("[data-action='bank-set']").forEach((btn) =>
      btn.addEventListener("click", () => {
        const sk = btn.dataset.set;
        const s = (BANK.sets || {})[sk];
        if (!s || !s.ids.length) return;
        startQuickQuiz({ mode: "practice", source: "ids", ids: s.ids, count: s.ids.length, title: s.label });
      })
    );
    container.querySelectorAll("[data-action='bank-exam']").forEach((btn) =>
      btn.addEventListener("click", () => {
        const t = btn.dataset.topic;
        startQuickQuiz({ mode: "exam", source: "bank", bankTopics: [t], count: 20, minutes: 25, title: "Thi 20 câu: " + (BANK_TOPICS[t] || t) });
      })
    );

    document.getElementById("btn-reset-progress").addEventListener("click", () => {
      if (window.confirm("Bạn có chắc muốn xóa toàn bộ tiến độ đã lưu (bài đã học, thẻ nhớ, câu sai, lịch sử thi)?")) {
        state.progress = {
          completedLessons: [],
          knownFlashcards: [],
          correctIds: [],
          wrongIds: [],
          flaggedIds: [],
          examHistory: []
        };
        saveProgress();
        renderDashboard();
      }
    });
  }

  // ==================== STUDY VIEW ====================
  function renderStudyBlock(block) {
    if (block.type === "definition") {
      return `
        <div class="block-item block-def">
          <strong>${esc(block.term)}</strong>
          <span>${formatKeyPoints(block.text)}</span>
        </div>
      `;
    }
    if (block.type === "highlight") {
      return `
        <div class="block-item block-highlight">
          <h4>💡 ${esc(block.title)}</h4>
          <ul>${block.items.map((it) => `<li>${formatKeyPoints(it)}</li>`).join("")}</ul>
        </div>
      `;
    }
    if (block.type === "case") {
      return `
        <div class="block-item block-case">
          <h4>📌 ${esc(block.title)}</h4>
          <p style="font-size: 0.92rem;">${formatKeyPoints(block.body)}</p>
        </div>
      `;
    }
    if (block.type === "annotation") {
      const cls =
        block.color === "red"
          ? "anno-red"
          : block.color === "blue"
          ? "anno-blue"
          : block.color === "highlight"
          ? "anno-highlight"
          : "anno-pen";
      const ico = block.color === "red" ? "🔴" : block.color === "blue" ? "🔵" : block.color === "highlight" ? "🟩" : "🖊️";
      return `
        <div class="block-item block-annotation ${cls}">
          <h4>${ico} ${esc(block.title)}</h4>
          <ul>${block.items.map((it) => `<li>${formatKeyPoints(it)}</li>`).join("")}</ul>
        </div>
      `;
    }
    if (block.type === "list") {
      return `
        <div class="block-item block-list">
          ${block.title ? `<strong style="font-size: 0.95rem;">${esc(block.title)}</strong>` : ""}
          <ul>${block.items.map((it) => `<li>${formatKeyPoints(it)}</li>`).join("")}</ul>
        </div>
      `;
    }
    if (block.type === "keypoint") {
      return `<div class="block-item block-keypoint">${formatKeyPoints(block.text)}</div>`;
    }
    if (block.type === "table") {
      return `
        <div class="block-item">
          ${block.title ? `<strong style="display:block; margin-bottom: 8px; font-size: 0.95rem;">${esc(block.title)}</strong>` : ""}
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>${block.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
              </thead>
              <tbody>
                ${block.rows
                  .map((r) => `<tr>${r.map((c) => `<td>${formatKeyPoints(c)}</td>`).join("")}</tr>`)
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }
    return "";
  }

  function renderStudy() {
    const container = document.getElementById("view-study");
    const lesson = LESSON_MAP.get(state.study.lessonId) || LESSONS[0];
    if (!lesson) return;
    if (!PAGE_MAP.has(state.study.currentPage)) {
      state.study.currentPage = lesson.pages[0];
    }

    const pillsHtml = LESSONS.map((l) => {
      const done = state.progress.completedLessons.includes(l.id);
      const active = state.study.subTab === "lesson" && l.id === lesson.id;
      return `<button class="lesson-pill ${active ? "active" : ""} ${done ? "completed" : ""}" data-lid="${esc(l.id)}">${esc(l.unit)}: ${esc(l.title)}</button>`;
    }).join("");

    let leftHtml = "";
    if (state.study.subTab === "tables") {
      leftHtml = `
        <div class="lesson-content-col">
          <div class="lesson-header-card">
            <span class="badge badge-primary">Tra cứu tổng hợp</span>
            <h2>Bảng Tổng hợp Mốc thời hạn &amp; Thời hạn Bảo hộ (Trang 18–68)</h2>
            <p style="color: var(--text-muted); font-size: 0.92rem;">Bấm vào số trang bên phải bảng để đối chiếu trực tiếp với trang sách gốc và các đánh dấu bút đỏ/xanh.</p>
          </div>
          ${TABLES.map(
            (tbl) => `
            <div class="study-section-card">
              <h3 style="margin-bottom: 12px;">${esc(tbl.title)}</h3>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>${tbl.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
                  </thead>
                  <tbody>
                    ${tbl.rows
                      .map((row) => {
                        const pageMatch = String(row[3] || "").match(/\d+/);
                        const pageNum = pageMatch ? Number(pageMatch[0]) : 18;
                        return `
                          <tr>
                            <td><strong>${esc(row[0])}</strong></td>
                            <td>${formatKeyPoints(row[1])}</td>
                            <td>${formatKeyPoints(row[2])}</td>
                            <td><button class="page-chip" data-sync-page="${pageNum}">${esc(row[3])}</button></td>
                          </tr>
                        `;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
            </div>
          `
          ).join("")}
        </div>
      `;
    } else {
      const isDone = state.progress.completedLessons.includes(lesson.id);
      const lessonQsCount = QUESTIONS.filter((q) => q.lessonId === lesson.id).length;

      leftHtml = `
        <div class="lesson-content-col">
          <div class="lesson-header-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="badge badge-primary">${esc(lesson.unit)} · ${esc(lesson.pageRange)}</span>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn btn-sm ${isDone ? "btn-success" : "btn-outline"}" id="btn-toggle-lesson-done">
                  ${isDone ? "✓ Đã hoàn thành" : "Đánh dấu đã học xong"}
                </button>
                <button class="btn btn-sm btn-primary" id="btn-quiz-this-lesson">
                  📝 Làm ${lessonQsCount} câu trắc nghiệm
                </button>
              </div>
            </div>
            <h2>${esc(lesson.title)}</h2>
            <div class="objectives-box">
              <h4>Mục tiêu nắm vững</h4>
              <ul>${lesson.objectives.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>
            </div>
          </div>

          ${lesson.sections
            .map(
              (sec) => `
            <article class="study-section-card" id="sec-${esc(sec.id)}">
              <div class="study-section-header">
                <h3>${esc(sec.title)}</h3>
                <div class="page-chips">
                  ${sec.pages
                    .map(
                      (p) =>
                        `<button class="page-chip ${p === state.study.currentPage ? "active-page" : ""}" data-sync-page="${p}" title="Xem trang ${p} ở khung bên phải">📷 Tr. ${p}</button>`
                    )
                    .join("")}
                </div>
              </div>
              ${sec.blocks.map(renderStudyBlock).join("")}
            </article>
          `
            )
            .join("")}
        </div>
      `;
    }

    const curPageObj = PAGE_MAP.get(state.study.currentPage) || PAGES[0];
    const pageOptions = PAGES.map(
      (p) =>
        `<option value="${p.page}" ${p.page === curPageObj.page ? "selected" : ""}>Trang ${p.page} (${esc(p.unit)})${p.hasAnnotations ? " 🖍️" : ""}</option>`
    ).join("");

    const imagePaneHtml = state.study.showImagePane
      ? `
      <aside class="image-pane">
        <div class="image-pane-header">
          <div style="display:flex; align-items:center; gap:8px;">
            <strong style="font-size:0.9rem;">📷 Trang sách gốc</strong>
            <select class="page-select" id="study-page-select" aria-label="Chọn trang sách">${pageOptions}</select>
          </div>
          <div class="image-pane-controls">
            <button class="btn btn-sm btn-ghost" id="pane-zoom-out" title="Thu nhỏ">−</button>
            <span style="font-size:0.8rem; font-weight:700; min-width:40px; text-align:center;">${state.study.paneZoom}%</span>
            <button class="btn btn-sm btn-ghost" id="pane-zoom-in" title="Phóng to">+</button>
            <button class="btn btn-sm btn-outline" id="pane-open-lightbox" title="Phóng to toàn màn hình">⛶ Toàn màn hình</button>
          </div>
        </div>
        <div class="image-pane-viewport">
          <img
            id="study-pane-img"
            data-target-page="${curPageObj.page}"
            src="${esc(getThumbUrl(curPageObj.page) || getImageUrl(curPageObj.page))}"
            alt="Trang ${curPageObj.page}"
            style="width: ${state.study.paneZoom}%;"
          />
        </div>
        <div class="image-pane-footer">
          <div class="image-pane-footer-top">
            <button class="btn btn-sm btn-outline" id="pane-prev-page" ${curPageObj.page <= 18 ? "disabled" : ""}>← Trang trước</button>
            <span style="font-weight:700; color:var(--primary);">Trang ${curPageObj.page} / 68</span>
            <button class="btn btn-sm btn-outline" id="pane-next-page" ${curPageObj.page >= 68 ? "disabled" : ""}>Trang sau →</button>
          </div>
          <div style="color:var(--text-muted);">${esc(curPageObj.title)}</div>
          ${
            curPageObj.hasAnnotations
              ? `<ul class="anno-mini-list">${curPageObj.annotations.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>`
              : ""
          }
        </div>
      </aside>
    `
      : "";

    container.innerHTML = `
      <div class="study-topbar">
        <div>
          <h2 style="font-size:1.25rem;">Học bài &amp; Đối chiếu Ảnh giáo trình</h2>
          <p style="font-size:0.86rem; color:var(--text-light);">Bấm vào bất kỳ nút <strong>📷 Tr. X</strong> nào trong bài để mở ngay trang ảnh gốc tương ứng bên cạnh.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-sm ${underlineEnabled ? "btn-primary" : "btn-outline"}" id="btn-toggle-underline" title="Bật hoặc tắt gạch chân các ý chính">
            🖍️ Gạch chân ý chính: ${underlineEnabled ? "Bật" : "Tắt"}
          </button>
          <button class="btn btn-sm ${state.study.subTab === "tables" ? "btn-primary" : "btn-outline"}" id="btn-study-tables">
            📊 Bảng tra cứu mốc thời hạn
          </button>
          <button class="btn btn-sm btn-outline" id="btn-toggle-image-pane">
            ${state.study.showImagePane ? "🙈 Ẩn khung ảnh gốc" : "🖼️ Hiện khung ảnh gốc"}
          </button>
        </div>
      </div>

      <div class="lesson-pills">
        ${pillsHtml}
      </div>

      <div class="study-split ${state.study.showImagePane ? "" : "no-image"}">
        ${leftHtml}
        ${imagePaneHtml}
      </div>
    `;

    container.querySelectorAll(".lesson-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const lid = pill.dataset.lid;
        state.study.lessonId = lid;
        state.study.subTab = "lesson";
        const l = LESSON_MAP.get(lid);
        if (l && l.pages.length) state.study.currentPage = l.pages[0];
        renderStudy();
      });
    });

    document.getElementById("btn-toggle-underline").addEventListener("click", () => {
      underlineEnabled = !underlineEnabled;
      localStorage.setItem("webhoc_underline_kp", underlineEnabled ? "1" : "0");
      applyUnderlineMode();
      renderStudy();
    });

    document.getElementById("btn-study-tables").addEventListener("click", () => {
      state.study.subTab = state.study.subTab === "tables" ? "lesson" : "tables";
      renderStudy();
    });

    document.getElementById("btn-toggle-image-pane").addEventListener("click", () => {
      state.study.showImagePane = !state.study.showImagePane;
      renderStudy();
    });

    const toggleDoneBtn = document.getElementById("btn-toggle-lesson-done");
    if (toggleDoneBtn) {
      toggleDoneBtn.addEventListener("click", () => {
        const idx = state.progress.completedLessons.indexOf(lesson.id);
        if (idx >= 0) state.progress.completedLessons.splice(idx, 1);
        else state.progress.completedLessons.push(lesson.id);
        saveProgress();
        renderStudy();
      });
    }

    const quizBtn = document.getElementById("btn-quiz-this-lesson");
    if (quizBtn) {
      quizBtn.addEventListener("click", () => {
        startQuickQuiz({ mode: "practice", source: "lessons", selectedLessons: [lesson.id], count: 999, title: lesson.title });
      });
    }

    container.querySelectorAll("[data-sync-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = Number(btn.dataset.syncPage);
        state.study.currentPage = p;
        if (!state.study.showImagePane) {
          openModal(p);
        } else {
          renderStudy();
        }
      });
    });

    if (state.study.showImagePane) {
      loadProgressiveImage(document.getElementById("study-pane-img"), curPageObj.page);
      document.getElementById("study-page-select").addEventListener("change", (e) => {
        state.study.currentPage = Number(e.target.value);
        renderStudy();
      });
      document.getElementById("pane-zoom-out").addEventListener("click", () => {
        state.study.paneZoom = Math.max(60, state.study.paneZoom - 20);
        renderStudy();
      });
      document.getElementById("pane-zoom-in").addEventListener("click", () => {
        state.study.paneZoom = Math.min(220, state.study.paneZoom + 20);
        renderStudy();
      });
      document.getElementById("pane-open-lightbox").addEventListener("click", () => {
        openModal(state.study.currentPage);
      });
      document.getElementById("pane-prev-page").addEventListener("click", () => {
        if (state.study.currentPage > 18) {
          state.study.currentPage--;
          renderStudy();
        }
      });
      document.getElementById("pane-next-page").addEventListener("click", () => {
        if (state.study.currentPage < 68) {
          state.study.currentPage++;
          renderStudy();
        }
      });
    }
    saveUiSession();
  }

  // ==================== FLASHCARDS VIEW ====================
  function rebuildFlashcardDeck(keepOrder = false) {
    let list = FLASHCARDS.filter((fc) => {
      if (state.flashcards.lessonFilter !== "all" && fc.lessonId !== state.flashcards.lessonFilter) return false;
      if (state.flashcards.onlyUnknown && state.progress.knownFlashcards.includes(fc.id)) return false;
      if (state.flashcards.onlyHighlight && !fc.isHighlight) return false;
      return true;
    });
    if (!keepOrder) list = shuffleArray(list);
    state.flashcards.cards = list;
    state.flashcards.index = 0;
    state.flashcards.flipped = false;
  }

  function renderFlashcards() {
    const container = document.getElementById("view-flashcards");
    if (!state.flashcards.cards.length && !state.flashcards.onlyUnknown && !state.flashcards.onlyHighlight && state.flashcards.lessonFilter === "all") {
      rebuildFlashcardDeck(true);
    }

    const deck = state.flashcards.cards;
    const card = deck[state.flashcards.index];
    const isKnown = card ? state.progress.knownFlashcards.includes(card.id) : false;

    const lessonOpts = LESSONS.map(
      (l) => `<option value="${esc(l.id)}" ${state.flashcards.lessonFilter === l.id ? "selected" : ""}>${esc(l.unit)}: ${esc(l.title)}</option>`
    ).join("");

    const stageHtml = card
      ? `
      <div class="fc-stage">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 10px; font-size:0.86rem; color:var(--text-muted);">
          <span>Thẻ <strong>${state.flashcards.index + 1} / ${deck.length}</strong></span>
          <span>Đã thuộc tổng cộng: <strong>${state.progress.knownFlashcards.length} / ${FLASHCARDS.length}</strong></span>
        </div>
        <div class="progress-track" style="margin-bottom: 16px;">
          <div class="progress-fill done" style="width: ${Math.round(((state.flashcards.index + 1) / deck.length) * 100)}%;"></div>
        </div>

        <div class="fc-perspective">
          <div class="fc-card ${state.flashcards.flipped ? "flipped" : ""}" id="fc-card-el">
            <div class="fc-face fc-front">
              <div class="fc-face-top">
                <span class="badge ${card.isHighlight ? "badge-highlight" : "badge-primary"}">${esc(card.category)}</span>
                <span class="badge ${isKnown ? "badge-success" : "badge-neutral"}">${isKnown ? "✓ Đã thuộc" : "Chưa thuộc"} · Tr. ${card.page}</span>
              </div>
              <div class="fc-face-body">${esc(card.front)}</div>
              <div class="fc-face-bottom">
                <span>Bấm vào thẻ hoặc nhấn phím Space để lật đáp án</span>
                <span>${esc((LESSON_MAP.get(card.lessonId) || {}).unit || "")}</span>
              </div>
            </div>

            <div class="fc-face fc-back">
              <div class="fc-face-top">
                <span class="badge badge-success">Đáp án chuẩn giáo trình</span>
                <button class="page-chip" id="fc-view-page">📷 Xem ảnh Trang ${card.page}</button>
              </div>
              <div class="fc-face-body">${formatKeyPoints(card.back)}</div>
              <div class="fc-face-bottom">
                <span>Bấm để lật lại mặt trước</span>
                <span>Phím 1: Cần ôn · Phím 2: Đã thuộc</span>
              </div>
            </div>
          </div>
        </div>

        <div class="fc-controls">
          <button class="btn btn-outline" id="fc-prev" ${state.flashcards.index <= 0 ? "disabled" : ""}>← Thẻ trước</button>
          <button class="btn btn-danger-soft" id="fc-mark-unknown">🔄 Cần ôn lại (1)</button>
          <button class="btn btn-success" id="fc-mark-known">✓ Đã thuộc (2)</button>
          <button class="btn btn-outline" id="fc-next" ${state.flashcards.index >= deck.length - 1 ? "disabled" : ""}>Thẻ tiếp →</button>
        </div>
      </div>
    `
      : `
      <div class="card" style="max-width:560px; margin: 20px auto; text-align:center;">
        <h3>Không có thẻ nào khớp bộ lọc hiện tại</h3>
        <p style="color:var(--text-muted); margin: 10px 0 16px;">Bạn đã thuộc hết các thẻ trong bộ lọc này hoặc bộ lọc quá hẹp.</p>
        <button class="btn btn-primary" id="fc-reset-filters">Hiển thị lại tất cả ${FLASHCARDS.length} thẻ</button>
      </div>
    `;

    container.innerHTML = `
      <div class="fc-toolbar">
        <div>
          <h2 style="font-size:1.25rem;">Thẻ ghi nhớ (Flashcards)</h2>
          <p style="font-size:0.86rem; color:var(--text-light);">Ôn nhanh khái niệm Luật SHTT, các mốc thời hạn &amp; trọng tâm đánh dấu trên sách.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="fc-lesson-select" class="page-select">
            <option value="all" ${state.flashcards.lessonFilter === "all" ? "selected" : ""}>Tất cả 8 chuyên đề (${FLASHCARDS.length})</option>
            ${lessonOpts}
          </select>
          <button class="choice-chip ${state.flashcards.onlyHighlight ? "selected" : ""}" id="fc-filter-hl">🖍️ Chỉ thẻ đánh dấu</button>
          <button class="choice-chip ${state.flashcards.onlyUnknown ? "selected" : ""}" id="fc-filter-unknown">Chưa thuộc</button>
          <button class="btn btn-sm btn-outline" id="fc-shuffle">🔀 Xáo trộn</button>
        </div>
      </div>
      ${stageHtml}
    `;

    document.getElementById("fc-lesson-select").addEventListener("change", (e) => {
      state.flashcards.lessonFilter = e.target.value;
      rebuildFlashcardDeck(true);
      renderFlashcards();
    });
    document.getElementById("fc-filter-hl").addEventListener("click", () => {
      state.flashcards.onlyHighlight = !state.flashcards.onlyHighlight;
      rebuildFlashcardDeck(true);
      renderFlashcards();
    });
    document.getElementById("fc-filter-unknown").addEventListener("click", () => {
      state.flashcards.onlyUnknown = !state.flashcards.onlyUnknown;
      rebuildFlashcardDeck(true);
      renderFlashcards();
    });
    document.getElementById("fc-shuffle").addEventListener("click", () => {
      rebuildFlashcardDeck(false);
      renderFlashcards();
    });

    const resetBtn = document.getElementById("fc-reset-filters");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        state.flashcards.lessonFilter = "all";
        state.flashcards.onlyUnknown = false;
        state.flashcards.onlyHighlight = false;
        rebuildFlashcardDeck(true);
        renderFlashcards();
      });
    }

    if (card) {
      document.getElementById("fc-card-el").addEventListener("click", (e) => {
        if (e.target.closest("#fc-view-page")) return;
        state.flashcards.flipped = !state.flashcards.flipped;
        renderFlashcards();
      });
      document.getElementById("fc-view-page").addEventListener("click", (e) => {
        e.stopPropagation();
        openModal(card.page);
      });
      document.getElementById("fc-prev").addEventListener("click", () => {
        if (state.flashcards.index > 0) {
          state.flashcards.index--;
          state.flashcards.flipped = false;
          renderFlashcards();
        }
      });
      document.getElementById("fc-next").addEventListener("click", () => {
        if (state.flashcards.index < deck.length - 1) {
          state.flashcards.index++;
          state.flashcards.flipped = false;
          renderFlashcards();
        }
      });
      document.getElementById("fc-mark-known").addEventListener("click", () => {
        if (!state.progress.knownFlashcards.includes(card.id)) {
          state.progress.knownFlashcards.push(card.id);
          saveProgress();
        }
        if (state.flashcards.onlyUnknown) {
          rebuildFlashcardDeck(true);
        } else if (state.flashcards.index < deck.length - 1) {
          state.flashcards.index++;
          state.flashcards.flipped = false;
        }
        renderFlashcards();
      });
      document.getElementById("fc-mark-unknown").addEventListener("click", () => {
        const idx = state.progress.knownFlashcards.indexOf(card.id);
        if (idx >= 0) {
          state.progress.knownFlashcards.splice(idx, 1);
          saveProgress();
        }
        if (state.flashcards.index < deck.length - 1) {
          state.flashcards.index++;
          state.flashcards.flipped = false;
        }
        renderFlashcards();
      });
    }
    saveUiSession();
  }

  // ==================== QUIZ & EXAM ENGINE ====================
  function getFilteredPool(cfg) {
    return ALL_QS.filter((q) => {
      if (cfg.source === "book") return q.kind !== "bank";
      if (cfg.source === "bank") return q.kind === "bank" && (cfg.bankTopics || []).includes(q.topic);
      if (cfg.source === "ids") return (cfg.ids || []).includes(q.id);
      if (cfg.source === "lessons") return cfg.selectedLessons.includes(q.lessonId);
      if (cfg.source === "highlight") return q.isHighlight;
      if (cfg.source === "timeline") return q.type === "timeline";
      if (cfg.source === "case") return q.type === "case";
      if (cfg.source === "distinction") return q.type === "distinction";
      if (cfg.source === "wrong") return state.progress.wrongIds.includes(q.id);
      if (cfg.source === "flagged") return state.progress.flaggedIds.includes(q.id);
      if (cfg.source === "page") return q.page === cfg.page;
      return true;
    });
  }

  function clearQuizTimer() {
    if (state.quiz.timerId) {
      clearInterval(state.quiz.timerId);
      state.quiz.timerId = null;
    }
  }

  function startQuizSession(customTitle) {
    clearQuizTimer();
    const cfg = state.quiz.config;
    let pool = getFilteredPool(cfg);
    if (!pool.length) {
      window.alert("Không có câu hỏi nào phù hợp với bộ lọc đã chọn!");
      return;
    }
    if (cfg.shuffleQuestions) pool = shuffleArray(pool);
    const limit = cfg.count >= pool.length ? pool.length : cfg.count;
    pool = pool.slice(0, limit);

    const items = pool.map((q) => toSessionItem(q, cfg.shuffleOptions));

    state.quiz.session = {
      title: customTitle || (cfg.mode === "exam" ? `Thi thử (${items.length} câu)` : `Luyện tập (${items.length} câu)`),
      mode: cfg.mode,
      showRefImage: cfg.mode === "practice" && cfg.showRefImageInPractice,
      items,
      currentIndex: 0,
      startedAt: Date.now(),
      remainingSec: cfg.mode === "exam" ? cfg.minutes * 60 : 0,
      elapsedSec: 0,
      submitted: false
    };
    state.quiz.phase = "active";

    if (cfg.mode === "exam") {
      state.quiz.timerId = setInterval(() => {
        if (!state.quiz.session || state.quiz.phase !== "active") {
          clearQuizTimer();
          return;
        }
        state.quiz.session.remainingSec--;
        const timerEl = document.getElementById("quiz-timer-display");
        if (timerEl) timerEl.textContent = "⏱️ " + formatDuration(state.quiz.session.remainingSec);
        if (state.quiz.session.remainingSec <= 0) {
          submitQuizSession();
        }
      }, 1000);
    }

    renderQuiz();
  }

  function startQuickQuiz(overrides) {
    Object.assign(state.quiz.config, {
      mode: overrides.mode || "practice",
      source: overrides.source || "all",
      selectedLessons: overrides.selectedLessons || LESSONS.map((l) => l.id),
      bankTopics: overrides.bankTopics || Object.keys(BANK_TOPICS),
      ids: overrides.ids || [],
      count: overrides.count || 20,
      minutes: overrides.minutes || 30,
      page: overrides.page || null
    });
    // Bắt đầu phiên trước rồi mới chuyển màn hình, để màn thiết lập không ghi đè nguồn câu hỏi (vd: theo trang)
    startQuizSession(overrides.title);
    setView("quiz");
  }

  function recordQuestionResult(qId, isCorrect) {
    if (isCorrect) {
      if (!state.progress.correctIds.includes(qId)) state.progress.correctIds.push(qId);
      const wIdx = state.progress.wrongIds.indexOf(qId);
      if (wIdx >= 0) state.progress.wrongIds.splice(wIdx, 1);
    } else {
      if (!state.progress.wrongIds.includes(qId)) state.progress.wrongIds.push(qId);
    }
  }

  function submitQuizSession() {
    clearQuizTimer();
    const sess = state.quiz.session;
    if (!sess || sess.submitted) return;
    sess.submitted = true;
    sess.elapsedSec = Math.round((Date.now() - sess.startedAt) / 1000);

    let correctCount = 0;
    sess.items.forEach((item) => {
      item.locked = true;
      const ok = item.selected === item.answer;
      if (ok) correctCount++;
      if (item.selected !== null) {
        recordQuestionResult(item.id, ok);
      }
    });

    const score10 = sess.items.length ? (correctCount / sess.items.length) * 10 : 0;
    if (sess.mode === "exam" || sess.items.length >= 10) {
      const now = new Date();
      state.progress.examHistory.push({
        title: sess.title,
        correct: correctCount,
        total: sess.items.length,
        score10,
        elapsedSec: sess.elapsedSec,
        date: now.toLocaleDateString("vi-VN") + " " + now.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
      });
    }
    saveProgress();
    state.quiz.phase = "results";
    renderQuiz();
  }

  function renderQuiz() {
    const container = document.getElementById("view-quiz");
    if (state.quiz.phase === "setup") renderQuizSetup(container);
    else if (state.quiz.phase === "active") renderQuizActive(container);
    else renderQuizResults(container);
    saveUiSession();
  }

  function renderQuizSetup(container) {
    const cfg = state.quiz.config;
    // Nguồn "page" chỉ dùng cho bài làm nhanh theo trang; màn thiết lập không có lựa chọn này
    if (cfg.source === "page" || cfg.source === "ids") cfg.source = "all";
    if ((cfg.source === "wrong" && !state.progress.wrongIds.length) || (cfg.source === "flagged" && !state.progress.flaggedIds.length)) {
        cfg.source = "all";
    }
    const pool = getFilteredPool(cfg);
    const maxCount = pool.length;

    const sourceOptions = [
      { id: "all", label: `Tất cả câu hỏi (${ALL_QS.length})` },
      { id: "book", label: `📖 Câu hỏi theo giáo trình tr.18–68 (${QUESTIONS.length})` },
      ...(BANK_QS.length ? [{ id: "bank", label: `🏫 Ngân hàng đề kiểm tra (${BANK_QS.length})` }] : []),
      { id: "highlight", label: `🖍️ Trọng tâm đánh dấu trên sách (${QUESTIONS.filter((q) => q.isHighlight).length})` },
      { id: "timeline", label: `⏱️ Mốc thời hạn & Con số (${QUESTIONS.filter((q) => q.type === "timeline").length})` },
      { id: "case", label: `📌 Tình huống thực tế (${QUESTIONS.filter((q) => q.type === "case").length})` },
      { id: "distinction", label: `⚖️ Câu phân biệt dễ nhầm (${QUESTIONS.filter((q) => q.type === "distinction").length})` },
      { id: "lessons", label: "📚 Chọn theo từng Chuyên đề" },
      { id: "wrong", label: `❌ Câu làm sai (${state.progress.wrongIds.length})` },
      { id: "flagged", label: `⭐ Câu đã gắn sao (${state.progress.flaggedIds.length})` }
    ];

    container.innerHTML = `
      <div style="margin-bottom:18px;">
        <h2 style="font-size:1.3rem;">Kiểm tra Trắc nghiệm &amp; Thi thử</h2>
        <p style="font-size:0.88rem; color:var(--text-light);">${QUESTIONS.length} câu hỏi bám theo 51 trang giáo trình (có trang sách trích dẫn)${BANK_QS.length ? ` và ${BANK_QS.length} câu từ ngân hàng đề kiểm tra (Cột 1, Cột 2, đề 462 và bộ tổng hợp SHTT–Generic)` : ""}.</p>
      </div>

      <div class="quiz-setup-grid">
        <div class="card">
          <div class="setup-group">
            <h3>1. Chọn chế độ làm bài</h3>
            <div class="option-pills">
              <button class="choice-chip ${cfg.mode === "practice" ? "selected" : ""}" data-mode="practice">
                💡 Luyện tập (Xem đáp án &amp; ảnh sách ngay)
              </button>
              <button class="choice-chip ${cfg.mode === "exam" ? "selected" : ""}" data-mode="exam">
                ⏱️ Thi thử tính giờ (Chấm điểm khi nộp)
              </button>
            </div>
          </div>

          <div class="setup-group">
            <h3>2. Nguồn câu hỏi</h3>
            <div class="option-pills">
              ${sourceOptions
                .map(
                  (s) =>
                    `<button class="choice-chip ${cfg.source === s.id ? "selected" : ""}" data-source="${s.id}">${esc(s.label)}</button>`
                )
                .join("")}
            </div>
          </div>

          ${
            cfg.source === "bank"
              ? `
            <div class="setup-group">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <h3 style="margin:0;">Chọn chủ đề trong ngân hàng đề</h3>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-sm btn-ghost" id="btn-sel-all-topics">Chọn tất cả</button>
                  <button class="btn btn-sm btn-ghost" id="btn-clear-topics">Bỏ chọn</button>
                </div>
              </div>
              <div class="lesson-checkbox-grid">
                ${Object.keys(BANK_TOPICS)
                  .map((t) => {
                    const cnt = BANK_QS.filter((q) => q.topic === t).length;
                    if (!cnt) return "";
                    return `
                    <label class="check-tile">
                      <input type="checkbox" class="topic-chk" value="${esc(t)}" ${cfg.bankTopics.includes(t) ? "checked" : ""} />
                      <span>${esc(BANK_TOPICS[t])} <em style="color:var(--text-light);">(${cnt})</em></span>
                    </label>`;
                  })
                  .join("")}
              </div>
            </div>
          `
              : ""
          }

          ${
            cfg.source === "lessons"
              ? `
            <div class="setup-group">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <h3 style="margin:0;">Chọn chuyên đề</h3>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-sm btn-ghost" id="btn-sel-all-lessons">Chọn tất cả</button>
                  <button class="btn btn-sm btn-ghost" id="btn-clear-lessons">Bỏ chọn</button>
                </div>
              </div>
              <div class="lesson-checkbox-grid">
                ${LESSONS.map((l) => {
                  const checked = cfg.selectedLessons.includes(l.id);
                  const cnt = QUESTIONS.filter((q) => q.lessonId === l.id).length;
                  return `
                    <label class="check-tile">
                      <input type="checkbox" class="lesson-chk" value="${esc(l.id)}" ${checked ? "checked" : ""} />
                      <span><strong>${esc(l.unit)}:</strong> ${esc(l.title)} <em style="color:var(--text-light);">(${cnt})</em></span>
                    </label>
                  `;
                }).join("")}
              </div>
            </div>
          `
              : ""
          }

          <div class="setup-group">
            <h3>3. Số lượng câu hỏi (Hiện có ${maxCount} câu phù hợp)</h3>
            <div class="option-pills">
              ${[10, 20, 30, 50, 999]
                .map(
                  (n) =>
                    `<button class="choice-chip ${cfg.count === n ? "selected" : ""}" data-count="${n}">${
                      n === 999 ? `Tất cả (${maxCount})` : `${n} câu`
                    }</button>`
                )
                .join("")}
            </div>
          </div>

          ${
            cfg.mode === "exam"
              ? `
            <div class="setup-group">
              <h3>4. Thời gian làm bài</h3>
              <div class="option-pills">
                ${[10, 20, 30, 45, 60]
                  .map(
                    (m) =>
                      `<button class="choice-chip ${cfg.minutes === m ? "selected" : ""}" data-minutes="${m}">${m} phút</button>`
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }

          <div class="setup-group" style="margin-bottom:0;">
            <h3>Tùy chọn nâng cao</h3>
            <div style="display:flex; flex-direction:column; gap:8px;">
              <label class="check-tile">
                <input type="checkbox" id="opt-shuffle-q" ${cfg.shuffleQuestions ? "checked" : ""} />
                <span>Xáo trộn thứ tự câu hỏi</span>
              </label>
              <label class="check-tile">
                <input type="checkbox" id="opt-shuffle-a" ${cfg.shuffleOptions ? "checked" : ""} />
                <span>Xáo trộn thứ tự đáp án A / B / C / D</span>
              </label>
              ${
                cfg.mode === "practice"
                  ? `
                <label class="check-tile">
                  <input type="checkbox" id="opt-show-ref-img" ${cfg.showRefImageInPractice ? "checked" : ""} />
                  <span>📷 Hiển thị ảnh trang sách gốc song song khi luyện tập (học &amp; làm bài theo ảnh)</span>
                </label>
              `
                  : ""
              }
            </div>
          </div>
        </div>

        <aside class="card" style="position:sticky; top:78px;">
          <h3 style="margin-bottom:10px;">Tóm tắt đề thi</h3>
          <div style="display:flex; flex-direction:column; gap:8px; font-size:0.9rem; color:var(--text-muted); margin-bottom:18px;">
            <div>• Chế độ: <strong>${cfg.mode === "exam" ? "Thi thử tính giờ" : "Luyện tập giải thích ngay"}</strong></div>
            <div>• Số câu sẽ làm: <strong>${Math.min(cfg.count, maxCount)} câu</strong></div>
            ${cfg.mode === "exam" ? `<div>• Thời gian: <strong>${cfg.minutes} phút</strong></div>` : ""}
            <div>• Xáo trộn: <strong>${cfg.shuffleQuestions ? "Có" : "Không"} câu · ${cfg.shuffleOptions ? "Có" : "Không"} đáp án</strong></div>
          </div>
          <button class="btn btn-primary btn-lg btn-block" id="btn-start-quiz" ${maxCount === 0 ? "disabled" : ""}>
            🚀 Bắt đầu làm bài
          </button>
          <p style="font-size:0.8rem; color:var(--text-light); margin-top:12px;">
            Mẹo phím tắt khi làm bài: nhấn <strong>1–4</strong> hoặc <strong>A–D</strong> để chọn đáp án, <strong>← / →</strong> chuyển câu, <strong>F</strong> gắn sao xem lại.
          </p>
        </aside>
      </div>
    `;

    container.querySelectorAll("[data-mode]").forEach((b) =>
      b.addEventListener("click", () => {
        cfg.mode = b.dataset.mode;
        renderQuiz();
      })
    );
    container.querySelectorAll("[data-source]").forEach((b) =>
      b.addEventListener("click", () => {
        cfg.source = b.dataset.source;
        renderQuiz();
      })
    );
    container.querySelectorAll("[data-count]").forEach((b) =>
      b.addEventListener("click", () => {
        cfg.count = Number(b.dataset.count);
        renderQuiz();
      })
    );
    container.querySelectorAll("[data-minutes]").forEach((b) =>
      b.addEventListener("click", () => {
        cfg.minutes = Number(b.dataset.minutes);
        renderQuiz();
      })
    );
    container.querySelectorAll(".lesson-chk").forEach((chk) =>
      chk.addEventListener("change", () => {
        cfg.selectedLessons = Array.from(container.querySelectorAll(".lesson-chk:checked")).map((c) => c.value);
        renderQuiz();
      })
    );
    container.querySelectorAll(".topic-chk").forEach((chk) =>
      chk.addEventListener("change", () => {
        cfg.bankTopics = Array.from(container.querySelectorAll(".topic-chk:checked")).map((c) => c.value);
        renderQuiz();
      })
    );
    const selTopics = document.getElementById("btn-sel-all-topics");
    if (selTopics) {
      selTopics.addEventListener("click", () => {
        cfg.bankTopics = Object.keys(BANK_TOPICS);
        renderQuiz();
      });
    }
    const clrTopics = document.getElementById("btn-clear-topics");
    if (clrTopics) {
      clrTopics.addEventListener("click", () => {
        cfg.bankTopics = [];
        renderQuiz();
      });
    }

    const selAll = document.getElementById("btn-sel-all-lessons");
    if (selAll) {
      selAll.addEventListener("click", () => {
        cfg.selectedLessons = LESSONS.map((l) => l.id);
        renderQuiz();
      });
    }
    const clrAll = document.getElementById("btn-clear-lessons");
    if (clrAll) {
      clrAll.addEventListener("click", () => {
        cfg.selectedLessons = [];
        renderQuiz();
      });
    }

    document.getElementById("opt-shuffle-q").addEventListener("change", (e) => {
      cfg.shuffleQuestions = e.target.checked;
    });
    document.getElementById("opt-shuffle-a").addEventListener("change", (e) => {
      cfg.shuffleOptions = e.target.checked;
    });
    const refChk = document.getElementById("opt-show-ref-img");
    if (refChk) {
      refChk.addEventListener("change", (e) => {
        cfg.showRefImageInPractice = e.target.checked;
      });
    }

    document.getElementById("btn-start-quiz").addEventListener("click", () => startQuizSession());
  }

  function renderQuizActive(container) {
    const sess = state.quiz.session;
    if (!sess) {
      state.quiz.phase = "setup";
      renderQuiz();
      return;
    }

    const q = sess.items[sess.currentIndex];
    const isFlagged = state.progress.flaggedIds.includes(q.id);
    const answeredCount = sess.items.filter((i) => i.selected !== null).length;
    const letters = LETTERS;
    const showRef = sess.showRefImage && !!q.page;

    const optionsHtml = q.options
      .map((optText, idx) => {
        let cls = "";
        if (sess.mode === "practice" && q.locked) {
          if (idx === q.answer) cls = "correct";
          else if (idx === q.selected) cls = "wrong";
        } else if (q.selected === idx) {
          cls = "selected";
        }
        return `
          <button class="quiz-option ${cls}" data-opt-idx="${idx}" ${q.locked ? "disabled" : ""}>
            <span class="opt-letter">${letters[idx]}</span>
            <span>${esc(optText)}</span>
          </button>
        `;
      })
      .join("");

    const explanationHtml =
      sess.mode === "practice" && q.locked
        ? `
      <div class="explanation-box ${q.selected === q.answer ? "exp-correct" : "exp-wrong"}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
          <strong>${q.selected === q.answer ? "✓ Chính xác!" : "✕ Chưa chính xác — Đáp án đúng là " + letters[q.answer]}</strong>
          ${q.page ? `<button class="page-chip" id="quiz-open-source-page">📷 Xem trang sách gốc (Trang ${q.page})</button>` : ""}
        </div>
        <p style="font-size:0.9rem;">${formatKeyPoints(q.explanation)}</p>
        ${q.doubt ? `<p style="font-size:0.84rem; margin-top:8px; color:var(--warning);">⚠️ Lưu ý: ${esc(q.doubt)}</p>` : ""}
      </div>
    `
        : "";

    const refImagePane = showRef
      ? `
      <aside class="quiz-ref-pane">
        <div class="image-pane-header">
          <strong style="font-size:0.86rem;">📷 Ảnh đối chiếu: Trang ${q.page}</strong>
          <button class="btn btn-sm btn-ghost" id="quiz-ref-zoom">⛶ Phóng to</button>
        </div>
        <img src="${esc(getImageUrl(q.page))}" alt="Trang ${q.page}" id="quiz-ref-img-el" />
        <div style="padding:10px 12px; font-size:0.8rem; color:var(--text-muted);">
          ${esc((PAGE_MAP.get(q.page) || {}).title || "")}
        </div>
      </aside>
    `
      : "";

    const paletteHtml = sess.items
      .map((item, i) => {
        const classes = ["pal-btn"];
        if (i === sess.currentIndex) classes.push("current");
        if (state.progress.flaggedIds.includes(item.id)) classes.push("flagged");
        if (sess.mode === "practice" && item.locked) {
          classes.push(item.selected === item.answer ? "pal-correct" : "pal-wrong");
        } else if (item.selected !== null) {
          classes.push("answered");
        }
        return `<button class="${classes.join(" ")}" data-jump-idx="${i}">${i + 1}</button>`;
      })
      .join("");

    container.innerHTML = `
      <div class="quiz-active-layout ${showRef ? "with-ref-image" : ""}">
        <div class="quiz-topbar">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-ghost" id="btn-quit-quiz">← Thoát</button>
            <strong>${esc(sess.title)}</strong>
            <span class="badge badge-neutral">Đã chọn ${answeredCount}/${sess.items.length}</span>
          </div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            ${
              sess.mode === "practice"
                ? `<button class="btn btn-sm btn-outline" id="btn-toggle-quiz-ref">${sess.showRefImage ? "🙈 Ẩn ảnh sách" : "📷 Hiện ảnh sách"}</button>`
                : `<span class="timer-pill" id="quiz-timer-display">⏱️ ${formatDuration(sess.remainingSec)}</span>`
            }
            <button class="btn btn-sm btn-primary" id="btn-submit-quiz">
              ${sess.mode === "exam" ? "✓ Nộp bài &amp; Chấm điểm" : "📊 Kết thúc &amp; Tổng kết"}
            </button>
          </div>
        </div>

        <div class="question-card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <span class="badge badge-primary">Câu ${sess.currentIndex + 1} / ${sess.items.length}</span>
              <span class="badge badge-neutral">${esc(qGroupLabel(q))}</span>
              ${q.isHighlight ? `<span class="badge badge-highlight">🖍️ Trọng tâm sách</span>` : ""}
              ${sess.mode === "practice" && q.page ? `<span class="badge badge-neutral">Trang ${q.page}</span>` : ""}
            </div>
            <button class="btn btn-sm ${isFlagged ? "btn-danger-soft" : "btn-outline"}" id="btn-flag-q">
              ${isFlagged ? "★ Đã gắn sao" : "☆ Gắn sao (F)"}
            </button>
          </div>

          <div class="question-text">${esc(q.question)}</div>

          <div class="options-stack">
            ${optionsHtml}
          </div>

          ${explanationHtml}

          <div style="display:flex; justify-content:space-between; margin-top:20px; gap:10px;">
            <button class="btn btn-outline" id="btn-q-prev" ${sess.currentIndex <= 0 ? "disabled" : ""}>← Câu trước</button>
            ${
              sess.currentIndex < sess.items.length - 1
                ? `<button class="btn btn-primary" id="btn-q-next">Câu tiếp →</button>`
                : `<button class="btn btn-success" id="btn-q-finish">✓ Hoàn thành &amp; Xem kết quả</button>`
            }
          </div>
        </div>

        ${refImagePane}

        <aside class="palette-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:0.92rem;">Danh sách câu hỏi</strong>
            <span style="font-size:0.78rem; color:var(--text-light);">${answeredCount}/${sess.items.length}</span>
          </div>
          <div class="palette-grid">
            ${paletteHtml}
          </div>
          <div style="font-size:0.76rem; color:var(--text-light); line-height:1.45;">
            <div>• Phím <strong>A–D</strong> hoặc <strong>1–4</strong>: chọn đáp án</div>
            <div>• Phím <strong>← / →</strong>: chuyển câu</div>
            <div>• Dấu <strong>★</strong>: câu bạn gắn sao xem lại</div>
          </div>
        </aside>
      </div>
    `;

    container.querySelectorAll(".quiz-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (q.locked) return;
        const idx = Number(btn.dataset.optIdx);
        q.selected = idx;
        if (sess.mode === "practice") {
          q.locked = true;
          recordQuestionResult(q.id, idx === q.answer);
          saveProgress();
        }
        renderQuiz();
      });
    });

    container.querySelectorAll("[data-jump-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        sess.currentIndex = Number(btn.dataset.jumpIdx);
        renderQuiz();
      });
    });

    document.getElementById("btn-flag-q").addEventListener("click", () => {
      const idx = state.progress.flaggedIds.indexOf(q.id);
      if (idx >= 0) state.progress.flaggedIds.splice(idx, 1);
      else state.progress.flaggedIds.push(q.id);
      saveProgress();
      renderQuiz();
    });

    document.getElementById("btn-q-prev").addEventListener("click", () => {
      if (sess.currentIndex > 0) {
        sess.currentIndex--;
        renderQuiz();
      }
    });
    const nextBtn = document.getElementById("btn-q-next");
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        sess.currentIndex++;
        renderQuiz();
      });
    }
    const finBtn = document.getElementById("btn-q-finish");
    if (finBtn) finBtn.addEventListener("click", submitQuizSession);
    document.getElementById("btn-submit-quiz").addEventListener("click", submitQuizSession);

    document.getElementById("btn-quit-quiz").addEventListener("click", () => {
      if (window.confirm("Thoát bài làm hiện tại và quay lại thiết lập đề?")) {
        clearQuizTimer();
        state.quiz.session = null;
        state.quiz.phase = "setup";
        renderQuiz();
      }
    });

    const toggleRef = document.getElementById("btn-toggle-quiz-ref");
    if (toggleRef) {
      toggleRef.addEventListener("click", () => {
        sess.showRefImage = !sess.showRefImage;
        renderQuiz();
      });
    }

    const openSrcPage = document.getElementById("quiz-open-source-page");
    if (openSrcPage) openSrcPage.addEventListener("click", () => openModal(q.page));

    const refZoom = document.getElementById("quiz-ref-zoom");
    if (refZoom) refZoom.addEventListener("click", () => openModal(q.page));
    const refImg = document.getElementById("quiz-ref-img-el");
    if (refImg) refImg.addEventListener("click", () => openModal(q.page));
  }

  let reviewFilter = "all"; // 'all' | 'wrong' | 'flagged'

  function renderQuizResults(container) {
    const sess = state.quiz.session;
    if (!sess) {
      state.quiz.phase = "setup";
      renderQuiz();
      return;
    }

    const total = sess.items.length;
    const correctCount = sess.items.filter((i) => i.selected === i.answer).length;
    const wrongItems = sess.items.filter((i) => i.selected !== i.answer);
    const score10 = total ? (correctCount / total) * 10 : 0;
    const pct = total ? Math.round((correctCount / total) * 100) : 0;
    const letters = LETTERS;

    const byLesson = new Map();
    const groupLabels = new Map();
    sess.items.forEach((item) => {
      const gk = qGroupKey(item);
      if (!byLesson.has(gk)) byLesson.set(gk, { total: 0, right: 0 });
      groupLabels.set(gk, qGroupLabel(item));
      const st = byLesson.get(gk);
      st.total++;
      if (item.selected === item.answer) st.right++;
    });

    const breakdownHtml = Array.from(byLesson.entries())
      .map(([lid, st]) => {
        const lp = Math.round((st.right / st.total) * 100);
        return `
          <div style="margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; font-size:0.86rem; margin-bottom:4px; gap:8px;">
              <span>${esc(groupLabels.get(lid) || lid)}</span>
              <span><strong>${st.right}/${st.total}</strong> (${lp}%)</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${lp >= 80 ? "done" : ""}" style="width:${lp}%;"></div>
            </div>
          </div>
        `;
      })
      .join("");

    const visibleReview = sess.items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (reviewFilter === "wrong") return item.selected !== item.answer;
        if (reviewFilter === "flagged") return state.progress.flaggedIds.includes(item.id);
        return true;
      });

    const reviewHtml = visibleReview
      .map(({ item, idx }) => {
        const ok = item.selected === item.answer;
        return `
        <article class="review-item">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <span class="badge ${ok ? "badge-success" : "badge-danger"}">Câu ${idx + 1}: ${ok ? "Đúng" : item.selected === null ? "Chưa chọn" : "Sai"}</span>
              ${item.page ? `<span class="badge badge-neutral">Trang ${item.page}</span>` : `<span class="badge badge-neutral">${esc(qGroupLabel(item))}</span>`}
            </div>
            ${item.page ? `<button class="page-chip" data-open-page="${item.page}">📷 Mở ảnh Trang ${item.page}</button>` : ""}
          </div>
          <p style="font-weight:700; margin-bottom:10px;">${esc(item.question)}</p>
          <div style="display:flex; flex-direction:column; gap:5px; font-size:0.88rem; margin-bottom:10px;">
            ${item.options
              .map((opt, oi) => {
                const isAns = oi === item.answer;
                const isSel = oi === item.selected;
                let style = "padding:6px 10px; border-radius:6px; border:1px solid var(--border);";
                if (isAns) style = "padding:6px 10px; border-radius:6px; border:1px solid var(--success); background:var(--success-soft); font-weight:600;";
                else if (isSel) style = "padding:6px 10px; border-radius:6px; border:1px solid var(--danger); background:var(--danger-soft);";
                return `<div style="${style}">${letters[oi]}. ${esc(opt)} ${isAns ? "✓" : isSel ? "✕ (Bạn chọn)" : ""}</div>`;
              })
              .join("")}
          </div>
          <div style="font-size:0.86rem; color:var(--text-muted); background:var(--surface-alt); padding:10px 12px; border-radius:6px;">
            <strong>Giải thích:</strong> ${formatKeyPoints(item.explanation)}
            ${item.doubt ? `<div style="margin-top:6px; color:var(--warning);">⚠️ Lưu ý: ${esc(item.doubt)}</div>` : ""}
          </div>
        </article>
      `;
      })
      .join("");

    container.innerHTML = `
      <div class="results-summary">
        <div class="card score-circle-card">
          <span class="badge ${score10 >= 8 ? "badge-success" : score10 >= 5 ? "badge-warning" : "badge-danger"}">
            ${score10 >= 8 ? "Xuất sắc!" : score10 >= 5 ? "Đạt yêu cầu" : "Cần ôn thêm"}
          </span>
          <div class="score-big">${score10.toFixed(1)}<span style="font-size:1.1rem; color:var(--text-light);">/10</span></div>
          <div style="font-weight:700;">Đúng ${correctCount}/${total} câu (${pct}%)</div>
          <div style="font-size:0.85rem; color:var(--text-light);">Thời gian: ${formatDuration(sess.elapsedSec)}</div>
          <div style="display:flex; flex-direction:column; gap:8px; width:100%; margin-top:8px;">
            ${
              wrongItems.length > 0
                ? `<button class="btn btn-primary btn-block" id="btn-retry-wrong">🔁 Làm lại ${wrongItems.length} câu sai ngay</button>`
                : ""
            }
            <button class="btn btn-outline btn-block" id="btn-new-quiz">🔄 Tạo đề kiểm tra mới</button>
          </div>
        </div>

        <div class="card">
          <h3 style="margin-bottom:14px;">Phân tích kết quả theo Chuyên đề</h3>
          ${breakdownHtml}
        </div>
      </div>

      <div class="section-heading">
        <h2>Chi tiết bài làm &amp; Giải thích (${visibleReview.length} câu)</h2>
        <div class="option-pills">
          <button class="choice-chip ${reviewFilter === "all" ? "selected" : ""}" data-rf="all">Tất cả (${total})</button>
          <button class="choice-chip ${reviewFilter === "wrong" ? "selected" : ""}" data-rf="wrong">Câu sai (${wrongItems.length})</button>
          <button class="choice-chip ${reviewFilter === "flagged" ? "selected" : ""}" data-rf="flagged">Đã gắn sao</button>
        </div>
      </div>
      <div>
        ${reviewHtml || `<div class="card" style="color:var(--text-light);">Không có câu hỏi nào trong mục lọc này.</div>`}
      </div>
    `;

    const retryBtn = document.getElementById("btn-retry-wrong");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        const retryPool = wrongItems.map((wi) => QUESTION_MAP.get(wi.id)).filter(Boolean);
        state.quiz.session = {
          title: `Làm lại ${retryPool.length} câu sai`,
          mode: "practice",
          showRefImage: false,
          items: retryPool.map((q) => toSessionItem(q, false)),
          currentIndex: 0,
          startedAt: Date.now(),
          remainingSec: 0,
          elapsedSec: 0,
          submitted: false
        };
        state.quiz.phase = "active";
        renderQuiz();
      });
    }

    document.getElementById("btn-new-quiz").addEventListener("click", () => {
      state.quiz.session = null;
      state.quiz.phase = "setup";
      renderQuiz();
    });

    container.querySelectorAll("[data-rf]").forEach((btn) =>
      btn.addEventListener("click", () => {
        reviewFilter = btn.dataset.rf;
        renderQuiz();
      })
    );

    container.querySelectorAll("[data-open-page]").forEach((btn) =>
      btn.addEventListener("click", () => openModal(Number(btn.dataset.openPage)))
    );
  }

  // ==================== GALLERY VIEW (51 PAGES) ====================
  function renderGallery() {
    const container = document.getElementById("view-gallery");
    const term = state.gallery.search.trim().toLowerCase();

    const filtered = PAGES.filter((p) => {
      if (state.gallery.filter === "b2" && p.unit !== "Bài 2") return false;
      if (state.gallery.filter === "b3" && p.unit !== "Bài 3") return false;
      if (state.gallery.filter === "annotated" && !p.hasAnnotations) return false;
      if (term) {
        const hay = `${p.page} trang ${p.page} ${p.unit} ${p.title} ${p.summary} ${p.annotations.join(" ")}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    const cardsHtml = filtered
      .map((p) => {
        let annoTag = "";
        if (p.hasAnnotations) {
          const cls = p.annotationType === "blue" || p.annotationType === "highlight" ? "blue" : p.annotationType === "pen" ? "pen" : "";
          const label = p.annotationType === "red" ? "🔴 Bút đỏ" : p.annotationType === "blue" ? "🔵 Bút xanh" : p.annotationType === "highlight" ? "🟩 Bút nhớ" : "🖊️ Đánh dấu";
          annoTag = `<span class="gallery-anno-tag ${cls}">${label}</span>`;
        }
        return `
        <article class="gallery-card" data-gallery-page="${p.page}">
          <div class="gallery-thumb-wrap">
            <img src="${esc(getThumbUrl(p.page))}" loading="lazy" alt="Trang ${p.page}" onerror="this.src='${esc(getImageUrl(p.page))}'" />
            <span class="gallery-page-tag">Trang ${p.page}</span>
            ${annoTag}
          </div>
          <div class="gallery-card-body">
            <span style="font-size:0.74rem; font-weight:700; color:var(--primary);">${esc(p.unit)}</span>
            <h4>${esc(p.title)}</h4>
            <p>${esc(p.summary)}</p>
          </div>
        </article>
      `;
      })
      .join("");

    container.innerHTML = `
      <div class="gallery-controls">
        <div>
          <h2 style="font-size:1.25rem;">Thư viện 51 Trang ảnh gốc (Sắp xếp Trang 18 → 68)</h2>
          <p style="font-size:0.86rem; color:var(--text-light);">Bấm vào từng trang để xem ảnh độ phân giải cao, phóng to đọc ghi chú bút đỏ/xanh và làm trắc nghiệm theo trang.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <input
            type="search"
            id="gallery-search-input"
            value="${esc(state.gallery.search)}"
            placeholder="Lọc từ khóa, số trang..."
            style="padding:7px 12px; border:1px solid var(--border-strong); border-radius:8px; min-width:220px;"
          />
        </div>
      </div>

      <div class="option-pills" style="margin-bottom:18px;">
        <button class="choice-chip ${state.gallery.filter === "all" ? "selected" : ""}" data-gf="all">Tất cả (${PAGES.length} trang)</button>
        <button class="choice-chip ${state.gallery.filter === "b2" ? "selected" : ""}" data-gf="b2">Bài 2 (Trang 18–36)</button>
        <button class="choice-chip ${state.gallery.filter === "b3" ? "selected" : ""}" data-gf="b3">Bài 3 (Trang 37–68)</button>
        <button class="choice-chip ${state.gallery.filter === "annotated" ? "selected" : ""}" data-gf="annotated">🖍️ Trang có đánh dấu (${PAGES.filter((p) => p.hasAnnotations).length})</button>
      </div>

      <div class="gallery-grid">
        ${cardsHtml || `<div class="card">Không tìm thấy trang nào khớp với từ khóa "${esc(state.gallery.search)}".</div>`}
      </div>
    `;

    const gInput = document.getElementById("gallery-search-input");
    gInput.addEventListener("input", (e) => {
      state.gallery.search = e.target.value;
      const pos = e.target.selectionStart;
      renderGallery();
      const newInput = document.getElementById("gallery-search-input");
      if (newInput) {
        newInput.focus();
        newInput.setSelectionRange(pos, pos);
      }
    });

    container.querySelectorAll("[data-gf]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.gallery.filter = btn.dataset.gf;
        renderGallery();
      })
    );

    container.querySelectorAll("[data-gallery-page]").forEach((card) =>
      card.addEventListener("click", () => openModal(Number(card.dataset.galleryPage)))
    );
    saveUiSession();
  }

  // ==================== LIGHTBOX IMAGE MODAL ====================
  function openModal(pageNum) {
    const p = PAGE_MAP.get(Number(pageNum)) || PAGES[0];
    if (!p) return;
    state.modal.open = true;
    state.modal.page = p.page;
    state.modal.zoom = 100;
    document.getElementById("image-modal").classList.remove("hidden");
    renderModalContent();
  }

  function closeModal() {
    state.modal.open = false;
    document.getElementById("image-modal").classList.add("hidden");
  }

  function renderModalContent() {
    const p = PAGE_MAP.get(state.modal.page);
    if (!p) return;
    const img = document.getElementById("modal-img");
    img.dataset.targetPage = String(p.page);
    loadProgressiveImage(img, p.page);
    img.style.width = state.modal.zoom === 100 ? "" : state.modal.zoom + "%";
    img.style.maxWidth = state.modal.zoom === 100 ? "100%" : "none";

    document.getElementById("modal-page-badge").textContent = "Trang " + p.page + " / 68";
    document.getElementById("modal-page-title").textContent = p.title;
    document.getElementById("modal-zoom-label").textContent = state.modal.zoom + "%";
    document.getElementById("modal-unit-badge").textContent = p.unit;
    document.getElementById("modal-page-summary").textContent = p.summary;

    document.getElementById("modal-prev-page").disabled = p.page <= 18;
    document.getElementById("modal-next-page").disabled = p.page >= 68;

    const annoBadge = document.getElementById("modal-anno-badge");
    const annoBox = document.getElementById("modal-anno-box");
    const annoList = document.getElementById("modal-anno-list");
    if (p.hasAnnotations && p.annotations.length) {
      annoBadge.classList.remove("hidden");
      annoBox.classList.remove("hidden");
      annoList.innerHTML = p.annotations.map((a) => `<li>${esc(a)}</li>`).join("");
    } else {
      annoBadge.classList.add("hidden");
      annoBox.classList.add("hidden");
    }

    const pageQs = QUESTIONS.filter((q) => q.page === p.page);
    const relDiv = document.getElementById("modal-related-questions");
    if (pageQs.length) {
      relDiv.innerHTML =
        `<div style="font-size:0.8rem; font-weight:700; color:var(--text-muted); margin-top:4px;">Câu hỏi trắc nghiệm từ trang ${p.page} (${pageQs.length}):</div>` +
        pageQs
          .map(
            (q) =>
              `<button class="related-q-chip" data-rq-page="${p.page}">❓ ${esc(q.question)}</button>`
          )
          .join("");
      relDiv.querySelectorAll("[data-rq-page]").forEach((btn) =>
        btn.addEventListener("click", () => {
          closeModal();
          startQuickQuiz({
            mode: "practice",
            source: "page",
            page: p.page,
            count: pageQs.length,
            title: `Trắc nghiệm Trang ${p.page}`
          });
        })
      );
    } else {
      relDiv.innerHTML = `<div style="font-size:0.8rem; color:var(--text-light);">Trang này nằm trong phần mở rộng/chuyển tiếp; bấm nút trên để làm toàn bộ chuyên đề.</div>`;
    }
  }

  function initModalHandlers() {
    document.getElementById("modal-close").addEventListener("click", closeModal);
    document.getElementById("modal-backdrop").addEventListener("click", closeModal);
    document.getElementById("modal-prev-page").addEventListener("click", () => {
      if (state.modal.page > 18) {
        state.modal.page--;
        renderModalContent();
      }
    });
    document.getElementById("modal-next-page").addEventListener("click", () => {
      if (state.modal.page < 68) {
        state.modal.page++;
        renderModalContent();
      }
    });
    document.getElementById("modal-zoom-in").addEventListener("click", () => {
      state.modal.zoom = Math.min(250, state.modal.zoom + 25);
      renderModalContent();
    });
    document.getElementById("modal-zoom-out").addEventListener("click", () => {
      state.modal.zoom = Math.max(50, state.modal.zoom - 25);
      renderModalContent();
    });
    document.getElementById("modal-zoom-reset").addEventListener("click", () => {
      state.modal.zoom = 100;
      renderModalContent();
    });

    document.getElementById("modal-go-study").addEventListener("click", () => {
      const p = PAGE_MAP.get(state.modal.page);
      closeModal();
      if (p) {
        state.study.lessonId = p.lessonId;
        state.study.subTab = "lesson";
        state.study.currentPage = p.page;
        setView("study");
      }
    });

    document.getElementById("modal-go-quiz").addEventListener("click", () => {
      const p = PAGE_MAP.get(state.modal.page);
      closeModal();
      if (p) {
        const l = LESSON_MAP.get(p.lessonId);
        startQuickQuiz({
          mode: "practice",
          source: "lessons",
          selectedLessons: [p.lessonId],
          count: 999,
          title: l ? l.title : "Chuyên đề"
        });
      }
    });

    // Drag to pan inside modal canvas
    const canvas = document.getElementById("modal-canvas");
    let isPanning = false;
    let startX = 0;
    let startY = 0;
    let scrollL = 0;
    let scrollT = 0;
    canvas.addEventListener("mousedown", (e) => {
      isPanning = true;
      startX = e.pageX - canvas.offsetLeft;
      startY = e.pageY - canvas.offsetTop;
      scrollL = canvas.scrollLeft;
      scrollT = canvas.scrollTop;
    });
    window.addEventListener("mouseup", () => {
      isPanning = false;
    });
    canvas.addEventListener("mousemove", (e) => {
      if (!isPanning) return;
      e.preventDefault();
      const x = e.pageX - canvas.offsetLeft;
      const y = e.pageY - canvas.offsetTop;
      canvas.scrollLeft = scrollL - (x - startX);
      canvas.scrollTop = scrollT - (y - startY);
    });
  }

  // ==================== GLOBAL SEARCH ====================
  function initGlobalSearch() {
    const input = document.getElementById("global-search-input");
    const dropdown = document.getElementById("global-search-results");

    input.addEventListener("input", () => {
      const raw = input.value.trim().toLowerCase();
      if (!raw) {
        dropdown.classList.add("hidden");
        return;
      }

      const hits = [];
      PAGES.forEach((p) => {
        const hay = `${p.page} trang ${p.page} ${p.title} ${p.summary} ${p.annotations.join(" ")}`.toLowerCase();
        if (hay.includes(raw)) {
          hits.push({
            kind: "page",
            badge: `🖼️ Trang ${p.page}`,
            title: p.title,
            text: p.summary,
            page: p.page
          });
        }
      });

      ALL_QS.forEach((q) => {
        if (q.question.toLowerCase().includes(raw) || (q.explanation || "").toLowerCase().includes(raw) || q.options.some((o) => o.toLowerCase().includes(raw))) {
          hits.push({
            kind: "question",
            badge: q.page ? `❓ Trắc nghiệm · Tr. ${q.page}` : `🏫 Ngân hàng đề · ${BANK_TOPICS[q.topic] || ""}`,
            title: q.question,
            text: q.explanation,
            qId: q.id,
            page: q.page
          });
        }
      });

      const top = hits.slice(0, 12);
      if (!top.length) {
        dropdown.innerHTML = `<div style="padding:10px; font-size:0.85rem; color:var(--text-light);">Không tìm thấy kết quả cho "${esc(raw)}".</div>`;
      } else {
        dropdown.innerHTML = top
          .map(
            (h, i) => `
          <div class="search-hit" data-hit-idx="${i}">
            <div class="search-hit-top"><span>${esc(h.badge)}</span></div>
            <div class="search-hit-text"><strong>${esc(h.title)}</strong></div>
          </div>
        `
          )
          .join("");
        dropdown.querySelectorAll(".search-hit").forEach((el, i) => {
          el.addEventListener("click", () => {
            const h = top[i];
            dropdown.classList.add("hidden");
            input.blur();
            if (h.kind === "page") {
              openModal(h.page);
            } else {
              startQuickQuiz({
                mode: "practice",
                source: "ids",
                ids: [h.qId],
                count: 1,
                title: "Câu hỏi tìm được"
              });
            }
          });
        });
      }
      dropdown.classList.remove("hidden");
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-box")) dropdown.classList.add("hidden");
    });
  }

  // ==================== KEYBOARD SHORTCUTS ====================
  function initKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") {
        return;
      }

      if (state.modal.open) {
        if (e.key === "Escape") closeModal();
        else if (e.key === "ArrowLeft" && state.modal.page > 18) {
          state.modal.page--;
          renderModalContent();
        } else if (e.key === "ArrowRight" && state.modal.page < 68) {
          state.modal.page++;
          renderModalContent();
        }
        return;
      }

      if (state.view === "flashcards") {
        const deck = state.flashcards.cards;
        if (!deck.length) return;
        if (e.key === " ") {
          e.preventDefault();
          state.flashcards.flipped = !state.flashcards.flipped;
          renderFlashcards();
        } else if (e.key === "ArrowLeft" && state.flashcards.index > 0) {
          state.flashcards.index--;
          state.flashcards.flipped = false;
          renderFlashcards();
        } else if (e.key === "ArrowRight" && state.flashcards.index < deck.length - 1) {
          state.flashcards.index++;
          state.flashcards.flipped = false;
          renderFlashcards();
        } else if (e.key === "1") {
          const btn = document.getElementById("fc-mark-unknown");
          if (btn) btn.click();
        } else if (e.key === "2") {
          const btn = document.getElementById("fc-mark-known");
          if (btn) btn.click();
        }
        return;
      }

      if (state.view === "quiz" && state.quiz.phase === "active" && state.quiz.session) {
        const sess = state.quiz.session;
        const q = sess.items[sess.currentIndex];
        const keyMap = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
        const lower = e.key.toLowerCase();
        if (lower in keyMap && !q.locked) {
          const idx = keyMap[lower];
          if (idx < q.options.length) {
            q.selected = idx;
            if (sess.mode === "practice") {
              q.locked = true;
              recordQuestionResult(q.id, idx === q.answer);
              saveProgress();
            }
            renderQuiz();
          }
        } else if (e.key === "ArrowLeft" && sess.currentIndex > 0) {
          sess.currentIndex--;
          renderQuiz();
        } else if (e.key === "ArrowRight" && sess.currentIndex < sess.items.length - 1) {
          sess.currentIndex++;
          renderQuiz();
        } else if (lower === "f") {
          const btn = document.getElementById("btn-flag-q");
          if (btn) btn.click();
        }
      }
    });
  }

  // ==================== INIT ====================
  function init() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => setView(btn.dataset.view));
    });
    document.getElementById("brand-home").addEventListener("click", () => setView("dashboard"));
    document.getElementById("brand-home").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") setView("dashboard");
    });

    applyUnderlineMode();
    initModalHandlers();
    initGlobalSearch();
    initKeyboardShortcuts();
    window.addEventListener("pagehide", saveUiSession);
    if (!restoreUiSession()) {
      rebuildFlashcardDeck(true);
      setView("dashboard");
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
