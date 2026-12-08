/* guardrail-questionnaire-download.js: the guardrail questionnaire workbook.
 *
 * A page carries one line of markup:
 *
 *   <div class="questionnaire-download"></div>
 *
 * and this script builds the download bar. The workbook is read from the page's
 * own tables when the button is pressed, so the page and the workbook cannot
 * disagree:
 *
 *   - every table.q-table row becomes a row on the Questionnaire sheet, under
 *     the h3 that precedes its table, plus the columns a customer writes back
 *     into (answer, status, who, when, notes);
 *   - the first table after #decision-map becomes the Design decisions sheet.
 *
 * Reuses the readiness download bar styles in pan-guides.css.
 *
 * Requires, in this order:
 *   docs/shared/js/ooxml.js
 *   docs/shared/js/guardrail-questionnaire-download.js
 */
(function () {
  'use strict';

  var OOXML = window.OOXML;
  if (!OOXML) return;

  var XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  var FILE_NAME = 'ai-gateway-guardrail-questionnaire.xlsx';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clean(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  // The question cell carries a "Critical" badge; the workbook gives that its
  // own column, so drop the badge text from the question itself.
  function cellText(td) {
    var c = td.cloneNode(true);
    var badges = c.querySelectorAll('.q-critical');
    for (var i = 0; i < badges.length; i++) badges[i].parentNode.removeChild(badges[i]);
    return clean(c.textContent);
  }

  function precedingHeading(node, tag) {
    var n = node.previousElementSibling;
    while (n && n.tagName !== tag) n = n.previousElementSibling;
    return n ? clean(n.textContent) : '';
  }

  function readQuestions() {
    var out = [];
    var tables = document.querySelectorAll('table.q-table');
    for (var t = 0; t < tables.length; t++) {
      var section = precedingHeading(tables[t], 'H3');
      var rows = tables[t].querySelectorAll('tbody tr');
      for (var r = 0; r < rows.length; r++) {
        var td = rows[r].querySelectorAll('td');
        if (td.length < 3) continue;
        out.push({
          section: section,
          id: clean(td[0].textContent),
          critical: !!td[1].querySelector('.q-critical'),
          question: cellText(td[1]),
          why: cellText(td[2])
        });
      }
    }
    return out;
  }

  function readDecisions() {
    var h = document.getElementById('decision-map');
    var n = h ? h.nextElementSibling : null;
    while (n && n.tagName !== 'TABLE') n = n.nextElementSibling;
    if (!n) return [];
    var rows = [];
    var trs = n.querySelectorAll('tbody tr');
    for (var i = 0; i < trs.length; i++) {
      var td = trs[i].querySelectorAll('td');
      var row = [];
      for (var c = 0; c < td.length; c++) row.push(cellText(td[c]));
      rows.push(row);
    }
    return rows;
  }

  function sheets(questions, decisions) {
    var critical = questions.filter(function (q) { return q.critical; })
      .map(function (q) { return q.id; }).join(', ');

    var howTo = {
      name: 'How to use',
      cols: [28, 100],
      rows: [
        ['Topic', 'Guidance'],
        ['What this is', 'The AI Gateway guardrail questionnaire. Each answer settles a decision in your guardrail design.'],
        ['Start here', 'Answer the questions marked Critical first: ' + critical + '. The design is not drafted without at least a direction on each.'],
        ['Answers', 'Short answers are fine. "Not decided yet" is a useful answer. Fill in Your answer, Answered by and Date.'],
        ['Status', 'Open: not discussed. Partial: a direction, with detail to follow. Answered: enough to design on.'],
        ['Real data', 'Never put real customer records, credentials or keys in this workbook. Give formats and masked examples only, for example XXX-XX-XXXX.'],
        ['Design decisions sheet', 'Shows which design decision each answer feeds, and what is assumed while a question is open.'],
        ['Source', location.href.split('#')[0]]
      ]
    };

    var qRows = [['Section', '#', 'Critical', 'Question', 'Why we ask', 'Your answer', 'Status', 'Answered by', 'Date', 'Notes']];
    questions.forEach(function (q) {
      qRows.push([q.section, q.id, q.critical ? 'Yes' : '', q.question, q.why, '', 'Open', '', '', '']);
    });
    var questionnaire = {
      name: 'Questionnaire',
      cols: [26, 6, 9, 60, 50, 50, 11, 18, 12, 30],
      rows: qRows
    };

    var design = {
      name: 'Design decisions',
      cols: [30, 16, 70, 34],
      rows: [['Design decision', 'Questions', 'How the answer decides it', 'If unanswered, assume']].concat(decisions)
    };

    return [howTo, questionnaire, design];
  }

  function render(host) {
    var questions = readQuestions();
    var nCritical = questions.filter(function (q) { return q.critical; }).length;

    var bar = el('div', 'readiness-bar');
    var main = el('div', 'readiness-bar-main');
    main.appendChild(el('span', 'readiness-bar-title', 'Guardrail questionnaire workbook'));
    main.appendChild(el('span', 'readiness-bar-text',
      'Every question on this page as a workbook to fill in and return, with a status column for tracking answers.'));
    var stats = el('span', 'readiness-bar-stats');
    stats.innerHTML =
      '<strong>' + questions.length + '</strong> questions &middot; ' +
      '<strong>' + nCritical + '</strong> critical &middot; ' +
      '<strong>3</strong> sheets';
    main.appendChild(stats);
    bar.appendChild(main);

    var controls = el('div', 'readiness-bar-controls');
    var status = el('span', 'readiness-status');
    var btn = el('button', 'readiness-btn');
    btn.type = 'button';
    btn.textContent = 'Download workbook (.xlsx)';
    btn.addEventListener('click', function () {
      try {
        OOXML.triggerDownload(
          OOXML.buildXlsx(sheets(readQuestions(), readDecisions())),
          FILE_NAME,
          XLSX_MIME);
        status.textContent = 'Downloaded';
      } catch (err) {
        status.textContent = 'Download failed';
      }
      setTimeout(function () { status.textContent = ''; }, 2600);
    });
    controls.appendChild(status);
    controls.appendChild(btn);
    bar.appendChild(controls);

    host.appendChild(bar);
  }

  function init() {
    var hosts = document.querySelectorAll('.questionnaire-download');
    for (var i = 0; i < hosts.length; i++) render(hosts[i]);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
