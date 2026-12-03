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
      var modeLabel =
        btn.getAttribute("data-label-" + mode) || mode;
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

  function readSavedMap() {
    try {
      var raw = JSON.parse(localStorage.getItem(SAVED_ITEMS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (_) {
      return {};
    }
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

  var boardFilterKey = "all";
  var boardQuery = "";

  var SEARCH_FIELD_SELECTOR =
    '[data-afr-f="title"], [data-afr-f="badge"], [data-afr-f="what"], [data-afr-f="biz"], [data-afr-f="playbook"], [data-afr-f="tag"], [data-afr-topic]';

  function readCardSearchText(card) {
    if (card.__afrSearchText) return card.__afrSearchText;
    var fields = card.querySelectorAll(SEARCH_FIELD_SELECTOR);
    var parts = [];
    for (var i = 0; i < fields.length; i++) {
      var text = fields[i].textContent;
      if (text) parts.push(text);
    }
    var normalized = parts.join(" ").toLowerCase();
    card.__afrSearchText = normalized;
    return normalized;
  }

  function applyBoardFilters(filterKey) {
    if (typeof filterKey === "string") boardFilterKey = filterKey;

    var pills = document.querySelectorAll("[data-afr-filter-cat]");
    for (var i = 0; i < pills.length; i++) {
      var pill = pills[i];
      var isSelected =
        pill.getAttribute("data-afr-filter-cat") === boardFilterKey;
      pill.setAttribute("aria-pressed", isSelected ? "true" : "false");
      var onCls = (pill.getAttribute("data-active-class") || "").split(/\s+/);
      var offCls = (pill.getAttribute("data-idle-class") || "").split(/\s+/);
      for (var a = 0; a < onCls.length; a++) {
        if (onCls[a]) pill.classList.toggle(onCls[a], isSelected);
      }
      for (var b = 0; b < offCls.length; b++) {
        if (offCls[b]) pill.classList.toggle(offCls[b], !isSelected);
      }
    }

    var cards = document.querySelectorAll("[data-afr-card]");
    var visible = 0;
    for (var c = 0; c < cards.length; c++) {
      var card = cards[c];
      var cat = card.getAttribute("data-category") || "";
      var isTop = card.getAttribute("data-top-pick") === "1";
      var categoryMatch =
        boardFilterKey === "all" ||
        (boardFilterKey === "top" ? isTop : cat === boardFilterKey);
      var queryMatch =
        !boardQuery || readCardSearchText(card).indexOf(boardQuery) !== -1;
      var show = categoryMatch && queryMatch;
      card.classList.toggle("hidden", !show);
      if (show) visible += 1;
    }

    var emptyEl = document.querySelector("[data-afr-empty-filter]");
    if (emptyEl) emptyEl.classList.toggle("hidden", visible > 0);
  }

  function applyCategoryFilter(filterKey) {
    applyBoardFilters(filterKey);
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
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
    var tagEls = cardEl.querySelectorAll('[data-afr-f="tag"]');
    var tags = [];
    for (var i = 0; i < tagEls.length; i++) {
      var t = (tagEls[i].textContent || "").trim();
      if (t) tags.push(t);
    }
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
      titleOrig: "",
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

    var langToggle = target.closest("[data-afr-lang-toggle]");
    if (langToggle) {
      var wrap = langToggle.parentElement;
      var menu = wrap ? wrap.querySelector("[data-afr-lang-menu]") : null;
      if (menu) {
        var willOpen = menu.classList.contains("hidden");
        closeLangMenus();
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

    var filterBtn = target.closest("[data-afr-filter-cat]");
    if (filterBtn) {
      applyCategoryFilter(
        filterBtn.getAttribute("data-afr-filter-cat") || "all"
      );
      return;
    }

    var bookmarkBtn = target.closest("[data-afr-bookmark]");
    if (bookmarkBtn) {
      var id = bookmarkBtn.getAttribute("data-signal-id");
      if (!id) return;
      var map = readSavedMap();
      if (map[id]) {
        delete map[id];
      } else {
        var cardData = extractCardData(bookmarkBtn.closest("[data-afr-card]"));
        if (cardData) {
          delete cardData.lensWhat;
          delete cardData.lensBiz;
          delete cardData.lensPlaybook;
          delete cardData.isDetail;
          map[id] = cardData;
        } else {
          map[id] = { id: id };
        }
      }
      writeSavedMap(map);
      syncBookmarkButtons();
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
        var labelEl = copyBtn.querySelector("[data-afr-copy-label]");
        var origLabel = copyBtn.getAttribute("data-copy-label") || "";
        var copiedLabel = copyBtn.getAttribute("data-copied-label") || "Copied";
        if (labelEl) labelEl.textContent = copiedLabel;
        var icCopy = copyBtn.querySelector('[data-afr-copy-icon="copy"]');
        var icCheck = copyBtn.querySelector('[data-afr-copy-icon="check"]');
        if (icCopy) icCopy.classList.add("hidden");
        if (icCheck) icCheck.classList.remove("hidden");
        copyBtn.classList.add(
          "bg-emerald-50",
          "text-emerald-700",
          "dark:bg-emerald-500/15",
          "dark:text-emerald-300"
        );
        setTimeout(function () {
          if (labelEl && origLabel) labelEl.textContent = origLabel;
          if (icCopy) icCopy.classList.remove("hidden");
          if (icCheck) icCheck.classList.add("hidden");
          copyBtn.classList.remove(
            "bg-emerald-50",
            "text-emerald-700",
            "dark:bg-emerald-500/15",
            "dark:text-emerald-300"
          );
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
    if (e.key === "Escape") closeLangMenus();
  });

  document.addEventListener("input", function (e) {
    var el = e.target;
    if (!(el instanceof Element)) return;
    if (!el.hasAttribute("data-afr-search")) return;
    boardQuery = (el.value || "").trim().toLowerCase().slice(0, 64);
    applyBoardFilters();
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

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      initTheme();
      syncBookmarkButtons();
    });
  } else {
    initTheme();
    syncBookmarkButtons();
  }
})();
