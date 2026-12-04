(function () {
  "use strict";

  var THEME_KEY = "afr-theme";
  var LEGACY_THEME_KEY = "indieradar-theme";
  var LOCALE_COOKIE = "afr-locale";
  var SAVED_ITEMS_KEY = "afr-saved-items";
  var LEGACY_BOOKMARKS_KEY = "indieradar-bookmarks";
  var TURNSTILE_SCRIPT_ID = "cf-turnstile-api-script";
  var TURNSTILE_SRC =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  var COLLAPSED_TAG_LIMIT = 10;
  var MAX_BACKUP_BYTES = 2 * 1024 * 1024;
  var MAX_BACKUP_ITEMS = 2000;
  var FORBIDDEN_KEYS = { __proto__: 1, constructor: 1, prototype: 1 };
  var VALID_TABS = {
    top: 1,
    all: 1,
    revenue: 1,
    launch: 1,
    pain_point: 1,
    ai_trend: 1,
    saved: 1,
  };
  var VALID_CATEGORIES = {
    revenue: 1,
    launch: 1,
    pain_point: 1,
    ai_trend: 1,
  };
  var VALID_METRIC_TYPES = { revenue: 1, heat: 1, pain: 1 };
  var CATEGORY_BORDER_CLASS = {
    revenue: "border-l-emerald-500 dark:border-l-emerald-400",
    launch: "border-l-amber-500 dark:border-l-amber-400",
    pain_point: "border-l-blue-600 dark:border-l-blue-400",
    ai_trend: "border-l-slate-500 dark:border-l-slate-400",
  };
  var HIGHLIGHT_CLASSES = [
    "border-blue-500",
    "ring-2",
    "ring-blue-500/30",
    "shadow-md",
    "dark:border-blue-400",
    "dark:ring-blue-400/30",
  ];
  var BASE_BORDER_CLASSES = [
    "border-slate-200/90",
    "hover:border-slate-300",
    "hover:shadow-sm",
    "dark:border-slate-800",
    "dark:hover:border-slate-700",
  ];

  function escapeHtml(raw) {
    if (raw === null || raw === undefined) return "";
    return String(raw)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpUrl(raw) {
    if (typeof raw !== "string") return "#";
    var trimmed = raw.trim();
    if (!trimmed) return "#";
    try {
      var parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch (_) {}
    return "#";
  }

  function renderIconSvg(id, cls, opts) {
    var solid = opts && opts.solid;
    var filled = opts && opts.filled;
    var extra = opts && opts.extra ? " " + opts.extra : "";
    var fillAttr = solid
      ? 'fill="currentColor" stroke="none"'
      : 'fill="' +
        (filled ? "currentColor" : "none") +
        '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ' +
      fillAttr +
      ' aria-hidden="true" class="' +
      cls +
      '"' +
      extra +
      '><use href="#' +
      id +
      '"/></svg>'
    );
  }

  function trackEvent(name, params) {
    try {
      if (typeof window.gtag === "function") {
        window.gtag("event", name, params || {});
      }
      if (window.posthog && typeof window.posthog.capture === "function") {
        window.posthog.capture(name, params || {});
      }
    } catch (_) {}
  }

  function normalizeTheme(raw) {
    return raw === "light" || raw === "dark" || raw === "system"
      ? raw
      : "system";
  }

  function nextThemeMode(mode) {
    if (mode === "system") return "light";
    if (mode === "light") return "dark";
    return "system";
  }

  function applyTheme(mode) {
    var prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    var isDark = mode === "dark" || (mode !== "light" && prefersDark);
    document.documentElement.classList.toggle("dark", isDark);

    var buttons = document.querySelectorAll("[data-afr-theme-toggle]");
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var prefix = btn.getAttribute("data-label-prefix") || "Theme";
      var modeLabel = btn.getAttribute("data-label-" + mode) || mode;
      var full = prefix + ": " + modeLabel;
      btn.setAttribute("aria-label", full);
      btn.setAttribute("title", full);
      var icons = btn.querySelectorAll("[data-afr-theme-icon]");
      for (var j = 0; j < icons.length; j++) {
        var icon = icons[j];
        icon.classList.toggle(
          "hidden",
          icon.getAttribute("data-afr-theme-icon") !== mode
        );
      }
    }
  }

  function initTheme() {
    var mode = "system";
    try {
      mode = normalizeTheme(
        localStorage.getItem(THEME_KEY) ||
          localStorage.getItem(LEGACY_THEME_KEY)
      );
    } catch (_) {}
    applyTheme(mode);
  }

  function sanitizeSavedRecord(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    var id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || id.length > 160 || FORBIDDEN_KEYS[id]) return null;
    var dateKey = typeof raw.dateKey === "string" ? raw.dateKey.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
    var sourceUrl = safeHttpUrl(raw.sourceUrl);
    if (sourceUrl === "#") return null;
    var score =
      typeof raw.score === "number" && isFinite(raw.score)
        ? Math.min(10, Math.max(0, raw.score))
        : 0;
    var title =
      typeof raw.title === "string" && raw.title.trim()
        ? raw.title.trim().slice(0, 400)
        : typeof raw.titleOrig === "string" && raw.titleOrig.trim()
          ? raw.titleOrig.trim().slice(0, 400)
          : typeof raw.titleZh === "string" && raw.titleZh.trim()
            ? raw.titleZh.trim().slice(0, 400)
            : "";
    if (!title) return null;
    var category = VALID_CATEGORIES[raw.category] ? raw.category : "launch";
    var metricType = VALID_METRIC_TYPES[raw.metricType]
      ? raw.metricType
      : category === "revenue"
        ? "revenue"
        : category === "pain_point"
          ? "pain"
          : "heat";
    var platform =
      typeof raw.sourcePlatform === "string" && raw.sourcePlatform.trim()
        ? raw.sourcePlatform.trim().slice(0, 40)
        : "producthunt";
    var tags = [];
    if (Array.isArray(raw.tags)) {
      for (var i = 0; i < raw.tags.length && tags.length < 16; i++) {
        if (typeof raw.tags[i] === "string" && raw.tags[i].trim()) {
          tags.push(raw.tags[i].trim().slice(0, 64));
        }
      }
    }
    var topics = [];
    if (Array.isArray(raw.topics)) {
      for (var j = 0; j < raw.topics.length && topics.length < 12; j++) {
        if (typeof raw.topics[j] === "string" && raw.topics[j].trim()) {
          topics.push(raw.topics[j].trim().slice(0, 64));
        }
      }
    }
    var productUrl = safeHttpUrl(raw.productUrl);
    var discussionUrl = safeHttpUrl(raw.discussionUrl);
    var slug =
      typeof raw.slug === "string" && raw.slug.trim()
        ? raw.slug.trim().slice(0, 220)
        : id;
    var out = {
      id: id,
      slug: slug,
      dateKey: dateKey,
      title: title,
      titleZh:
        typeof raw.titleZh === "string"
          ? raw.titleZh.trim().slice(0, 400)
          : title,
      titleOrig:
        typeof raw.titleOrig === "string"
          ? raw.titleOrig.trim().slice(0, 400)
          : title,
      category: category,
      whatItIs:
        typeof raw.whatItIs === "string" ? raw.whatItIs.trim().slice(0, 1200) : "",
      businessSignal:
        typeof raw.businessSignal === "string"
          ? raw.businessSignal.trim().slice(0, 1200)
          : "",
      indieTakeaway:
        typeof raw.indieTakeaway === "string"
          ? raw.indieTakeaway.trim().slice(0, 1200)
          : "",
      metricsBadge:
        typeof raw.metricsBadge === "string"
          ? raw.metricsBadge.trim().slice(0, 120)
          : "",
      metricType: metricType,
      tags: tags,
      score: score,
      isTopPick: Boolean(raw.isTopPick),
      sourcePlatform: platform,
      sourceSublabel:
        typeof raw.sourceSublabel === "string"
          ? raw.sourceSublabel.trim().slice(0, 120)
          : "",
      sourceUrl: sourceUrl,
      publishedAt:
        typeof raw.publishedAt === "string" && raw.publishedAt.trim()
          ? raw.publishedAt.trim().slice(0, 64)
          : dateKey + "T00:00:00.000Z",
    };
    if (productUrl !== "#") out.productUrl = productUrl;
    if (discussionUrl !== "#") out.discussionUrl = discussionUrl;
    if (typeof raw.ageBadge === "string" && raw.ageBadge.trim()) {
      out.ageBadge = raw.ageBadge.trim().slice(0, 64);
    }
    if (topics.length > 0) out.topics = topics;
    return out;
  }

  function readSavedMap() {
    var map = Object.create(null);
    try {
      var raw = JSON.parse(localStorage.getItem(SAVED_ITEMS_KEY) || "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        var keys = Object.keys(raw);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (FORBIDDEN_KEYS[k]) continue;
          var valid = sanitizeSavedRecord(raw[k]);
          if (valid && valid.id === k) map[k] = valid;
        }
      }
      var legacyIds = JSON.parse(
        localStorage.getItem(LEGACY_BOOKMARKS_KEY) || "[]"
      );
      if (Array.isArray(legacyIds)) {
        var migrated = false;
        for (var j = 0; j < legacyIds.length; j++) {
          var lid = legacyIds[j];
          if (typeof lid === "string" && !map[lid]) {
            var el = document.getElementById(lid);
            if (el && el.hasAttribute("data-afr-card")) {
              var extracted = extractCardData(el);
              if (extracted) {
                delete extracted.lensWhat;
                delete extracted.lensBiz;
                delete extracted.lensPlaybook;
                delete extracted.isDetail;
                map[lid] = extracted;
                migrated = true;
              }
            }
          }
        }
        if (migrated) writeSavedMap(map);
      }
    } catch (_) {}
    return map;
  }

  function writeSavedMap(map) {
    try {
      localStorage.setItem(SAVED_ITEMS_KEY, JSON.stringify(map));
      localStorage.setItem(
        LEGACY_BOOKMARKS_KEY,
        JSON.stringify(Object.keys(map))
      );
    } catch (_) {}
  }

  function syncBookmarkButtons() {
    var map = readSavedMap();
    var count = Object.keys(map).length;
    var countEls = document.querySelectorAll("[data-afr-saved-count]");
    for (var k = 0; k < countEls.length; k++) {
      countEls[k].textContent = String(count);
    }
    var btns = document.querySelectorAll("[data-afr-bookmark]");
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      var id = btn.getAttribute("data-signal-id") || "";
      var saved = Boolean(id && map[id]);
      btn.setAttribute("aria-pressed", saved ? "true" : "false");
      var savedLabel = btn.getAttribute("data-saved-label") || "Saved";
      var saveLabel = btn.getAttribute("data-save-label") || "Save";
      btn.setAttribute("title", saved ? savedLabel : saveLabel);
      if (btn.getAttribute("data-compact-bookmark") === "1") {
        btn.setAttribute("aria-label", saved ? savedLabel : saveLabel);
      }
      var labelEl = btn.querySelector("[data-afr-bookmark-label]");
      if (labelEl) {
        labelEl.textContent = saved ? savedLabel : saveLabel;
      }
      var iconSvg = btn.querySelector("[data-afr-bookmark-icon]");
      if (iconSvg) {
        iconSvg.setAttribute("fill", saved ? "currentColor" : "none");
      }
      var activeCls = (btn.getAttribute("data-active-class") || "").split(/\s+/);
      var idleCls = (btn.getAttribute("data-idle-class") || "").split(/\s+/);
      for (var a = 0; a < activeCls.length; a++) {
        if (activeCls[a]) btn.classList.toggle(activeCls[a], saved);
      }
      for (var b = 0; b < idleCls.length; b++) {
        if (idleCls[b]) btn.classList.toggle(idleCls[b], !saved);
      }
    }
  }

  function persistLocale(loc) {
    if (!loc) return;
    var secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie =
      LOCALE_COOKIE +
      "=" +
      encodeURIComponent(loc) +
      "; path=/; max-age=31536000; SameSite=Lax" +
      secure;
  }

  function closeLangMenus() {
    var menus = document.querySelectorAll("[data-afr-lang-menu]");
    var toggles = document.querySelectorAll("[data-afr-lang-toggle]");
    for (var i = 0; i < menus.length; i++) menus[i].classList.add("hidden");
    for (var j = 0; j < toggles.length; j++) {
      toggles[j].setAttribute("aria-expanded", "false");
    }
  }

  function closeDateMenus() {
    var menus = document.querySelectorAll("[data-afr-date-menu]");
    var toggles = document.querySelectorAll("[data-afr-date-toggle]");
    var chevrons = document.querySelectorAll("[data-afr-date-chevron]");
    for (var i = 0; i < menus.length; i++) menus[i].classList.add("hidden");
    for (var j = 0; j < toggles.length; j++) {
      toggles[j].setAttribute("aria-expanded", "false");
    }
    for (var k = 0; k < chevrons.length; k++) {
      chevrons[k].classList.remove("rotate-180");
    }
  }

  function copyText(text) {
    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return copyFallback(text);
        }
      );
    }
    return Promise.resolve(copyFallback(text));
  }

  function copyFallback(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  var turnstileLoading = null;
  function ensureTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (turnstileLoading) return turnstileLoading;
    turnstileLoading = new Promise(function (resolve) {
      var existing = document.getElementById(TURNSTILE_SCRIPT_ID);
      if (existing) {
        existing.addEventListener("load", function () { resolve(); }, { once: true });
        existing.addEventListener("error", function () { resolve(); }, { once: true });
        return;
      }
      var s = document.createElement("script");
      s.id = TURNSTILE_SCRIPT_ID;
      s.src = TURNSTILE_SRC;
      s.async = true;
      s.defer = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { resolve(); };
      document.head.appendChild(s);
    });
    return turnstileLoading;
  }

  function mountTurnstileSlot(slot) {
    if (!slot || slot.getAttribute("data-mounted") === "1") return;
    var sitekey = slot.getAttribute("data-sitekey");
    if (!sitekey) return;
    slot.setAttribute("data-mounted", "1");
    var action = slot.getAttribute("data-action") || "submit";
    var form = slot.closest("form");
    ensureTurnstile().then(function () {
      if (!window.turnstile || !slot.isConnected) return;
      var wid = window.turnstile.render(slot, {
        sitekey: sitekey,
        action: action,
        theme: "auto",
        size: "flexible",
        appearance: "interaction-only",
        callback: function (tok) {
          if (form) form.setAttribute("data-turnstile-token", tok || "");
        },
        "expired-callback": function () {
          if (form) form.removeAttribute("data-turnstile-token");
        },
        "error-callback": function () {
          if (form) form.removeAttribute("data-turnstile-token");
        },
      });
      slot.setAttribute("data-widget-id", wid || "");
    });
  }

  function handleNewsletterSubmit(form, e) {
    e.preventDefault();
    var emailInput = form.querySelector('input[name="email"]');
    var hpInput = form.querySelector('input[name="website"]');
    var submitBtn = form.querySelector('button[type="submit"]');
    var statusEl = form.querySelector("[data-afr-newsletter-status]");
    var email = emailInput ? emailInput.value.trim() : "";
    if (!email || form.getAttribute("data-submitting") === "1") return;

    form.setAttribute("data-submitting", "1");
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent =
        form.getAttribute("data-msg-submitting") || "Submitting...";
      statusEl.classList.remove("hidden", "text-rose-600", "dark:text-rose-400");
      statusEl.classList.add("text-slate-600", "dark:text-slate-300");
    }

    var payload = {
      email: email,
      locale: form.getAttribute("data-locale") || "en",
      website: hpInput ? hpInput.value : "",
    };
    var tsToken = form.getAttribute("data-turnstile-token");
    if (tsToken) payload.turnstileToken = tsToken;

    fetch("/api/newsletter/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            return { res: res, data: data };
          });
      })
      .then(function (out) {
        var msg = form.getAttribute("data-msg-error") || "Request failed";
        var isOk = false;
        if (out.res.ok && out.data && out.data.ok) {
          isOk = true;
          if (out.data.status === "already_subscribed") {
            msg = form.getAttribute("data-msg-already") || msg;
          } else if (out.data.status === "confirmation_required") {
            msg = form.getAttribute("data-msg-confirm") || msg;
          } else if (out.data.status === "pending_mailer") {
            msg = form.getAttribute("data-msg-pending") || msg;
          } else {
            msg = form.getAttribute("data-msg-success") || msg;
          }
          if (emailInput) emailInput.value = "";
        } else if (
          out.res.status === 429 ||
          (out.data && out.data.code === "RATE_LIMITED")
        ) {
          msg = form.getAttribute("data-msg-ratelimited") || msg;
        } else if (out.data && out.data.code === "DB_NOT_CONFIGURED") {
          msg = form.getAttribute("data-msg-local") || msg;
        }
        if (statusEl) {
          statusEl.textContent = msg;
          statusEl.classList.remove(
            "hidden",
            "text-slate-600",
            "dark:text-slate-300",
            "text-rose-600",
            "dark:text-rose-400",
            "text-emerald-700",
            "dark:text-emerald-300"
          );
          if (isOk) {
            statusEl.classList.add("text-emerald-700", "dark:text-emerald-300");
          } else {
            statusEl.classList.add("text-rose-600", "dark:text-rose-400");
          }
        }
      })
      .catch(function () {
        if (statusEl) {
          statusEl.textContent =
            form.getAttribute("data-msg-error") || "Request failed";
          statusEl.classList.remove("hidden");
          statusEl.classList.add("text-rose-600", "dark:text-rose-400");
        }
      })
      .finally(function () {
        form.removeAttribute("data-submitting");
        if (submitBtn) submitBtn.disabled = false;
      });
  }

  function handleFeedbackSubmit(form, e) {
    e.preventDefault();
    var msgInput = form.querySelector('textarea[name="message"]');
    var contactInput = form.querySelector('input[name="contact"]');
    var typeInput = form.querySelector('input[name="type"]:checked');
    var hpInput = form.querySelector('input[name="website"]');
    var submitBtn = form.querySelector('button[type="submit"]');
    var statusEl = form.querySelector("[data-afr-feedback-status]");
    var minLen = parseInt(form.getAttribute("data-min-length") || "5", 10);
    var message = msgInput ? msgInput.value.trim() : "";

    if (form.getAttribute("data-submitting") === "1") return;
    if (message.length < minLen) {
      if (statusEl) {
        statusEl.textContent =
          form.getAttribute("data-msg-tooshort") || "Message is too short";
        statusEl.classList.remove("hidden", "text-emerald-700", "dark:text-emerald-300");
        statusEl.classList.add("text-rose-600", "dark:text-rose-400");
      }
      if (msgInput) msgInput.focus();
      return;
    }

    form.setAttribute("data-submitting", "1");
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent =
        form.getAttribute("data-msg-submitting") || "Submitting...";
      statusEl.classList.remove("hidden", "text-rose-600", "dark:text-rose-400");
      statusEl.classList.add("text-slate-600", "dark:text-slate-300");
    }

    var payload = {
      type: typeInput ? typeInput.value : "suggestion",
      message: message,
      contact: contactInput ? contactInput.value.trim() : "",
      locale: form.getAttribute("data-locale") || "en",
      pagePath: window.location.pathname + window.location.search,
      website: hpInput ? hpInput.value : "",
    };
    var tsToken = form.getAttribute("data-turnstile-token");
    if (tsToken) payload.turnstileToken = tsToken;

    fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            return { res: res, data: data };
          });
      })
      .then(function (out) {
        var msg = form.getAttribute("data-msg-error") || "Request failed";
        var isOk = false;
        if (out.res.ok && out.data && out.data.ok) {
          isOk = true;
          msg = form.getAttribute("data-msg-success") || msg;
          if (msgInput) msgInput.value = "";
        } else if (
          out.res.status === 429 ||
          (out.data && out.data.code === "RATE_LIMITED")
        ) {
          msg = form.getAttribute("data-msg-ratelimited") || msg;
        } else if (out.data && out.data.code === "DB_NOT_CONFIGURED") {
          msg = form.getAttribute("data-msg-local") || msg;
        }
        if (statusEl) {
          statusEl.textContent = msg;
          statusEl.classList.remove(
            "hidden",
            "text-slate-600",
            "dark:text-slate-300",
            "text-rose-600",
            "dark:text-rose-400",
            "text-emerald-700",
            "dark:text-emerald-300"
          );
          if (isOk) {
            statusEl.classList.add("text-emerald-700", "dark:text-emerald-300");
          } else {
            statusEl.classList.add("text-rose-600", "dark:text-rose-400");
          }
        }
      })
      .catch(function () {
        if (statusEl) {
          statusEl.textContent =
            form.getAttribute("data-msg-error") || "Request failed";
          statusEl.classList.remove("hidden");
          statusEl.classList.add("text-rose-600", "dark:text-rose-400");
        }
      })
      .finally(function () {
        form.removeAttribute("data-submitting");
        if (submitBtn) submitBtn.disabled = false;
      });
  }

  function extractCardTags(cardEl) {
    var rawAttr = cardEl.getAttribute("data-afr-tags");
    if (rawAttr !== null) {
      if (!rawAttr) return [];
      var split = rawAttr.split("\u001f");
      var out = [];
      for (var i = 0; i < split.length; i++) {
        if (split[i]) out.push(split[i]);
      }
      return out;
    }
    var tagEls = cardEl.querySelectorAll('[data-afr-f="tag"]');
    var tags = [];
    for (var j = 0; j < tagEls.length; j++) {
      var t = (tagEls[j].textContent || "").trim();
      if (t) tags.push(t);
    }
    return tags;
  }

  function extractCardData(cardEl) {
    if (!cardEl) return null;
    var id = cardEl.getAttribute("id") || "";
    if (!id) return null;
    var q = function (sel) {
      var el = cardEl.querySelector(sel);
      return el ? (el.textContent || "").trim() : "";
    };
    var linkHref = function (sel) {
      var el = cardEl.querySelector(sel);
      return el ? el.getAttribute("href") || "" : "";
    };
    var tags = extractCardTags(cardEl);
    var topicEls = cardEl.querySelectorAll("[data-afr-topic]");
    var topics = [];
    for (var j = 0; j < topicEls.length; j++) {
      var tp = topicEls[j].getAttribute("data-afr-topic");
      if (tp) topics.push(tp);
    }
    var sublabelRaw = q('[data-afr-f="sublabel"]').replace(/^\s*·\s*/, "");
    return {
      id: id,
      slug: cardEl.getAttribute("data-afr-slug") || id,
      dateKey: cardEl.getAttribute("data-afr-date") || "",
      title: q('[data-afr-f="title"]'),
      titleOrig: cardEl.getAttribute("data-afr-title-orig") || "",
      titleZh: "",
      metricsBadge: q('[data-afr-f="badge"]'),
      metricType: cardEl.getAttribute("data-afr-metric-type") || "heat",
      category: cardEl.getAttribute("data-category") || "launch",
      score: parseFloat(cardEl.getAttribute("data-afr-score") || "0") || 0,
      isTopPick: cardEl.getAttribute("data-top-pick") === "1",
      whatItIs: q('[data-afr-f="what"]'),
      businessSignal: q('[data-afr-f="biz"]'),
      indieTakeaway: q('[data-afr-f="playbook"]'),
      lensWhat: q('[data-afr-f="lens-what"]'),
      lensBiz: q('[data-afr-f="lens-biz"]'),
      lensPlaybook: q('[data-afr-f="lens-playbook"]'),
      tags: tags,
      topics: topics,
      sourcePlatform: cardEl.getAttribute("data-afr-platform") || "producthunt",
      sourceSublabel: sublabelRaw,
      sourceUrl: cardEl.getAttribute("data-afr-source-url") || "",
      productUrl: linkHref('[data-afr-f="product-link"]') || undefined,
      discussionUrl: linkHref('[data-afr-f="discussion-link"]') || undefined,
      isDetail: cardEl.hasAttribute("data-afr-detail-card"),
    };
  }

  function getPageMeta() {
    var body = document.body;
    var locale = (body && body.getAttribute("data-locale")) || "en";
    var siteUrl =
      (body && body.getAttribute("data-site-url")) || window.location.origin;
    var shareLinkLabel =
      (body && body.getAttribute("data-share-link-label")) || "Details:";
    return {
      locale: locale,
      siteUrl: siteUrl.replace(/\/$/, ""),
      shareLinkLabel: shareLinkLabel,
    };
  }

  // =========================================================================
  // Board Interactive Controller (Tabs, Linked Source/Tag Filters, Search,
  // Saved Vault & Export/Import, Top3 Locate, Cross-Archive Search)
  // Includes backward-compatible fallback for v7 edge-cached archive/hub HTML
  // rendered before [data-afr-board] was introduced.
  // =========================================================================
  var boardController = null;

  var LEGACY_SEARCH_FIELD_SELECTOR =
    '[data-afr-f="title"], [data-afr-f="badge"], [data-afr-f="what"], [data-afr-f="biz"], [data-afr-f="playbook"], [data-afr-f="tag"], [data-afr-topic]';

  function readLegacyCardSearchText(card) {
    if (card.__afrLegacySearchText !== undefined) {
      return card.__afrLegacySearchText;
    }
    var fields = card.querySelectorAll(LEGACY_SEARCH_FIELD_SELECTOR);
    var parts = [];
    for (var i = 0; i < fields.length; i++) {
      var text = fields[i].textContent;
      if (text) parts.push(text);
    }
    var orig = card.getAttribute("data-afr-title-orig");
    if (orig) parts.push(orig);
    var normalized = parts.join(" ").toLowerCase();
    card.__afrLegacySearchText = normalized;
    return normalized;
  }

  function initLegacyBoardController() {
    var pills = document.querySelectorAll("[data-afr-filter-cat]");
    if (!pills || pills.length === 0) return null;

    var defaultTab = "all";
    for (var d = 0; d < pills.length; d++) {
      if (pills[d].getAttribute("aria-pressed") === "true") {
        defaultTab = pills[d].getAttribute("data-afr-filter-cat") || "all";
        break;
      }
    }
    if (!VALID_TABS[defaultTab] || defaultTab === "saved") {
      defaultTab = pills[0].getAttribute("data-afr-filter-cat") || "all";
    }

    var legacyTab = defaultTab;
    var legacyQuery = "";

    try {
      var sp = new URLSearchParams(window.location.search);
      var qTab = sp.get("tab");
      if (qTab && VALID_TABS[qTab] && qTab !== "saved") {
        legacyTab = qTab;
      }
      var qSearch = sp.get("q");
      if (qSearch) {
        legacyQuery = qSearch.trim().slice(0, 64);
      }
    } catch (_) {}

    function syncLegacyUrl() {
      try {
        var url = new URL(window.location.href);
        if (legacyTab !== defaultTab) {
          url.searchParams.set("tab", legacyTab);
        } else {
          url.searchParams.delete("tab");
        }
        if (legacyQuery.trim()) {
          url.searchParams.set("q", legacyQuery.trim());
        } else {
          url.searchParams.delete("q");
        }
        var nextHref = url.pathname + url.search + url.hash;
        var curHref =
          window.location.pathname +
          window.location.search +
          window.location.hash;
        if (nextHref !== curHref) {
          window.history.replaceState(window.history.state, "", nextHref);
        }
      } catch (_) {}
    }

    function syncLegacySearchInputs() {
      var inputs = document.querySelectorAll("[data-afr-search]");
      for (var i = 0; i < inputs.length; i++) {
        if (inputs[i].value !== legacyQuery) {
          inputs[i].value = legacyQuery;
        }
      }
      var clears = document.querySelectorAll("[data-afr-search-clear]");
      var hasVal = legacyQuery.length > 0;
      for (var j = 0; j < clears.length; j++) {
        clears[j].classList.toggle("hidden", !hasVal);
      }
    }

    function applyLegacyFilters() {
      syncLegacySearchInputs();
      syncLegacyUrl();

      var catPills = document.querySelectorAll("[data-afr-filter-cat]");
      for (var i = 0; i < catPills.length; i++) {
        var pill = catPills[i];
        var isSel = pill.getAttribute("data-afr-filter-cat") === legacyTab;
        pill.setAttribute("aria-pressed", isSel ? "true" : "false");
        var onCls = (pill.getAttribute("data-active-class") || "").split(/\s+/);
        var offCls = (pill.getAttribute("data-idle-class") || "").split(/\s+/);
        for (var a = 0; a < onCls.length; a++) {
          if (onCls[a]) pill.classList.toggle(onCls[a], isSel);
        }
        for (var b = 0; b < offCls.length; b++) {
          if (offCls[b]) pill.classList.toggle(offCls[b], !isSel);
        }
        var cntBadge = pill.querySelector("[data-afr-tab-count]");
        if (cntBadge) {
          cntBadge.className =
            "rounded px-1.5 py-0.2 font-mono text-[11px] " +
            (isSel
              ? "bg-white/20 text-white"
              : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400");
        }
      }

      var qLower = legacyQuery.trim().toLowerCase();
      var cards = document.querySelectorAll("[data-afr-card]");
      var visible = 0;
      for (var c = 0; c < cards.length; c++) {
        var card = cards[c];
        var cat = card.getAttribute("data-category") || "";
        var isTop = card.getAttribute("data-top-pick") === "1";
        var catMatch =
          legacyTab === "all" ||
          (legacyTab === "top" ? isTop : cat === legacyTab);
        var qMatch =
          !qLower || readLegacyCardSearchText(card).indexOf(qLower) !== -1;
        var show = catMatch && qMatch;
        card.classList.toggle("hidden", !show);
        if (show) visible += 1;
      }

      var emptyEl = document.querySelector("[data-afr-empty-filter]");
      if (emptyEl) emptyEl.classList.toggle("hidden", visible > 0);
    }

    function focusLegacySignal(signalId) {
      if (!signalId) return;
      var el = document.getElementById(signalId);
      if (!el || !el.hasAttribute("data-afr-card")) return;
      if (el.classList.contains("hidden")) {
        legacyTab = "all";
        legacyQuery = "";
        applyLegacyFilters();
      }
      setTimeout(function () {
        if (typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 60);
    }

    function locateLegacyFromHash() {
      if (!window.location.hash) return;
      var targetId = "";
      try {
        targetId = decodeURIComponent(window.location.hash.slice(1)).trim();
      } catch (_) {
        targetId = window.location.hash.slice(1).trim();
      }
      if (targetId) focusLegacySignal(targetId);
    }

    window.addEventListener("hashchange", locateLegacyFromHash);

    return {
      setTab: function (tab) {
        if (!VALID_TABS[tab] || tab === "saved") return;
        legacyTab = tab;
        applyLegacyFilters();
      },
      toggleSavedTab: function () {},
      selectPlatform: function () {},
      selectTag: function () {},
      toggleTagsExpanded: function () {},
      setSearchQuery: function (q) {
        legacyQuery = (q || "").slice(0, 64);
        applyLegacyFilters();
      },
      resetAll: function () {
        legacyTab = "all";
        legacyQuery = "";
        applyLegacyFilters();
      },
      focusSignal: focusLegacySignal,
      exportSavedMarkdown: function () {},
      exportSavedJson: function () {},
      openImportDialog: function () {},
      refreshSavedIfActive: function () {},
      init: function () {
        applyLegacyFilters();
        locateLegacyFromHash();
      },
    };
  }

  function initBoardController() {
    var boardEl = document.querySelector("[data-afr-board]");
    if (!boardEl) return initLegacyBoardController();

    var i18nEl = document.getElementById("afr-board-i18n");
    var i18n = {};
    if (i18nEl) {
      try {
        i18n = JSON.parse(i18nEl.textContent || "{}") || {};
      } catch (_) {}
    }

    var meta = getPageMeta();
    var defaultTab = boardEl.getAttribute("data-default-tab") || "top";
    if (!VALID_TABS[defaultTab]) defaultTab = "top";
    var activeDate = boardEl.getAttribute("data-active-date") || "";
    var latestDate = boardEl.getAttribute("data-latest-date") || activeDate;
    var isHubPage = boardEl.getAttribute("data-is-hub") === "1";
    var isArchiveRoute = boardEl.getAttribute("data-is-archive") === "1";
    var hubKind = boardEl.getAttribute("data-hub-kind") || "";
    var hubSlug = boardEl.getAttribute("data-hub-slug") || "";

    var primaryListEl = boardEl.querySelector("[data-afr-primary-list]");
    var moreSectionEl = boardEl.querySelector("[data-afr-more-today]");
    var moreHeaderEl = boardEl.querySelector("[data-afr-more-today-header]");
    var moreListEl = boardEl.querySelector("[data-afr-more-list]");
    var inlineNewsletterEl = boardEl.querySelector(
      "[data-afr-inline-newsletter]"
    );
    var savedToolbarEl = boardEl.querySelector("[data-afr-saved-toolbar]");
    var savedListEl = boardEl.querySelector("[data-afr-saved-list]");
    var savedTitleEl = boardEl.querySelector("[data-afr-saved-title]");
    var savedNoticeEl = boardEl.querySelector("[data-afr-saved-notice]");
    var exportMdBtn = boardEl.querySelector("[data-afr-export-md]");
    var exportJsonBtn = boardEl.querySelector("[data-afr-export-json]");
    var importFileInput = boardEl.querySelector("[data-afr-import-input]");
    var emptyEl = boardEl.querySelector("[data-afr-empty-filter]");
    var emptyMsgEl = boardEl.querySelector("[data-afr-empty-msg]");
    var archiveLoadingEl = boardEl.querySelector("[data-afr-archive-loading]");
    var archiveSectionEl = boardEl.querySelector("[data-afr-archive-section]");
    var archiveHeadingEl = boardEl.querySelector("[data-afr-archive-heading]");
    var archiveListEl = boardEl.querySelector("[data-afr-archive-list]");
    var secondaryFiltersEl = boardEl.querySelector(
      "[data-afr-secondary-filters]"
    );
    var tagsRowEl = boardEl.querySelector("[data-afr-tags-row]");
    var tagsContainerEl = boardEl.querySelector("[data-afr-tags-container]");

    var pageCards = [];
    var pageCardById = Object.create(null);
    function collectCards(container, isMore) {
      if (!container) return;
      var els = container.querySelectorAll("[data-afr-card]");
      for (var i = 0; i < els.length; i++) {
        var cardEl = els[i];
        var d = extractCardData(cardEl);
        if (!d) continue;
        var hay = [
          d.title,
          d.titleOrig,
          d.whatItIs,
          d.businessSignal,
          d.indieTakeaway,
          d.metricsBadge,
        ]
          .concat(d.tags)
          .concat(d.topics)
          .join(" ")
          .toLowerCase();
        var rec = {
          el: cardEl,
          data: d,
          isMore: isMore,
          searchText: hay,
        };
        pageCards.push(rec);
        pageCardById[d.id] = rec;
      }
    }
    collectCards(primaryListEl, false);
    collectCards(moreListEl, true);

    var state = {
      activeTab: defaultTab,
      activePlatform: null,
      activeTag: null,
      tagsExpanded: false,
      searchQuery: "",
    };

    // Restore initial URL filter query params (matching parseRadarFilterQuery)
    try {
      var sp = new URLSearchParams(window.location.search);
      var qTab = sp.get("tab");
      var validQTab = qTab && VALID_TABS[qTab] ? qTab : null;
      var qSource = sp.get("source");
      var qTag = sp.get("tag");
      var qSearch = sp.get("q");
      if (qSource) {
        var hasPlat = pageCards.some(function (r) {
          return r.data.sourcePlatform === qSource;
        });
        if (hasPlat) state.activePlatform = qSource;
      }
      if (qTag) state.activeTag = qTag.trim().slice(0, 64) || null;
      if (qSearch) state.searchQuery = qSearch.trim().slice(0, 64);
      state.activeTab = validQTab || defaultTab;
      if (!validQTab && state.activeTab === "top" && pageCards.length > 0) {
        if (state.activePlatform) {
          var totalP = 0;
          var topP = 0;
          for (var pi = 0; pi < pageCards.length; pi++) {
            if (pageCards[pi].data.sourcePlatform === state.activePlatform) {
              totalP += 1;
              if (pageCards[pi].data.isTopPick) topP += 1;
            }
          }
          if (totalP > topP || topP === 0) state.activeTab = "all";
        } else if (state.activeTag) {
          var inTop = false;
          var inAll = false;
          for (var ti = 0; ti < pageCards.length; ti++) {
            if (pageCards[ti].data.tags.indexOf(state.activeTag) !== -1) {
              inAll = true;
              if (pageCards[ti].data.isTopPick) inTop = true;
            }
          }
          if (!inTop && inAll) state.activeTab = "all";
        }
      }
    } catch (_) {}

    var archiveTimer = null;
    var archiveController = null;
    var lastArchiveKey = "";
    var completedArchiveKey = "";
    var archiveResults = [];
    var highlightTimer = null;
    var savedNoticeTimer = null;

    function buildLocalePath(targetDate) {
      if (!targetDate || targetDate === latestDate) {
        return "/" + meta.locale;
      }
      return "/" + meta.locale + "/daily/" + encodeURIComponent(targetDate);
    }

    function getSavedItemsSorted() {
      var map = readSavedMap();
      var keys = Object.keys(map);
      var out = [];
      for (var i = 0; i < keys.length; i++) {
        var id = keys[i];
        var live = pageCardById[id];
        out.push(live ? live.data : map[id]);
      }
      out.sort(function (a, b) {
        if (a.dateKey !== b.dateKey) {
          return b.dateKey.localeCompare(a.dateKey);
        }
        return b.score - a.score;
      });
      return out;
    }

    function itemMatchesSearch(item, qLower) {
      if (!qLower) return true;
      var hay = [
        item.title,
        item.titleZh || "",
        item.titleOrig || "",
        item.whatItIs,
        item.businessSignal,
        item.indieTakeaway,
        item.metricsBadge,
      ]
        .concat(item.tags || [])
        .concat(item.topics || [])
        .join(" ")
        .toLowerCase();
      return hay.indexOf(qLower) !== -1;
    }

    function buildDynamicCardHtml(item, opts) {
      var labels = i18n.cardLabels || {};
      var pMeta = (i18n.platformMeta && i18n.platformMeta[item.sourcePlatform]) || {
        label: item.sourcePlatform,
        dotClass: "bg-slate-400",
      };
      var catLabel =
        (i18n.categories && i18n.categories[item.category]) || item.category;
      var borderCls =
        CATEGORY_BORDER_CLASS[item.category] || CATEGORY_BORDER_CLASS.launch;
      var lens = (i18n.lensByCategory && i18n.lensByCategory[item.category]) || {
        whatItIs: "What it is:",
        monetization: "Monetization:",
        playbook: "Playbook:",
      };
      var metricBadgeCls =
        item.metricType === "revenue"
          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30"
          : item.metricType === "pain"
            ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30"
            : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";
      var scoreText = (Number(item.score) || 0).toFixed(1);
      var slug = item.slug || item.id;
      var detailHref = "/" + meta.locale + "/signal/" + encodeURIComponent(slug);
      var safeSrc = safeHttpUrl(item.sourceUrl);
      var prodUrl = safeHttpUrl(item.productUrl);
      var discUrl = safeHttpUrl(item.discussionUrl);
      var hasProd = prodUrl !== "#";
      var hasDisc = discUrl !== "#" && discUrl !== prodUrl;
      var lensCols =
        meta.locale === "en"
          ? "sm:grid sm:grid-cols-[7.75rem_minmax(0,1fr)] sm:items-baseline sm:gap-2"
          : "sm:grid sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-2";

      var datePillHtml = "";
      if (opts && opts.archivedDateHref) {
        var archText = (labels.archivedFromTpl || "Saved from {date}").replace(
          "{date}",
          item.dateKey
        );
        datePillHtml =
          '<a href="' +
          escapeHtml(opts.archivedDateHref) +
          '" class="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25">' +
          renderIconSvg("afr-ic-calendar", "h-3 w-3") +
          "<span>" +
          escapeHtml(archText) +
          "</span></a>";
      } else if (opts && opts.hubDateHref) {
        datePillHtml =
          '<a href="' +
          escapeHtml(opts.hubDateHref) +
          '" class="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-blue-950/40 dark:hover:text-blue-300">' +
          renderIconSvg("afr-ic-calendar", "h-3 w-3") +
          "<span>" +
          escapeHtml(item.dateKey) +
          "</span></a>";
      }

      var tagsArr = Array.isArray(item.tags) ? item.tags : [];
      var visibleTagsHtml = "";
      for (var i = 0; i < Math.min(3, tagsArr.length); i++) {
        visibleTagsHtml +=
          '<span data-afr-f="tag" class="select-none rounded bg-slate-100/80 px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 dark:bg-slate-800/75 dark:text-slate-400">' +
          escapeHtml(tagsArr[i]) +
          "</span>";
      }

      var topicsArr = Array.isArray(item.topics) ? item.topics : [];
      var topicPillsHtml = "";
      for (var j = 0; j < Math.min(2, topicsArr.length); j++) {
        var tSlug = topicsArr[j];
        var tLabel =
          (i18n.topicShortLabels && i18n.topicShortLabels[tSlug]) || tSlug;
        topicPillsHtml +=
          '<a href="/' +
          meta.locale +
          "/topic/" +
          encodeURIComponent(tSlug) +
          '" target="_blank" rel="noopener" data-afr-topic="' +
          escapeHtml(tSlug) +
          '" class="inline-flex items-center gap-0.5 rounded-full border border-blue-200/80 bg-blue-50/55 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/70 hover:text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/35 dark:text-blue-300"><span>' +
          escapeHtml(tLabel) +
          "</span>" +
          renderIconSvg("afr-ic-arrow-up-right", "h-3 w-3 opacity-75") +
          "</a>";
      }

      var outboundHtml = "";
      if (hasDisc && hasProd) {
        outboundHtml =
          '<a href="' +
          escapeHtml(discUrl) +
          '" data-afr-f="discussion-link" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/90 bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"><span>' +
          escapeHtml(labels.viewSource || "Source") +
          "</span>" +
          renderIconSvg("afr-ic-external", "h-3 w-3 opacity-80") +
          '</a><a href="' +
          escapeHtml(prodUrl) +
          '" data-afr-f="product-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-7 items-center gap-1 rounded-md border border-blue-200/95 bg-blue-50/75 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/80 hover:text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/40 dark:text-blue-300"><span>' +
          escapeHtml(labels.visitProduct || "Website") +
          "</span>" +
          renderIconSvg("afr-ic-arrow-up-right", "h-3.5 w-3.5") +
          "</a>";
      } else {
        var singleHref = hasProd ? prodUrl : hasDisc ? discUrl : safeSrc;
        outboundHtml =
          '<a href="' +
          escapeHtml(singleHref) +
          '" data-afr-f="' +
          (hasProd ? "product-link" : "discussion-link") +
          '" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/95 bg-slate-50/90 px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/80 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200"><span>' +
          escapeHtml(
            hasProd
              ? labels.visitProduct || "Website"
              : labels.viewSource || "Source"
          ) +
          "</span>" +
          renderIconSvg("afr-ic-external", "h-3.5 w-3.5") +
          "</a>";
      }

      var scoreTitle =
        (item.isTopPick
          ? (labels.topPickTooltipTpl || "Top Pick ({score}/10)").replace(
              "{score}",
              scoreText
            )
          : labels.scoreTooltip || "Score") +
        " · " +
        (labels.readDetail || "Full Breakdown");

      return (
        '<article id="' +
        escapeHtml((opts && opts.domIdPrefix ? opts.domIdPrefix : "") + item.id) +
        '" data-afr-card data-category="' +
        escapeHtml(item.category) +
        '" data-top-pick="' +
        (item.isTopPick ? "1" : "0") +
        '" data-afr-slug="' +
        escapeHtml(slug) +
        '" data-afr-date="' +
        escapeHtml(item.dateKey) +
        '" data-afr-score="' +
        scoreText +
        '" data-afr-platform="' +
        escapeHtml(item.sourcePlatform) +
        '" data-afr-metric-type="' +
        escapeHtml(item.metricType) +
        '" data-afr-source-url="' +
        escapeHtml(safeSrc) +
        '" data-afr-tags="' +
        escapeHtml(tagsArr.join("\u001f")) +
        '" class="group scroll-mt-28 rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 transition-all duration-300 hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:bg-[#111827] dark:hover:border-slate-700"><div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"><div class="flex flex-wrap items-center gap-2"><a href="/' +
        meta.locale +
        "/source/" +
        encodeURIComponent(item.sourcePlatform) +
        '" class="inline-flex items-center gap-1.5 font-medium text-slate-700 transition-colors hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"><span class="h-2 w-2 rounded-full ' +
        escapeHtml(pMeta.dotClass) +
        '"></span>' +
        escapeHtml(pMeta.label) +
        "</a>" +
        (item.sourceSublabel
          ? '<span data-afr-f="sublabel" class="text-slate-400 dark:text-slate-500">&middot; ' +
            escapeHtml(item.sourceSublabel) +
            "</span>"
          : "") +
        '<span class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">' +
        escapeHtml(catLabel) +
        "</span>" +
        (item.ageBadge
          ? '<span class="rounded border border-slate-200/80 bg-slate-50/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-500 tabular-nums dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-400">' +
            escapeHtml(item.ageBadge) +
            "</span>"
          : "") +
        datePillHtml +
        '</div><div class="flex items-center gap-1.5 tabular-nums"><span data-afr-f="badge" class="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] font-semibold ' +
        metricBadgeCls +
        '">' +
        escapeHtml(item.metricsBadge) +
        '</span><a href="' +
        escapeHtml(detailHref) +
        '" title="' +
        escapeHtml(scoreTitle) +
        '" class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors ' +
        (item.isTopPick
          ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 hover:border-orange-300 hover:bg-orange-100/80 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300"
          : "border-slate-200 bg-slate-50 font-semibold text-slate-600 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300") +
        '">' +
        (item.isTopPick
          ? renderIconSvg(
              "afr-ic-flame",
              "h-3 w-3 shrink-0 text-orange-500 dark:text-orange-400"
            )
          : "") +
        "<span>" +
        scoreText +
        '</span></a></div></div><div class="mb-3.5"><h3 class="text-[16.5px] font-semibold leading-snug text-slate-900 dark:text-slate-50"><a href="' +
        escapeHtml(detailHref) +
        '" data-afr-f="title" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">' +
        escapeHtml(item.title) +
        '</a></h3></div><div class="mb-3.5 space-y-2 rounded-lg border border-slate-200/70 border-l-[3px] bg-slate-50/85 p-3.5 text-[13.5px] leading-relaxed dark:border-slate-800/90 dark:bg-slate-900/60 ' +
        borderCls +
        '"><div class="' +
        lensCols +
        '"><span data-afr-f="lens-what" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">' +
        escapeHtml(lens.whatItIs) +
        '</span><span data-afr-f="what" class="text-slate-600 dark:text-slate-300">' +
        escapeHtml(item.whatItIs) +
        '</span></div><div class="' +
        lensCols +
        '"><span data-afr-f="lens-biz" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">' +
        escapeHtml(lens.monetization) +
        '</span><span data-afr-f="biz" class="text-slate-600 tabular-nums dark:text-slate-300">' +
        escapeHtml(item.businessSignal) +
        '</span></div><div class="border-t border-slate-200/60 pt-2 dark:border-slate-800/80 ' +
        lensCols +
        '"><span data-afr-f="lens-playbook" class="mr-1.5 font-semibold text-slate-900 sm:mr-0 dark:text-slate-100">' +
        escapeHtml(lens.playbook) +
        '</span><span data-afr-f="playbook" class="font-medium text-slate-800 dark:text-slate-100">' +
        escapeHtml(item.indieTakeaway) +
        '</span></div></div><div class="flex flex-wrap items-center justify-between gap-2 pt-0.5"><div class="flex flex-wrap items-center gap-1.5">' +
        visibleTagsHtml +
        (visibleTagsHtml && topicPillsHtml
          ? '<span aria-hidden="true" class="mx-0.5 h-3 w-px bg-slate-200 dark:bg-slate-700/80"></span>'
          : "") +
        topicPillsHtml +
        '</div><div class="ml-auto flex items-center gap-1"><button type="button" data-afr-share-x aria-label="' +
        escapeHtml(labels.shareXTooltip || "Share") +
        '" title="' +
        escapeHtml(labels.shareXTooltip || "Share") +
        '" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-white">' +
        renderIconSvg("afr-ic-x-brand", "h-3.5 w-3.5", { solid: true }) +
        '</button><button type="button" data-afr-copy-brief data-copy-label="' +
        escapeHtml(labels.copyBrief || "Copy") +
        '" data-copied-label="' +
        escapeHtml(labels.copiedBrief || "Copied") +
        '" aria-label="' +
        escapeHtml(labels.copyBriefTooltip || "Copy") +
        '" title="' +
        escapeHtml(labels.copyBriefTooltip || "Copy") +
        '" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-xs font-medium text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200">' +
        renderIconSvg("afr-ic-copy", "h-3.5 w-3.5", {
          extra: 'data-afr-copy-icon="copy"',
        }) +
        renderIconSvg("afr-ic-check", "hidden h-3.5 w-3.5 shrink-0", {
          extra: 'data-afr-copy-icon="check"',
        }) +
        '<span data-afr-copy-label class="hidden"></span></button><button type="button" data-afr-bookmark data-compact-bookmark="1" data-signal-id="' +
        escapeHtml(item.id) +
        '" data-save-label="' +
        escapeHtml(labels.save || "Save") +
        '" data-saved-label="' +
        escapeHtml(labels.saved || "Saved") +
        '" data-active-class="bg-amber-50 text-amber-600 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-400 dark:hover:bg-amber-500/25" data-idle-class="text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200" aria-pressed="false" aria-label="' +
        escapeHtml(labels.save || "Save") +
        '" title="' +
        escapeHtml(labels.save || "Save") +
        '" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200">' +
        renderIconSvg("afr-ic-bookmark", "h-3.5 w-3.5", {
          extra: "data-afr-bookmark-icon",
        }) +
        "</button>" +
        outboundHtml +
        "</div></div></article>"
      );
    }

    function syncUrl() {
      try {
        var url = new URL(window.location.href);
        if (state.activeTab !== defaultTab) {
          url.searchParams.set("tab", state.activeTab);
        } else {
          url.searchParams.delete("tab");
        }
        if (state.activePlatform) {
          url.searchParams.set("source", state.activePlatform);
        } else {
          url.searchParams.delete("source");
        }
        if (state.activeTag) {
          url.searchParams.set("tag", state.activeTag);
        } else {
          url.searchParams.delete("tag");
        }
        if (state.searchQuery.trim()) {
          url.searchParams.set("q", state.searchQuery.trim());
        } else {
          url.searchParams.delete("q");
        }
        var nextHref = url.pathname + url.search + url.hash;
        var curHref =
          window.location.pathname +
          window.location.search +
          window.location.hash;
        if (nextHref !== curHref) {
          window.history.replaceState(window.history.state, "", nextHref);
        }
      } catch (_) {}
    }

    function syncSearchInputs() {
      var inputs = document.querySelectorAll("[data-afr-search]");
      for (var i = 0; i < inputs.length; i++) {
        if (inputs[i].value !== state.searchQuery) {
          inputs[i].value = state.searchQuery;
        }
      }
      var clears = document.querySelectorAll("[data-afr-search-clear]");
      for (var j = 0; j < clears.length; j++) {
        clears[j].classList.toggle("hidden", !state.searchQuery);
      }
    }

    function renderTagsRow(platformScopedItems) {
      if (!tagsRowEl || !tagsContainerEl) return;
      var counts = Object.create(null);
      for (var i = 0; i < platformScopedItems.length; i++) {
        var tList = platformScopedItems[i].tags || [];
        for (var j = 0; j < tList.length; j++) {
          var t = tList[j];
          counts[t] = (counts[t] || 0) + 1;
        }
      }
      var entries = Object.keys(counts)
        .map(function (t) {
          return [t, counts[t]];
        })
        .sort(function (a, b) {
          return b[1] - a[1];
        });

      if (entries.length === 0) {
        tagsRowEl.classList.add("hidden");
        return;
      }
      tagsRowEl.classList.remove("hidden");

      var displayed = entries;
      if (!state.tagsExpanded && entries.length > COLLAPSED_TAG_LIMIT) {
        displayed = entries.slice(0, COLLAPSED_TAG_LIMIT);
        if (
          state.activeTag &&
          !displayed.some(function (e) {
            return e[0] === state.activeTag;
          })
        ) {
          for (var k = 0; k < entries.length; k++) {
            if (entries[k][0] === state.activeTag) {
              displayed = displayed
                .slice(0, COLLAPSED_TAG_LIMIT - 1)
                .concat([entries[k]]);
              break;
            }
          }
        }
      }

      tagsContainerEl.className = state.tagsExpanded
        ? "flex flex-wrap items-center gap-1.5 thin-scrollbar max-h-44 overflow-y-auto pr-1"
        : "flex flex-wrap items-center gap-1.5";

      var html =
        '<span class="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">' +
        escapeHtml(i18n.anglesLabel || "Angles") +
        "</span>";
      for (var m = 0; m < displayed.length; m++) {
        var tag = displayed[m][0];
        var cnt = displayed[m][1];
        var sel = state.activeTag === tag;
        html +=
          '<button type="button" data-afr-filter-tag="' +
          escapeHtml(tag) +
          '" aria-pressed="' +
          (sel ? "true" : "false") +
          '" class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer tabular-nums ' +
          (sel
            ? "bg-blue-600 text-white"
            : "bg-slate-100/90 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/90 dark:text-slate-300 dark:hover:bg-slate-700") +
          '"><span>' +
          escapeHtml(tag) +
          '</span><span class="font-mono text-[10px] opacity-70">' +
          cnt +
          "</span>" +
          (sel ? renderIconSvg("afr-ic-x", "h-3 w-3 opacity-85") : "") +
          "</button>";
      }

      if (entries.length > COLLAPSED_TAG_LIMIT) {
        var toggleText = state.tagsExpanded
          ? i18n.collapseAngles || "Show less"
          : (i18n.expandAnglesTpl || "+{n} more").replace(
              "{n}",
              String(entries.length - COLLAPSED_TAG_LIMIT)
            );
        html +=
          '<button type="button" data-afr-tags-toggle class="inline-flex items-center gap-0.5 rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200 cursor-pointer tabular-nums"><span>' +
          escapeHtml(toggleText) +
          "</span>" +
          renderIconSvg(
            state.tagsExpanded ? "afr-ic-chevron-up" : "afr-ic-chevron-down",
            "h-3 w-3"
          ) +
          "</button>";
      }

      tagsContainerEl.innerHTML = html;
    }

    function updateSecondaryPlatforms(tabScopedItems, allSourceItems) {
      if (!secondaryFiltersEl) return;
      var totalByPlat = Object.create(null);
      var tabByPlat = Object.create(null);
      for (var i = 0; i < allSourceItems.length; i++) {
        var p1 = allSourceItems[i].sourcePlatform;
        totalByPlat[p1] = (totalByPlat[p1] || 0) + 1;
      }
      for (var j = 0; j < tabScopedItems.length; j++) {
        var p2 = tabScopedItems[j].sourcePlatform;
        tabByPlat[p2] = (tabByPlat[p2] || 0) + 1;
      }

      var allBtn = secondaryFiltersEl.querySelector(
        '[data-afr-filter-platform=""]'
      );
      if (allBtn) {
        var allCountEl = allBtn.querySelector("[data-afr-all-sources-count]");
        if (allCountEl) allCountEl.textContent = String(tabScopedItems.length);
        var isAllSelected = state.activePlatform === null;
        allBtn.setAttribute("aria-pressed", isAllSelected ? "true" : "false");
        allBtn.className =
          "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer tabular-nums " +
          (isAllSelected
            ? "bg-slate-900 text-white dark:bg-blue-600 dark:text-white"
            : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700");
      }

      var platBtns = secondaryFiltersEl.querySelectorAll(
        "[data-afr-filter-platform]"
      );
      var isUnscoped =
        state.activeTab === "top" || state.activeTab === "all";
      for (var k = 0; k < platBtns.length; k++) {
        var btn = platBtns[k];
        var plat = btn.getAttribute("data-afr-filter-platform");
        if (!plat) continue;
        var selected = state.activePlatform === plat;
        var totalCount = totalByPlat[plat] || 0;
        var tabCount = tabByPlat[plat] || 0;
        var displayCount = isUnscoped
          ? totalCount
          : tabCount > 0
            ? tabCount
            : totalCount;
        var dimmed = !isUnscoped && tabCount === 0 && !selected;

        btn.setAttribute("aria-pressed", selected ? "true" : "false");
        btn.setAttribute("data-tab-count", String(tabCount));
        btn.setAttribute("data-total-count", String(totalCount));
        var pLabel =
          (i18n.platformMeta &&
            i18n.platformMeta[plat] &&
            i18n.platformMeta[plat].label) ||
          plat;
        var titleStr =
          !isUnscoped && tabCount === 0
            ? (
                i18n.crossTabHintTpl ||
                "0 in current tab — click to switch to All Signals ({n})"
              ).replace("{n}", String(totalCount))
            : (i18n.filterPlatformTpl || "Filter by {name}").replace(
                "{name}",
                pLabel
              );
        btn.setAttribute("title", titleStr);
        btn.className =
          "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer tabular-nums " +
          (selected
            ? "bg-slate-900 text-white dark:bg-blue-600 dark:text-white"
            : dimmed
              ? "bg-slate-50 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:bg-slate-800/40 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700");

        var dotEl = btn.querySelector("[data-afr-platform-dot]");
        if (dotEl) {
          var origDot = btn.getAttribute("data-dot-class") || "bg-slate-400";
          dotEl.className =
            "h-1.5 w-1.5 rounded-full " + (selected ? "bg-white" : origDot);
        }
        var cntEl = btn.querySelector("[data-afr-platform-count]");
        if (cntEl) cntEl.textContent = String(displayCount);
      }
    }

    function updateSavedToolbarUi(savedCount) {
      if (!savedToolbarEl) return;
      savedToolbarEl.classList.toggle("hidden", state.activeTab !== "saved");
      if (savedTitleEl) {
        savedTitleEl.textContent =
          savedCount === 1
            ? i18n.savedTitleSingle || "1 Saved Signal · Local Vault"
            : (i18n.savedTitlePluralTpl || "{n} Saved Signals · Local Vault").replace(
                "{n}",
                String(savedCount)
              );
      }
      if (exportMdBtn) exportMdBtn.disabled = savedCount === 0;
      if (exportJsonBtn) exportJsonBtn.disabled = savedCount === 0;
    }

    function renderCrossArchiveSection(visibleIdSet) {
      if (!archiveSectionEl || !archiveListEl || !archiveLoadingEl) {
        return { pending: false, count: 0 };
      }
      var trimmed = state.searchQuery.trim().slice(0, 64);
      var cat = VALID_CATEGORIES[state.activeTab] ? state.activeTab : "";
      var plat =
        state.activePlatform || (hubKind === "source" ? hubSlug : "");
      var reqKey =
        trimmed.length >= 2
          ? meta.locale + "|" + cat + "|" + plat + "|" + trimmed.toLowerCase()
          : "";

      var pending = Boolean(reqKey) && completedArchiveKey !== reqKey;
      archiveLoadingEl.classList.toggle("hidden", !pending);

      if (!reqKey || completedArchiveKey !== reqKey) {
        archiveSectionEl.classList.add("hidden");
        archiveListEl.innerHTML = "";
        return { pending: pending, count: 0 };
      }

      var matches = [];
      for (var i = 0; i < archiveResults.length; i++) {
        var it = archiveResults[i];
        if (visibleIdSet[it.id]) continue;
        if (
          state.activeTag &&
          (!Array.isArray(it.tags) || it.tags.indexOf(state.activeTag) === -1)
        ) {
          continue;
        }
        matches.push(it);
      }

      if (matches.length === 0) {
        archiveSectionEl.classList.add("hidden");
        archiveListEl.innerHTML = "";
        return { pending: false, count: 0 };
      }

      if (archiveHeadingEl) {
        archiveHeadingEl.textContent = (
          i18n.archiveMatchesTpl || "Historical Archive Matches ({n})"
        ).replace("{n}", String(matches.length));
      }
      var html = "";
      for (var j = 0; j < matches.length; j++) {
        var m = matches[j];
        html += buildDynamicCardHtml(m, {
          domIdPrefix: "archive-",
          hubDateHref:
            buildLocalePath(m.dateKey) + "#" + encodeURIComponent(m.id),
        });
      }
      archiveListEl.innerHTML = html;
      archiveSectionEl.classList.remove("hidden");
      syncBookmarkButtons();
      return { pending: false, count: matches.length };
    }

    function scheduleCrossArchiveSearch() {
      var trimmed = state.searchQuery.trim().slice(0, 64);
      var cat = VALID_CATEGORIES[state.activeTab] ? state.activeTab : "";
      var plat =
        state.activePlatform || (hubKind === "source" ? hubSlug : "");
      var reqKey =
        trimmed.length >= 2
          ? meta.locale + "|" + cat + "|" + plat + "|" + trimmed.toLowerCase()
          : "";

      if (reqKey === lastArchiveKey) return;
      lastArchiveKey = reqKey;

      if (archiveTimer) {
        clearTimeout(archiveTimer);
        archiveTimer = null;
      }
      if (archiveController) {
        archiveController.abort();
        archiveController = null;
      }

      if (!reqKey) {
        archiveResults = [];
        completedArchiveKey = "";
        return;
      }

      var ctrl = typeof AbortController === "function" ? new AbortController() : null;
      archiveController = ctrl;
      archiveTimer = setTimeout(function () {
        var qs = new URLSearchParams({
          q: trimmed,
          locale: meta.locale,
          limit: "24",
        });
        if (cat) qs.set("category", cat);
        if (plat) qs.set("platform", plat);

        fetch("/api/signals/search?" + qs.toString(), {
          method: "GET",
          signal: ctrl ? ctrl.signal : undefined,
        })
          .then(function (res) {
            return res.json().catch(function () {
              return null;
            });
          })
          .then(function (data) {
            if (ctrl && ctrl.signal.aborted) return;
            archiveResults =
              data && Array.isArray(data.items) ? data.items : [];
            completedArchiveKey = reqKey;
            trackEvent("search_query", {
              query_length: trimmed.length,
              archive_hits: archiveResults.length,
              category: cat || "all",
              platform: plat || "all",
              locale: meta.locale,
            });
            applyFilters({ skipSearchFetch: true });
          })
          .catch(function () {
            if (ctrl && ctrl.signal.aborted) return;
            archiveResults = [];
            completedArchiveKey = reqKey;
            applyFilters({ skipSearchFetch: true });
          });
      }, 260);
    }

    function applyFilters(opts) {
      if (!opts || !opts.skipSearchFetch) {
        scheduleCrossArchiveSearch();
      }
      syncSearchInputs();
      syncUrl();

      // 1. Update primary tab bar & header Saved toggle
      var pills = boardEl.querySelectorAll("[data-afr-filter-cat]");
      for (var i = 0; i < pills.length; i++) {
        var pill = pills[i];
        var isSel =
          pill.getAttribute("data-afr-filter-cat") === state.activeTab;
        pill.setAttribute("aria-pressed", isSel ? "true" : "false");
        var onCls = (pill.getAttribute("data-active-class") || "").split(/\s+/);
        var offCls = (pill.getAttribute("data-idle-class") || "").split(/\s+/);
        for (var a = 0; a < onCls.length; a++) {
          if (onCls[a]) pill.classList.toggle(onCls[a], isSel);
        }
        for (var b = 0; b < offCls.length; b++) {
          if (offCls[b]) pill.classList.toggle(offCls[b], !isSel);
        }
        var cntBadge = pill.querySelector("[data-afr-tab-count]");
        if (cntBadge) {
          cntBadge.className =
            "rounded px-1.5 py-0.2 font-mono text-[11px] " +
            (isSel
              ? "bg-white/20 text-white"
              : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400");
        }
      }

      var savedToggleBtns = document.querySelectorAll("[data-afr-saved-toggle]");
      for (var st = 0; st < savedToggleBtns.length; st++) {
        var stBtn = savedToggleBtns[st];
        var isSavedActive = state.activeTab === "saved";
        stBtn.setAttribute("aria-pressed", isSavedActive ? "true" : "false");
        var sOn = (stBtn.getAttribute("data-active-class") || "").split(/\s+/);
        var sOff = (stBtn.getAttribute("data-idle-class") || "").split(/\s+/);
        for (var x1 = 0; x1 < sOn.length; x1++) {
          if (sOn[x1]) stBtn.classList.toggle(sOn[x1], isSavedActive);
        }
        for (var x2 = 0; x2 < sOff.length; x2++) {
          if (sOff[x2]) stBtn.classList.toggle(sOff[x2], !isSavedActive);
        }
      }

      var qLower = state.searchQuery.trim().toLowerCase();
      var savedAll = state.activeTab === "saved" ? getSavedItemsSorted() : [];
      var allPageData = pageCards.map(function (r) {
        return r.data;
      });
      updateSavedToolbarUi(savedAll.length);

      // 2. Scope by activeTab
      var tabScopedItems = [];
      if (state.activeTab === "saved") {
        tabScopedItems = savedAll;
      } else {
        for (var p = 0; p < pageCards.length; p++) {
          var cd = pageCards[p].data;
          var matchTab =
            state.activeTab === "all" ||
            (state.activeTab === "top"
              ? cd.isTopPick
              : cd.category === state.activeTab);
          if (matchTab) tabScopedItems.push(cd);
        }
      }

      updateSecondaryPlatforms(
        tabScopedItems,
        state.activeTab === "saved" ? savedAll : allPageData
      );

      // 3. Scope by activePlatform
      var platformScopedItems = state.activePlatform
        ? tabScopedItems.filter(function (it) {
            return it.sourcePlatform === state.activePlatform;
          })
        : tabScopedItems;

      renderTagsRow(platformScopedItems);

      var visibleCount = 0;
      var visibleIdSet = Object.create(null);

      if (state.activeTab === "saved") {
        if (primaryListEl) primaryListEl.classList.add("hidden");
        if (moreSectionEl) moreSectionEl.classList.add("hidden");
        if (savedListEl) {
          var filteredSaved = platformScopedItems.filter(function (it) {
            if (
              state.activeTag &&
              (!it.tags || it.tags.indexOf(state.activeTag) === -1)
            ) {
              return false;
            }
            return itemMatchesSearch(it, qLower);
          });
          var savedHtml = "";
          for (var si = 0; si < filteredSaved.length; si++) {
            var sItem = filteredSaved[si];
            visibleIdSet[sItem.id] = true;
            savedHtml += buildDynamicCardHtml(sItem, {
              archivedDateHref:
                sItem.dateKey !== activeDate
                  ? buildLocalePath(sItem.dateKey)
                  : undefined,
            });
          }
          savedListEl.innerHTML = savedHtml;
          savedListEl.classList.toggle("hidden", filteredSaved.length === 0);
          visibleCount = filteredSaved.length;
          syncBookmarkButtons();
        }
      } else {
        if (savedListEl) {
          savedListEl.classList.add("hidden");
          savedListEl.innerHTML = "";
        }
        if (primaryListEl) primaryListEl.classList.remove("hidden");

        var isDefaultHomeTop =
          !isHubPage &&
          !isArchiveRoute &&
          state.activeTab === "top" &&
          !state.activePlatform &&
          !state.activeTag &&
          !qLower;

        var primaryVisible = 0;
        var moreVisible = 0;
        for (var ci = 0; ci < pageCards.length; ci++) {
          var rec = pageCards[ci];
          var d = rec.data;
          var tabMatch =
            state.activeTab === "all" ||
            (state.activeTab === "top"
              ? d.isTopPick
              : d.category === state.activeTab);
          var platMatch =
            !state.activePlatform || d.sourcePlatform === state.activePlatform;
          var tagMatch =
            !state.activeTag || d.tags.indexOf(state.activeTag) !== -1;
          var queryMatch =
            !qLower || rec.searchText.indexOf(qLower) !== -1;

          var showInFiltered = tabMatch && platMatch && tagMatch && queryMatch;
          var show = isDefaultHomeTop ? true : showInFiltered;
          rec.el.classList.toggle("hidden", !show);
          if (show) {
            visibleIdSet[d.id] = true;
            if (rec.isMore) moreVisible += 1;
            else if (showInFiltered) primaryVisible += 1;
            if (showInFiltered) visibleCount += 1;
          }
        }

        if (inlineNewsletterEl) {
          inlineNewsletterEl.classList.toggle("hidden", primaryVisible === 0);
        }

        if (moreSectionEl) {
          if (isDefaultHomeTop) {
            moreSectionEl.classList.remove("hidden");
            moreSectionEl.className =
              "mt-6 space-y-3.5 border-t border-slate-200/90 pt-5 dark:border-slate-800/90";
            if (moreHeaderEl) moreHeaderEl.classList.remove("hidden");
          } else if (moreVisible > 0) {
            moreSectionEl.classList.remove("hidden");
            moreSectionEl.className =
              (primaryVisible > 0 ? "mt-3.5 " : "") + "space-y-3.5";
            if (moreHeaderEl) moreHeaderEl.classList.add("hidden");
          } else {
            moreSectionEl.classList.add("hidden");
          }
        }
      }

      var archState = renderCrossArchiveSection(visibleIdSet);
      var showEmpty =
        visibleCount === 0 && !archState.pending && archState.count === 0;
      if (emptyEl) {
        emptyEl.classList.toggle("hidden", !showEmpty);
      }
      if (emptyMsgEl && showEmpty) {
        emptyMsgEl.textContent =
          state.activeTab === "saved"
            ? i18n.emptySaved || "No saved signals yet."
            : i18n.emptyFiltered ||
              "No signal cards match your active filter combination.";
      }
    }

    function handleSelectPlatform(plat) {
      if (!plat) {
        state.activePlatform = null;
        applyFilters();
        return;
      }
      if (state.activePlatform === plat) {
        state.activePlatform = null;
        applyFilters();
        return;
      }
      var pool =
        state.activeTab === "saved"
          ? getSavedItemsSorted()
          : pageCards.map(function (r) {
              return r.data;
            });
      var totalCount = 0;
      var tabCount = 0;
      for (var i = 0; i < pool.length; i++) {
        var it = pool[i];
        if (it.sourcePlatform !== plat) continue;
        totalCount += 1;
        var inTab =
          state.activeTab === "all" ||
          state.activeTab === "saved" ||
          (state.activeTab === "top"
            ? it.isTopPick
            : it.category === state.activeTab);
        if (inTab) tabCount += 1;
      }
      var shouldSwitchToAll =
        state.activeTab !== "saved" &&
        ((state.activeTab === "top" && totalCount > tabCount) ||
          tabCount === 0);
      if (shouldSwitchToAll) {
        state.activeTab = "all";
      }
      state.activePlatform = plat;
      if (state.activeTag) {
        var hasCombo = pool.some(function (it) {
          var inTargetTab =
            shouldSwitchToAll ||
            state.activeTab === "all" ||
            state.activeTab === "saved" ||
            (state.activeTab === "top"
              ? it.isTopPick
              : it.category === state.activeTab);
          return (
            inTargetTab &&
            it.sourcePlatform === plat &&
            it.tags &&
            it.tags.indexOf(state.activeTag) !== -1
          );
        });
        if (!hasCombo) state.activeTag = null;
      }
      applyFilters();
    }

    function handleSelectTag(tag) {
      if (state.activeTag === tag) {
        state.activeTag = null;
        applyFilters();
        return;
      }
      state.activeTag = tag;
      var pool =
        state.activeTab === "saved"
          ? getSavedItemsSorted()
          : pageCards.map(function (r) {
              return r.data;
            });
      var hasInScoped = pool.some(function (it) {
        var inTab =
          state.activeTab === "all" ||
          state.activeTab === "saved" ||
          (state.activeTab === "top"
            ? it.isTopPick
            : it.category === state.activeTab);
        var inPlat =
          !state.activePlatform || it.sourcePlatform === state.activePlatform;
        return inTab && inPlat && it.tags && it.tags.indexOf(tag) !== -1;
      });
      if (!hasInScoped) {
        if (state.activeTab !== "saved") state.activeTab = "all";
        state.activePlatform = null;
      }
      applyFilters();
    }

    function highlightElement(el) {
      if (!el) return;
      var cards = document.querySelectorAll("[data-afr-card]");
      for (var i = 0; i < cards.length; i++) {
        for (var j = 0; j < HIGHLIGHT_CLASSES.length; j++) {
          cards[i].classList.remove(HIGHLIGHT_CLASSES[j]);
        }
        for (var k = 0; k < BASE_BORDER_CLASSES.length; k++) {
          cards[i].classList.add(BASE_BORDER_CLASSES[k]);
        }
      }
      for (var b = 0; b < BASE_BORDER_CLASSES.length; b++) {
        el.classList.remove(BASE_BORDER_CLASSES[b]);
      }
      for (var h = 0; h < HIGHLIGHT_CLASSES.length; h++) {
        el.classList.add(HIGHLIGHT_CLASSES[h]);
      }
      if (highlightTimer) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(function () {
        for (var r = 0; r < HIGHLIGHT_CLASSES.length; r++) {
          el.classList.remove(HIGHLIGHT_CLASSES[r]);
        }
        for (var a = 0; a < BASE_BORDER_CLASSES.length; a++) {
          el.classList.add(BASE_BORDER_CLASSES[a]);
        }
      }, 2400);
    }

    function focusSignalById(signalId) {
      var rec = pageCardById[signalId];
      if (!rec) return;
      var needsReset =
        rec.el.classList.contains("hidden") ||
        (rec.isMore &&
          state.activeTab === "top" &&
          (state.activePlatform || state.activeTag || state.searchQuery));
      if (needsReset || state.activeTab === "saved") {
        state.activeTab =
          isHubPage || isArchiveRoute
            ? "all"
            : rec.data.isTopPick
              ? "top"
              : "all";
        state.activePlatform = null;
        state.activeTag = null;
        state.searchQuery = "";
        applyFilters();
      }
      highlightElement(rec.el);
      setTimeout(function () {
        if (typeof rec.el.scrollIntoView === "function") {
          rec.el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 60);
    }

    function showSavedNotice(tone, message) {
      if (!savedNoticeEl) return;
      savedNoticeEl.textContent = message;
      savedNoticeEl.className =
        "mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium " +
        (tone === "success"
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300");
      if (savedNoticeTimer) clearTimeout(savedNoticeTimer);
      savedNoticeTimer = setTimeout(function () {
        savedNoticeEl.classList.add("hidden");
      }, 5000);
    }

    function triggerDownload(filename, content, mime) {
      var blob = new Blob([content], { type: mime });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
    }

    function exportSavedMarkdown() {
      var sorted = getSavedItemsSorted();
      if (sorted.length === 0) return;
      var copy = i18n.markdownExportCopy || {
        docTitle: "AI Founder Radar — Saved Commercial Signals",
        subtitleTpl: "Curated {n} bookmarked signals",
        scoreLabel: "Score",
        dateLabel: "Issue Date",
        sourceLabel: "Source",
        categoryLabel: "Category",
        originalTitleLabel: "Original Title",
        tagsLabel: "Tags",
        sourcePostLinkLabel: "Original Post",
        permalinkLabel: "Radar Permalink",
        emptyNote: "No saved signals.",
      };
      var cleanSiteUrl = meta.siteUrl.replace(/\/$/, "");
      var lines = [
        "# " + copy.docTitle,
        "",
        "> " +
          (copy.subtitleTpl || "{n}").replace("{n}", String(sorted.length)) +
          " · [" +
          cleanSiteUrl +
          "](" +
          cleanSiteUrl +
          "/" +
          meta.locale +
          ")",
        "",
      ];
      for (var i = 0; i < sorted.length; i++) {
        var it = sorted[i];
        var badge = it.metricsBadge ? "[" + it.metricsBadge.trim() + "] " : "";
        var catText =
          (i18n.categories && i18n.categories[it.category]) || it.category;
        var srcName =
          (i18n.platformMeta &&
            i18n.platformMeta[it.sourcePlatform] &&
            i18n.platformMeta[it.sourcePlatform].label) ||
          it.sourcePlatform;
        var lens = (i18n.lensByCategory && i18n.lensByCategory[it.category]) || {
          whatItIs: "What it is:",
          monetization: "Monetization:",
          playbook: "Playbook:",
        };
        var permalink =
          cleanSiteUrl +
          "/" +
          meta.locale +
          "/daily/" +
          encodeURIComponent(it.dateKey) +
          "?utm_source=saved_md#" +
          encodeURIComponent(it.id);
        lines.push("## " + (i + 1) + ". " + badge + it.title);
        lines.push("");
        lines.push(
          "- **" +
            copy.dateLabel +
            "**: `" +
            it.dateKey +
            "` | **" +
            copy.scoreLabel +
            "**: `" +
            (Number(it.score) || 0).toFixed(1) +
            "/10` | **" +
            copy.categoryLabel +
            "**: " +
            catText +
            " | **" +
            copy.sourceLabel +
            "**: " +
            srcName
        );
        if (
          it.titleOrig &&
          it.titleOrig.toLowerCase() !== it.title.toLowerCase()
        ) {
          lines.push("- **" + copy.originalTitleLabel + "**: " + it.titleOrig);
        }
        lines.push("- **" + lens.whatItIs + "** " + it.whatItIs);
        lines.push("- **" + lens.monetization + "** " + it.businessSignal);
        lines.push("- **" + lens.playbook + "** " + it.indieTakeaway);
        if (it.tags && it.tags.length > 0) {
          lines.push(
            "- **" + copy.tagsLabel + "**: " + it.tags.join(" · ")
          );
        }
        lines.push(
          "- [" +
            copy.sourcePostLinkLabel +
            "](" +
            safeHttpUrl(it.sourceUrl) +
            ") · [" +
            copy.permalinkLabel +
            "](" +
            permalink +
            ")"
        );
        lines.push("");
      }
      triggerDownload(
        "ai-founder-radar-saved-" + (activeDate || "vault") + ".md",
        lines.join("\n"),
        "text/markdown;charset=utf-8"
      );
      trackEvent("saved_export", {
        format: "markdown",
        count: sorted.length,
        locale: meta.locale,
      });
    }

    function exportSavedJson() {
      var sorted = getSavedItemsSorted();
      if (sorted.length === 0) return;
      var payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        count: sorted.length,
        items: sorted,
      };
      triggerDownload(
        "ai-founder-radar-backup-" + (activeDate || "vault") + ".json",
        JSON.stringify(payload, null, 2),
        "application/json;charset=utf-8"
      );
      trackEvent("saved_export", {
        format: "json",
        count: sorted.length,
        locale: meta.locale,
      });
    }

    if (importFileInput) {
      importFileInput.addEventListener("change", function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        if (file.size > MAX_BACKUP_BYTES) {
          showSavedNotice("error", i18n.importError || "Import failed.");
          e.target.value = "";
          return;
        }
        file
          .text()
          .then(function (rawText) {
            var parsed = JSON.parse(rawText);
            var candidates = Array.isArray(parsed)
              ? parsed
              : parsed && typeof parsed === "object" && Array.isArray(parsed.items)
                ? parsed.items
                : null;
            if (!candidates) throw new Error("INVALID_BACKUP");
            var existing = readSavedMap();
            var validCount = 0;
            var addedCount = 0;
            for (
              var i = 0;
              i < candidates.length && validCount < MAX_BACKUP_ITEMS;
              i++
            ) {
              var clean = sanitizeSavedRecord(candidates[i]);
              if (!clean) continue;
              validCount += 1;
              if (!existing[clean.id]) addedCount += 1;
              existing[clean.id] = clean;
            }
            if (validCount === 0 && candidates.length > 0) {
              throw new Error("NO_VALID_ITEMS");
            }
            writeSavedMap(existing);
            syncBookmarkButtons();
            applyFilters({ skipSearchFetch: true });
            var msg =
              addedCount === 0
                ? (i18n.importSuccessZeroTpl || "Backup verified ({total}).").replace(
                    "{total}",
                    String(validCount)
                  )
                : addedCount === 1
                  ? (
                      i18n.importSuccessAddedSingleTpl ||
                      "Restored 1 new signal ({total} valid)."
                    ).replace("{total}", String(validCount))
                  : (
                      i18n.importSuccessAddedPluralTpl ||
                      "Restored {added} new signals ({total} valid)."
                    )
                      .replace("{added}", String(addedCount))
                      .replace("{total}", String(validCount));
            showSavedNotice("success", msg);
            trackEvent("saved_import", {
              result: "success",
              added_count: addedCount,
              valid_count: validCount,
              locale: meta.locale,
            });
          })
          .catch(function () {
            showSavedNotice("error", i18n.importError || "Import failed.");
            trackEvent("saved_import", {
              result: "error",
              locale: meta.locale,
            });
          })
          .finally(function () {
            e.target.value = "";
          });
      });
    }

    function locateFromHash() {
      if (!window.location.hash) return;
      var targetId = "";
      try {
        targetId = decodeURIComponent(window.location.hash.slice(1)).trim();
      } catch (_) {
        targetId = window.location.hash.slice(1).trim();
      }
      if (targetId && pageCardById[targetId]) {
        focusSignalById(targetId);
      }
    }

    window.addEventListener("hashchange", locateFromHash);

    return {
      setTab: function (tab) {
        if (!VALID_TABS[tab]) return;
        state.activeTab = tab;
        if (state.activePlatform && tab !== "all" && tab !== "saved") {
          var hasCombo = pageCards.some(function (r) {
            var d = r.data;
            var matchT = tab === "top" ? d.isTopPick : d.category === tab;
            return matchT && d.sourcePlatform === state.activePlatform;
          });
          if (!hasCombo) state.activePlatform = null;
        }
        applyFilters();
      },
      toggleSavedTab: function () {
        state.activeTab = state.activeTab === "saved" ? defaultTab : "saved";
        applyFilters();
      },
      selectPlatform: handleSelectPlatform,
      selectTag: handleSelectTag,
      toggleTagsExpanded: function () {
        state.tagsExpanded = !state.tagsExpanded;
        applyFilters({ skipSearchFetch: true });
      },
      setSearchQuery: function (q) {
        state.searchQuery = (q || "").slice(0, 64);
        applyFilters();
      },
      resetAll: function () {
        state.activeTab = "all";
        state.activePlatform = null;
        state.activeTag = null;
        state.searchQuery = "";
        applyFilters();
      },
      focusSignal: focusSignalById,
      exportSavedMarkdown: exportSavedMarkdown,
      exportSavedJson: exportSavedJson,
      openImportDialog: function () {
        if (importFileInput) importFileInput.click();
      },
      refreshSavedIfActive: function () {
        if (state.activeTab === "saved") {
          applyFilters({ skipSearchFetch: true });
        }
      },
      init: function () {
        applyFilters();
        locateFromHash();
      },
    };
  }

  // =========================================================================
  // Global Delegated Event Listeners
  // =========================================================================
  document.addEventListener("click", function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var themeBtn = target.closest("[data-afr-theme-toggle]");
    if (themeBtn) {
      var cur = "system";
      try {
        cur = normalizeTheme(
          localStorage.getItem(THEME_KEY) ||
            localStorage.getItem(LEGACY_THEME_KEY)
        );
      } catch (_) {}
      var next = nextThemeMode(cur);
      try {
        localStorage.setItem(THEME_KEY, next);
        localStorage.removeItem(LEGACY_THEME_KEY);
      } catch (_) {}
      applyTheme(next);
      return;
    }

    var dateToggle = target.closest("[data-afr-date-toggle]");
    if (dateToggle) {
      var dWrap = dateToggle.parentElement;
      var dMenu = dWrap ? dWrap.querySelector("[data-afr-date-menu]") : null;
      if (dMenu) {
        var openDate = dMenu.classList.contains("hidden");
        closeLangMenus();
        closeDateMenus();
        if (openDate) {
          dMenu.classList.remove("hidden");
          dateToggle.setAttribute("aria-expanded", "true");
          var chev = dateToggle.querySelector("[data-afr-date-chevron]");
          if (chev) chev.classList.add("rotate-180");
        }
      }
      return;
    }

    if (!target.closest("[data-afr-date-menu]")) {
      closeDateMenus();
    }

    var langToggle = target.closest("[data-afr-lang-toggle]");
    if (langToggle) {
      var wrap = langToggle.parentElement;
      var menu = wrap ? wrap.querySelector("[data-afr-lang-menu]") : null;
      if (menu) {
        var willOpen = menu.classList.contains("hidden");
        closeLangMenus();
        closeDateMenus();
        if (willOpen) {
          menu.classList.remove("hidden");
          langToggle.setAttribute("aria-expanded", "true");
        }
      }
      return;
    }

    var localeLink = target.closest("[data-afr-locale-link]");
    if (localeLink) {
      persistLocale(localeLink.getAttribute("data-afr-locale-link"));
      closeLangMenus();
      return;
    }

    if (!target.closest("[data-afr-lang-menu]")) {
      closeLangMenus();
    }

    var savedToggle = target.closest("[data-afr-saved-toggle]");
    if (savedToggle && boardController) {
      boardController.toggleSavedTab();
      return;
    }

    var filterBtn = target.closest("[data-afr-filter-cat]");
    if (filterBtn && boardController) {
      boardController.setTab(
        filterBtn.getAttribute("data-afr-filter-cat") || "all"
      );
      return;
    }

    var platBtn = target.closest("[data-afr-filter-platform]");
    if (platBtn && boardController) {
      boardController.selectPlatform(
        platBtn.getAttribute("data-afr-filter-platform") || ""
      );
      return;
    }

    var tagBtn = target.closest("[data-afr-filter-tag]");
    if (tagBtn && boardController) {
      boardController.selectTag(
        tagBtn.getAttribute("data-afr-filter-tag") || ""
      );
      return;
    }

    var tagsToggleBtn = target.closest("[data-afr-tags-toggle]");
    if (tagsToggleBtn && boardController) {
      boardController.toggleTagsExpanded();
      return;
    }

    var resetBtn = target.closest("[data-afr-reset-filters]");
    if (resetBtn && boardController) {
      boardController.resetAll();
      return;
    }

    var clearSearchBtn = target.closest("[data-afr-search-clear]");
    if (clearSearchBtn && boardController) {
      boardController.setSearchQuery("");
      return;
    }

    var focusBtn = target.closest("[data-afr-focus-signal]");
    if (focusBtn && boardController) {
      boardController.focusSignal(
        focusBtn.getAttribute("data-afr-focus-signal") || ""
      );
      return;
    }

    var exportMd = target.closest("[data-afr-export-md]");
    if (exportMd && boardController) {
      boardController.exportSavedMarkdown();
      return;
    }

    var exportJson = target.closest("[data-afr-export-json]");
    if (exportJson && boardController) {
      boardController.exportSavedJson();
      return;
    }

    var importJson = target.closest("[data-afr-import-json]");
    if (importJson && boardController) {
      boardController.openImportDialog();
      return;
    }

    var bookmarkBtn = target.closest("[data-afr-bookmark]");
    if (bookmarkBtn) {
      var id = bookmarkBtn.getAttribute("data-signal-id");
      if (!id) return;
      var map = readSavedMap();
      var willSave = !Boolean(map[id]);
      if (!willSave) {
        delete map[id];
      } else {
        var cardData = extractCardData(bookmarkBtn.closest("[data-afr-card]"));
        if (cardData) {
          delete cardData.lensWhat;
          delete cardData.lensBiz;
          delete cardData.lensPlaybook;
          delete cardData.isDetail;
          map[id] = cardData;
        }
      }
      writeSavedMap(map);
      syncBookmarkButtons();
      if (boardController) boardController.refreshSavedIfActive();
      trackEvent("signal_bookmark", {
        signal_id: id,
        action: willSave ? "save" : "remove",
        locale: getPageMeta().locale,
      });
      return;
    }

    var copyBtn = target.closest("[data-afr-copy-brief]");
    if (copyBtn) {
      var cardForCopy = extractCardData(copyBtn.closest("[data-afr-card]"));
      if (!cardForCopy) return;
      var meta = getPageMeta();
      var shareUrl =
        meta.siteUrl +
        "/" +
        meta.locale +
        "/signal/" +
        encodeURIComponent(cardForCopy.slug) +
        "?utm_source=share_brief";
      var badgePrefix = cardForCopy.metricsBadge
        ? "[" + cardForCopy.metricsBadge + "] "
        : "";
      var brief = [
        badgePrefix + cardForCopy.title,
        cardForCopy.lensWhat + " " + cardForCopy.whatItIs,
        cardForCopy.lensBiz + " " + cardForCopy.businessSignal,
        cardForCopy.lensPlaybook + " " + cardForCopy.indieTakeaway,
        meta.shareLinkLabel + " " + shareUrl,
      ].join("\n");
      copyText(brief).then(function (ok) {
        if (!ok) return;
        trackEvent("signal_copy_brief", {
          signal_id: cardForCopy.id,
          platform: cardForCopy.sourcePlatform,
          category: cardForCopy.category,
          locale: meta.locale,
        });
        var labelEl = copyBtn.querySelector("[data-afr-copy-label]");
        var wasCompact = Boolean(
          labelEl && labelEl.classList.contains("hidden")
        );
        var origLabel = copyBtn.getAttribute("data-copy-label") || "";
        var copiedLabel = copyBtn.getAttribute("data-copied-label") || "Copied";
        if (labelEl) {
          labelEl.textContent = copiedLabel;
          labelEl.classList.remove("hidden");
        }
        var icCopy = copyBtn.querySelector('[data-afr-copy-icon="copy"]');
        var icCheck = copyBtn.querySelector('[data-afr-copy-icon="check"]');
        if (icCopy) icCopy.classList.add("hidden");
        if (icCheck) icCheck.classList.remove("hidden");
        if (wasCompact) {
          copyBtn.classList.remove(
            "w-7",
            "text-slate-400",
            "hover:bg-slate-100",
            "hover:text-slate-700",
            "dark:text-slate-500",
            "dark:hover:bg-slate-800",
            "dark:hover:text-slate-200"
          );
          copyBtn.classList.add("gap-1", "px-2");
        }
        copyBtn.classList.add(
          "bg-emerald-50",
          "text-emerald-700",
          "dark:bg-emerald-500/15",
          "dark:text-emerald-300"
        );
        setTimeout(function () {
          if (labelEl) {
            if (wasCompact) {
              labelEl.classList.add("hidden");
              labelEl.textContent = "";
            } else if (origLabel) {
              labelEl.textContent = origLabel;
            }
          }
          if (icCopy) icCopy.classList.remove("hidden");
          if (icCheck) icCheck.classList.add("hidden");
          copyBtn.classList.remove(
            "bg-emerald-50",
            "text-emerald-700",
            "dark:bg-emerald-500/15",
            "dark:text-emerald-300"
          );
          if (wasCompact) {
            copyBtn.classList.remove("gap-1", "px-2");
            copyBtn.classList.add(
              "w-7",
              "text-slate-400",
              "hover:bg-slate-100",
              "hover:text-slate-700",
              "dark:text-slate-500",
              "dark:hover:bg-slate-800",
              "dark:hover:text-slate-200"
            );
          }
        }, 1800);
      });
      return;
    }

    var shareBtn = target.closest("[data-afr-share-x]");
    if (shareBtn) {
      var cardForX = extractCardData(shareBtn.closest("[data-afr-card]"));
      if (!cardForX) return;
      var xMeta = getPageMeta();
      var campaign = cardForX.isDetail ? "detail_share" : "card_share";
      var xUrl =
        xMeta.siteUrl +
        "/" +
        xMeta.locale +
        "/signal/" +
        encodeURIComponent(cardForX.slug) +
        "?utm_source=x_share&utm_medium=social&utm_campaign=" +
        campaign;
      var xText =
        (cardForX.metricsBadge ? "[" + cardForX.metricsBadge + "] " : "") +
        cardForX.title +
        "\n\n" +
        xUrl;
      var intentUrl =
        "https://x.com/intent/post?text=" + encodeURIComponent(xText);
      trackEvent("signal_share_x", {
        signal_id: cardForX.id,
        platform: cardForX.sourcePlatform,
        category: cardForX.category,
        locale: xMeta.locale,
        action: "quick_intent",
      });
      window.open(intentUrl, "_blank", "noopener,noreferrer");
      return;
    }

    var openFeedback = target.closest("[data-afr-feedback-open]");
    if (openFeedback) {
      var dlg = document.querySelector("[data-afr-feedback-dialog]");
      if (dlg) {
        if (typeof dlg.showModal === "function") {
          dlg.showModal();
        } else {
          dlg.setAttribute("open", "open");
        }
        var tsSlot = dlg.querySelector(".afr-turnstile-slot");
        if (tsSlot) mountTurnstileSlot(tsSlot);
      }
      return;
    }

    var closeFeedback = target.closest("[data-afr-feedback-close]");
    if (closeFeedback) {
      var dlgToClose = closeFeedback.closest("dialog");
      if (dlgToClose) {
        if (typeof dlgToClose.close === "function") dlgToClose.close();
        else dlgToClose.removeAttribute("open");
      }
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeLangMenus();
      closeDateMenus();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key && e.key.toLowerCase() === "k") {
      var inputs = document.querySelectorAll("[data-afr-search]");
      for (var i = 0; i < inputs.length; i++) {
        if (inputs[i].offsetParent !== null) {
          e.preventDefault();
          inputs[i].focus();
          return;
        }
      }
    }
  });

  document.addEventListener("input", function (e) {
    var el = e.target;
    if (!(el instanceof Element)) return;
    if (!el.hasAttribute("data-afr-search")) return;
    if (boardController) {
      boardController.setSearchQuery(el.value || "");
    }
  });

  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.hasAttribute("data-afr-newsletter-form")) {
      handleNewsletterSubmit(form, e);
    } else if (form.hasAttribute("data-afr-feedback-form")) {
      handleFeedbackSubmit(form, e);
    }
  });

  document.addEventListener(
    "focusin",
    function (e) {
      var el = e.target;
      if (!(el instanceof Element)) return;
      var form = el.closest("[data-afr-newsletter-form]");
      if (form) {
        var slot = form.querySelector(".afr-turnstile-slot");
        if (slot) mountTurnstileSlot(slot);
      }
    },
    true
  );

  function boot() {
    initTheme();
    syncBookmarkButtons();
    boardController = initBoardController();
    if (boardController) boardController.init();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
