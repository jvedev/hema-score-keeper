// "Ask the manual": an optional layer on top of search that uses the browser's built-in on-device AI
// (Chrome's Prompt API / Gemini Nano as `LanguageModel`; Edge has the same API with its own model).
// Nothing leaves the device. Needs a secure context (http://localhost or HTTPS, not file://) and a
// desktop Chrome or Edge with the built-in model; otherwise the button stays hidden and only the
// normal search is shown.
(function () {
  "use strict";
  var ui = window.MANUAL_UI || {};
  var openBtn = document.getElementById("ask-open");
  var panel = document.getElementById("ask-panel");
  var form = document.getElementById("ask-form");
  var input = document.getElementById("ask-input");
  var closeBtn = document.getElementById("ask-close");
  var answer = document.getElementById("ask-answer");
  if (!openBtn || !panel || !window.isSecureContext) return;

  var LANG = (window.MANUAL_INDEX && window.MANUAL_INDEX.lang) || "en";
  var OPTIONS = {
    expectedInputs: [{ type: "text", languages: [LANG] }],
    expectedOutputs: [{ type: "text", languages: [LANG] }],
  };
  var MAX_CONTEXT_CHARS = 6000; // the on-device model has a small context window
  var Model = typeof window.LanguageModel !== "undefined" ? window.LanguageModel : null;
  if (!Model) return;

  var SYSTEM =
    "You are the help desk for the HEMA Score Keeper apps. Answer the user's question using ONLY the manual " +
    "excerpts you are given. Be short and practical: numbered steps when it is a how-to. Use the app's own button " +
    "and tab names. If the excerpts do not answer the question, reply exactly: \"The manual does not cover this.\" " +
    "Never invent features, buttons or settings.";

  Promise.resolve()
    .then(function () { return Model.availability(OPTIONS); })
    .then(function (state) { if (state && state !== "unavailable") openBtn.hidden = false; })
    .catch(function () { /* no on-device AI: keep plain search only */ });

  openBtn.addEventListener("click", function () {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) input.focus();
  });
  closeBtn.addEventListener("click", function () { panel.hidden = true; });

  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  function buildContext(results) {
    var parts = [], used = 0;
    for (var i = 0; i < results.length && used < MAX_CONTEXT_CHARS; i++) {
      var t = results[i].topic;
      var room = MAX_CONTEXT_CHARS - used;
      var text = t.text.length > room ? t.text.slice(0, room) + "…" : t.text;
      parts.push("### " + t.title + "\n" + text);
      used += text.length;
    }
    return parts.join("\n\n");
  }

  var busy = false;
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var question = input.value.trim();
    if (!question || busy) return;
    var results = window.manualSearch ? window.manualSearch(question, 3) : [];
    if (!results.length) { answer.textContent = ui.askNoTopics; return; }
    var sources = '<div class="sources">' + esc(ui.askSources) + ": " + results.map(function (r) {
      return '<a href="' + window.manualTopicHref(r.topic.id) + '">' + esc(r.topic.title) + "</a>";
    }).join(" · ") + "</div>";
    busy = true;
    answer.textContent = ui.askThinking;
    var session;
    Model.create(Object.assign({}, OPTIONS, {
      initialPrompts: [{ role: "system", content: SYSTEM }],
      monitor: function (m) {
        m.addEventListener("downloadprogress", function (ev) {
          answer.textContent = ui.askDownloading + " " + Math.round((ev.loaded || 0) * 100) + "%";
        });
      },
    }))
      .then(function (s) {
        session = s;
        var prompt = "Manual excerpts:\n\n" + buildContext(results) + "\n\nQuestion: " + question;
        var stream = session.promptStreaming(prompt);
        var text = "";
        var reader = stream.getReader();
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return;
            // Older builds sent the whole answer so far, newer ones only the new part.
            text = r.value.indexOf(text) === 0 && text ? r.value : text + r.value;
            answer.innerHTML = esc(text) + sources;
            return pump();
          });
        }
        return pump();
      })
      .catch(function () { answer.innerHTML = esc(ui.askError) + sources; })
      .then(function () { busy = false; if (session && session.destroy) session.destroy(); });
  });
})();
