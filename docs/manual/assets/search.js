// Client-side search over all manual topics. Data: window.MANUAL_INDEX (search-index.js), so it also
// works when the pages are opened straight from disk (file://). Exposes window.manualSearch for ask.js.
(function () {
  "use strict";
  var index = window.MANUAL_INDEX || { topics: [] };
  var ui = window.MANUAL_UI || {};

  function normalize(s) {
    return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  }
  function tokens(s) {
    return normalize(s).split(/[^a-z0-9@]+/).filter(function (t) { return t.length > 1; });
  }
  var STOP = { the: 1, and: 1, how: 1, do: 1, can: 1, what: 1, is: 1, to: 1, of: 1, in: 1, on: 1, an: 1, for: 1, my: 1, it: 1, with: 1, does: 1, where: 1, when: 1, why: 1, are: 1, be: 1, you: 1, or: 1, from: 1, at: 1 };

  var docs = index.topics.map(function (t) {
    return { topic: t, title: tokens(t.title), summary: tokens(t.summary + " " + t.part), body: tokens(t.text) };
  });

  function count(list, term) {
    var n = 0;
    for (var i = 0; i < list.length; i++) if (list[i] === term || (term.length > 2 && list[i].indexOf(term) === 0)) n++;
    return n;
  }

  /** Returns [{topic, score}] best first. */
  function search(query, limit) {
    var terms = tokens(query).filter(function (t) { return !STOP[t]; });
    if (!terms.length) return [];
    var phrase = normalize(query.trim());
    var results = [];
    docs.forEach(function (d) {
      var score = 0, matched = 0;
      terms.forEach(function (term) {
        var s = count(d.title, term) * 8 + count(d.summary, term) * 3 + Math.min(count(d.body, term), 10);
        if (s) matched++;
        score += s;
      });
      if (!score) return;
      score *= matched / terms.length; // prefer topics that match every word
      if (phrase.length > 3 && normalize(d.topic.text).indexOf(phrase) >= 0) score *= 1.5;
      results.push({ topic: d.topic, score: score });
    });
    results.sort(function (a, b) { return b.score - a.score; });
    return results.slice(0, limit || 8);
  }

  function topicHref(id) {
    return document.getElementById("t-" + id) ? "#t-" + id : "complete.html#t-" + id;
  }

  function snippet(text, query) {
    var terms = tokens(query);
    var lower = normalize(text);
    var at = -1;
    for (var i = 0; i < terms.length && at < 0; i++) at = lower.indexOf(terms[i]);
    var start = Math.max(0, at - 50);
    var s = (start ? "…" : "") + text.slice(start, start + 150) + "…";
    var esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    terms.forEach(function (t) {
      esc = esc.replace(new RegExp("(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi"), "<mark>$1</mark>");
    });
    return esc;
  }

  window.manualSearch = search;
  window.manualTopicHref = topicHref;

  var input = document.getElementById("search-input");
  var box = document.getElementById("search-results");
  if (!input || !box) return;
  var active = -1;

  function render() {
    var q = input.value;
    if (!q.trim()) { box.hidden = true; box.innerHTML = ""; return; }
    var results = search(q, 8);
    active = -1;
    box.innerHTML = results.length
      ? results.map(function (r) {
          var t = r.topic;
          return '<a href="' + topicHref(t.id) + '"><strong>' + t.title.replace(/</g, "&lt;") + "</strong><small>" + t.part + "</small><small>" + snippet(t.text, q) + "</small></a>";
        }).join("")
      : '<div class="empty">' + (ui.noResults || "No topics found.") + "</div>";
    box.hidden = false;
  }
  input.addEventListener("input", render);
  input.addEventListener("keydown", function (e) {
    var links = box.querySelectorAll("a");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!links.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
      links.forEach(function (a, i) { a.classList.toggle("active", i === active); });
    } else if (e.key === "Enter" && links.length) {
      (links[active >= 0 ? active : 0]).click();
    } else if (e.key === "Escape") {
      box.hidden = true;
    }
  });
  box.addEventListener("click", function (e) {
    if (e.target.closest("a")) { box.hidden = true; }
  });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".search")) box.hidden = true;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== input && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault();
      input.focus();
    }
  });
})();
