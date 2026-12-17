/* Agenda Chat — entende frases em português e calcula as repetições.
   Sem internet, sem IA: só regras. Funciona no navegador (window.AgendaParser) e no Node (testes). */
(function (root) {
  'use strict';

  var MESES = { jan: 0, fev: 1, mar: 2, abr: 3, mai: 4, jun: 5, jul: 6, ago: 7, set: 8, out: 9, nov: 10, dez: 11 };
  var MES_RE = 'janeiro|jan|fevereiro|fev|marco|mar|abril|abr|maio|mai|junho|jun|julho|jul|agosto|ago|setembro|set|outubro|out|novembro|nov|dezembro|dez';
  var DIAS = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
  var WD = '(?:domingo|segunda(?:[- ]feira)?|terca(?:[- ]feira)?|quarta(?:[- ]feira)?|quinta(?:[- ]feira)?|sexta(?:[- ]feira)?|sabado)';
  // dia da semana no singular ou plural (sabados, segundas-feiras)
  var WDS = '(?:domingos?|segundas?(?:[- ]feiras?)?|tercas?(?:[- ]feiras?)?|quartas?(?:[- ]feiras?)?|quintas?(?:[- ]feiras?)?|sextas?(?:[- ]feiras?)?|sabados?)';
  var NUM = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15 };

  function num(s) {
    if (s == null) return 1;
    s = String(s).toLowerCase();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    return NUM[s] != null ? NUM[s] : 1;
  }
  function strip(t) {
    var out = '', i, c;
    for (i = 0; i < t.length; i++) {
      c = t.charAt(i);
      var n = c.normalize ? c.normalize('NFD') : c;
      out += n.charAt(0);
    }
    return out.toLowerCase();
  }
  function midnight(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function wdIndex(name) { return DIAS[name.slice(0, 3)]; }
  function nextWeekday(base, dow, strict) {
    var diff = (dow - base.getDay() + 7) % 7;
    if (strict && diff === 0) diff = 7;
    return addDays(base, diff);
  }

  /* ---------- contexto: texto com "máscara" para ir consumindo trechos ---------- */
  function Ctx(text) {
    this.o = text;
    this.m = strip(text);
    this.used = [];
    for (var i = 0; i < text.length; i++) this.used.push(false);
  }
  Ctx.prototype.take = function (re, validate) {
    var mt = re.exec(this.m);
    if (!mt) return null;
    if (validate && !validate(mt)) return null;
    var s = mt.index, e = s + mt[0].length;
    for (var i = s; i < e; i++) this.used[i] = true;
    this.m = this.m.slice(0, s) + new Array(e - s + 1).join(' ') + this.m.slice(e);
    return mt;
  };
  Ctx.prototype.leftover = function () {
    var s = '';
    for (var i = 0; i < this.o.length; i++) s += this.used[i] ? ' ' : this.o.charAt(i);
    return s;
  };

  /* ---------- extração dos pedaços da frase ---------- */
  function extract(ctx, now) {
    var r = { remind: undefined, durMin: null, recur: null, date: null, time: null, endTime: null, relative: null };
    var mt;

    // --- aviso ---
    if ((mt = ctx.take(/\bsem\s+(?:aviso|lembrete|alerta|notificacao)\b/))) {
      r.remind = -1;
    } else if ((mt = ctx.take(/\b(?:me\s+)?(?:avis\w*|lembr\w*|alert\w*|notific\w*)\s+(?:me\s+)?(?:na\s+hora|no\s+horario|no\s+momento)\b/))) {
      r.remind = 0;
    } else if ((mt = ctx.take(/(?:\b(?:me\s+)?(?:avis\w*|lembr\w*|alert\w*|notific\w*)\s+(?:me\s+)?)?\b(?:com\s+)?(?:(\d+|uma?|duas?|tres|meia)\s*(minutos?|mins?|horas?|hrs?|h|dias?)|(meia\s+hora))\s*(?:de\s+antecedencia|antes)\b/))) {
      if (mt[3]) r.remind = 30;
      else {
        var q = mt[1] === 'meia' ? 0.5 : num(mt[1]);
        var u = mt[2].charAt(0);
        r.remind = Math.round(q * (u === 'd' ? 1440 : (u === 'h' ? 60 : 1)));
      }
    }

    // --- duração ---
    if ((mt = ctx.take(/\b(?:por|durante)\s+(?:(\d+|uma?|duas?|tres)\s*(horas?\b|hrs?\b|h(?=\d{2}|\b))(?:\s*e\s*meia|\s*(\d{2})(?:\s*min\w*)?)?|meia\s+hora|(\d+)\s*(?:minutos?|mins?))/))) {
      if (/meia\s+hora/.test(mt[0]) && !mt[1]) r.durMin = 30;
      else if (mt[4]) r.durMin = parseInt(mt[4], 10);
      else {
        r.durMin = num(mt[1]) * 60;
        if (/e\s*meia/.test(mt[0])) r.durMin += 30;
        else if (mt[3]) r.durMin += parseInt(mt[3], 10);
      }
    }

    // --- repetição ---
    var dayOfMonth = null;
    if ((mt = ctx.take(/\b(?:todos?\s+(?:os\s+)?|toda\s+)?(?:de\s+)?segunda\s+a\s+sexta\b|\b(?:todos?\s+(?:os\s+)?)?dias\s+uteis\b/))) {
      r.recur = { freq: 'WEEKLY', interval: 1, byday: [1, 2, 3, 4, 5] };
    } else if (ctx.take(/\b(?:todos?\s+(?:os\s+)?fins?|todo\s+fim|nos\s+fins|aos\s+fins)\s+de\s+semana\b/)) {
      r.recur = { freq: 'WEEKLY', interval: 1, byday: [0, 6] };
    } else if ((mt = ctx.take(new RegExp('\\b(?:todas?\\s+(?:as\\s+)?|todos?\\s+(?:os\\s+)?)(' + WDS + '(?:\\s*(?:,|e)\\s*' + WDS + ')*)\\b'))) ||
               // "aos sábados", "sábados e domingos": plural sem "todo" também repete
               (mt = ctx.take(new RegExp('(?:\\b(?:aos?|as|nos?|nas?)\\s+)?\\b(' + WDS + '(?:\\s*(?:,|e)\\s*' + WDS + ')*)\\b'), function (m) { return /s\b/.test(m[1]); }))) {
      var list = mt[1].match(new RegExp(WD, 'g')) || [];
      var by = [];
      list.forEach(function (n) { var i = wdIndex(n); if (by.indexOf(i) < 0) by.push(i); });
      by.sort();
      r.recur = { freq: 'WEEKLY', interval: 1, byday: by };
    } else if ((mt = ctx.take(/\ba\s+cada\s+(\d+|dois|duas|tres|quatro)?\s*(dias?|semanas?|mes(?:es)?|anos?)\b/))) {
      var n2 = mt[1] ? num(mt[1]) : 1, uu = mt[2].charAt(0);
      r.recur = { freq: uu === 'd' ? 'DAILY' : uu === 's' ? 'WEEKLY' : uu === 'm' ? 'MONTHLY' : 'YEARLY', interval: n2 };
    } else if ((mt = ctx.take(/\btodo\s+dia\s+(\d{1,2})\b/, function (m) { var d = +m[1]; return d >= 1 && d <= 31; }))) {
      dayOfMonth = parseInt(mt[1], 10);
      r.recur = { freq: 'MONTHLY', interval: 1 };
    } else if (ctx.take(/\b(?:todos?\s+os\s+dias|todo\s+dia|diariamente)\b/)) {
      r.recur = { freq: 'DAILY', interval: 1 };
    } else if (ctx.take(/\b(?:toda\s+semana|todas\s+as\s+semanas|semanalmente)\b/)) {
      r.recur = { freq: 'WEEKLY', interval: 1 };
    } else if (ctx.take(/\b(?:todo\s+mes|todos\s+os\s+meses|mensalmente)\b/)) {
      r.recur = { freq: 'MONTHLY', interval: 1 };
    } else if (ctx.take(/\b(?:todo\s+ano|todos\s+os\s+anos|anualmente)\b/)) {
      r.recur = { freq: 'YEARLY', interval: 1 };
    }

    // --- relativo a agora: "daqui a 20 min", "em 2 horas" ---
    if ((mt = ctx.take(/\b(?:daqui\s+(?:a\s+)?|em\s+)(\d+|uma?|duas?|meia)\s*(minutos?|mins?|horas?|hrs?)\b/))) {
      var q2 = mt[1] === 'meia' ? 0.5 : num(mt[1]);
      r.relative = Math.round(q2 * (mt[2].charAt(0) === 'h' ? 60 : 1));
    }

    // --- data ---
    var base = midnight(now), d = null;
    if (ctx.take(/\bdepois\s+de\s+amanha\b/)) d = addDays(base, 2);
    else if (ctx.take(/\bamanha\b/)) d = addDays(base, 1);
    else if (ctx.take(/\bhoje\b/)) d = base;
    if (!d && (mt = ctx.take(/\b(?:no\s+)?(?:dia\s+)?(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}|\d{2}))?(?!\d)/, function (m) { return +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12; }))) {
      d = fromDM(parseInt(mt[1], 10), parseInt(mt[2], 10) - 1, mt[3], base);
    }
    if (!d && (mt = ctx.take(new RegExp('\\b(?:no\\s+)?(?:dia\\s+)?(\\d{1,2})\\s+de\\s+(' + MES_RE + ')\\b(?:\\s+de\\s+(\\d{4}))?'), function (m) { return +m[1] >= 1 && +m[1] <= 31; }))) {
      d = fromDM(parseInt(mt[1], 10), MESES[mt[2].slice(0, 3)], mt[3], base);
    }
    if (!d && (mt = ctx.take(/\b(?:no\s+)?dia\s+(\d{1,2})\b(?!\s*[\/:h])/, function (m) { return +m[1] >= 1 && +m[1] <= 31; }))) {
      dayOfMonth = parseInt(mt[1], 10);
    }
    if (!d && (mt = ctx.take(/\b(?:daqui\s+(?:a\s+)?|em\s+)(\d+|uma?|duas?|tres)\s*(dias?|semanas?|mes(?:es)?)\b/))) {
      var k = num(mt[1]), c = mt[2].charAt(0);
      d = c === 'd' ? addDays(base, k) : c === 's' ? addDays(base, 7 * k) : new Date(base.getFullYear(), base.getMonth() + k, base.getDate());
    }
    var proxSemana = false, proxMes = false;
    if (!d && ctx.take(/\b(?:semana\s+que\s+vem|proxima\s+semana)\b/)) proxSemana = true;
    if (!d && ctx.take(/\b(?:mes\s+que\s+vem|proximo\s+mes)\b/)) proxMes = true;
    var wdFound = null, strictWd = false;
    if (!d && (mt = ctx.take(new RegExp('\\b(?:(proxim[ao])\\s+)?(' + WD + ')(?:\\s+(que\\s+vem|proxim[ao]))?\\b')))) {
      wdFound = wdIndex(mt[2]);
      strictWd = !!(mt[1] || mt[3]);
    }
    // se tem dia da semana + "semana que vem"
    if (proxSemana && wdFound != null) { /* resolvido abaixo */ }

    r.date = { d: d, dayOfMonth: dayOfMonth, wd: wdFound, strictWd: strictWd, proxSemana: proxSemana, proxMes: proxMes };

    // --- hora ---
    var T = '(\\d{1,2})(?::(\\d{2})(?:\\s*(?:hs|hrs|h)\\b)?|\\s*(?:h|hs|hrs)\\s*(\\d{2})?)?';
    var PER = '(?:\\s*(?:da|de|na|pela)\\s+(manha|tarde|noite|madrugada))?';
    if ((mt = ctx.take(new RegExp('\\b(?:das?|de)\\s+' + T + '\\s+(?:as|a|ate)\\s+' + T + PER + '\\b'), function (m) { return +m[1] <= 24 && +m[4] <= 24; }))) {
      var per = mt[7] || null;
      var h1 = hourFix(parseInt(mt[1], 10), per, mt[2] != null || mt[3] != null || /h/.test(mt[0].slice(0, 12)));
      var m1 = parseInt(mt[2] || mt[3] || '0', 10);
      var h2 = hourFix(parseInt(mt[4], 10), per, true);
      var m2 = parseInt(mt[5] || mt[6] || '0', 10);
      if (!per && h2 * 60 + m2 <= h1 * 60 + m1 && h2 < 12) h2 += 12;
      r.time = { h: h1, m: m1 };
      r.endTime = { h: h2, m: m2 };
    } else if (ctx.take(/\bmeio[- ]?dia\b/)) {
      r.time = { h: 12, m: 0 };
    } else if (ctx.take(/\bmeia[- ]?noite\b/)) {
      r.time = { h: 0, m: 0 };
    } else if ((mt = ctx.take(new RegExp('(?:\\b(?:as|a|pelas?|por\\s+volta\\s+das?|ate\\s+as)\\s+)?(?<![\\d/:])(\\d{1,2})(?::(\\d{2})(?:\\s*(?:horas?|hs|hrs|h))?\\b|\\s*(?:horas?\\b|(?:hs|hrs|h)(?=\\d{2}(?!\\d))|(?:hs|hrs|h)\\b)\\s*(\\d{2})?(?!\\d))' + PER), function (m) { return +m[1] <= 24 && !(m[3] != null && +m[3] > 59) && !(m[2] != null && +m[2] > 59); }))) {
      r.time = { h: hourFix(parseInt(mt[1], 10), mt[4] || null, true), m: parseInt(mt[2] || mt[3] || '0', 10) };
    } else if ((mt = ctx.take(new RegExp('\\b(?:as|a|pelas?)\\s+(\\d{1,2})\\b(?!\\s*(?:/|min|dias?|semanas?|mes|anos?|vezes|pessoas?))' + PER), function (m) { return +m[1] <= 24; }))) {
      r.time = { h: hourFix(parseInt(mt[1], 10), mt[2] || null, false), m: 0 };
    } else if ((mt = ctx.take(/\b(\d{1,2})\s+(?:da|de|na)\s+(manha|tarde|noite|madrugada)\b/, function (m) { return +m[1] <= 12; }))) {
      r.time = { h: hourFix(parseInt(mt[1], 10), mt[2], true), m: 0 };
    }
    // "de manhã / à tarde / à noite" sem hora
    r.period = null;
    if (!r.time && (mt = ctx.take(/\b(?:de|pela|na|a|à)\s+(manha|tarde|noite)\b/))) {
      r.period = mt[1];
      r.time = { h: mt[1] === 'manha' ? 8 : mt[1] === 'tarde' ? 14 : 20, m: 0, guessed: true };
    }
    return r;
  }

  function hourFix(h, per, explicit) {
    if (per === 'tarde' || per === 'noite') { if (h < 12) h += 12; }
    else if (per === 'manha' || per === 'madrugada') { if (h === 12) h = 0; }
    else if (!explicit && h >= 1 && h <= 6) h += 12; // "às 3" (sem "h") costuma ser da tarde
    return h % 24;
  }
  function fromDM(day, month, yearStr, base) {
    var y = base.getFullYear(), explicitYear = false;
    if (yearStr) { y = parseInt(yearStr, 10); if (y < 100) y += 2000; explicitYear = true; }
    var d = new Date(y, month, day);
    if (d.getMonth() !== month) d = new Date(y, month + 1, 0); // 31/02 etc. -> último dia
    if (!explicitYear && d < base) d = new Date(y + 1, month, day);
    return d;
  }

  /* ---------- título ---------- */
  function cleanTitle(s) {
    s = s.replace(/[\s,;:\-–]+/g, ' ').trim();
    var lead = /^(?:(?:me\s+)?(?:lembr\w*|avis\w*|marc\w*|agend\w*|cri\w*|anot\w*|adicion\w*|coloc\w*|poe|por|bota\w*)\s+(?:na\s+agenda\s+)?(?:(?:de|que|o|a)\s+)?|(?:eu\s+)?(?:preciso|tenho\s+que|tenho|vou|quero|devo)\s+(?:de\s+)?(?:que\s+)?(?:(?:um|uma)\s+)?)/i;
    var edge = /^(?:de|do|da|em|no|na|as|às|a|o|para|pra|pro|que|e|com|neste|nesta|esta|este|dia)\s+/i;
    var tail = /\s+(?:de|do|da|em|no|na|as|às|a|o|para|pra|que|e|com|por|neste|nesta|dia|proxima|proximo|próxima|próximo)$/i;
    var prev;
    do { prev = s; s = s.replace(lead, '').trim(); } while (s !== prev);
    do { prev = s; s = s.replace(edge, '').trim().replace(tail, '').trim(); } while (s !== prev);
    s = s.replace(/^[.,;:!?\s-]+|[,;:!?\s-]+$/g, '');
    if (s) s = s.charAt(0).toUpperCase() + s.slice(1);
    return s;
  }

  /* ---------- função principal ---------- */
  function parse(text, now) {
    now = now || new Date();
    text = String(text || '').trim();
    if (!text) return null;
    var low = strip(text);

    if (/^(?:oi+|ola|opa|e\s+ai|bom\s+dia|boa\s+tarde|boa\s+noite|obrigad\w*|valeu|ok|blz|beleza|tudo\s+bem\??)[\s!.?]*$/.test(low)) return { kind: 'smalltalk' };

    // apagar / cancelar
    var del = /^(?:apag\w*|exclu\w*|delet\w*|cancel\w*|remov\w*|tira\w*)\s+(?:o\s+|a\s+|os\s+|as\s+)?(?:evento\s+|compromisso\s+|lembrete\s+)?(.+)$/.exec(low);
    if (del) {
      var from = text.length - del[1].length;
      return { kind: 'delete', term: text.slice(from).trim() };
    }

    // consultas: "o que tenho amanhã?", "agenda da semana"
    if (/^(?:o\s+que|oq|que|quais|qual)\b.*\b(?:tenho|agenda|compromissos?|marcado|tem)\b|^(?:minha\s+)?(?:agenda|compromissos)\b|^(?:me\s+)?(?:mostr\w*|ver)\s+.*(?:agenda|compromissos)/.test(low)) {
      var qc = new Ctx(text);
      var qx = extract(qc, now);
      var qd = resolveDate(qx.date, qx, now, false);
      var semana = /\bsemana\b/.test(low) && !qd;
      var mes = /\bmes\b/.test(low) && !qd;
      return { kind: 'query', date: qd || midnight(now), range: mes ? 'mes' : semana ? 'semana' : 'dia' };
    }

    var ctx = new Ctx(text);
    var x = extract(ctx, now);
    var title = cleanTitle(ctx.leftover());

    var hasDate = !!(x.date.d || x.date.dayOfMonth || x.date.wd != null || x.date.proxSemana || x.date.proxMes);
    var hasTime = !!x.time || x.relative != null;
    var out = {
      kind: 'event', title: title, start: null, allDay: false, durMin: x.durMin || 60,
      recur: x.recur, remind: x.remind, hasDate: hasDate, hasTime: hasTime, guessedTime: !!(x.time && x.time.guessed)
    };

    if (x.relative != null) {
      out.start = new Date(now.getTime() + x.relative * 60000);
      out.start.setSeconds(0, 0);
      return out;
    }

    var day = resolveDate(x.date, x, now, true);
    if (x.recur && !day) {
      // sem data: começa hoje (ou amanhã se a hora já passou)
      day = midnight(now);
      if (x.recur.freq === 'WEEKLY' && x.recur.byday && x.recur.byday.length) {
        var best = null;
        x.recur.byday.forEach(function (w) { var c = nextWeekday(midnight(now), w, false); if (!best || c < best) best = c; });
        day = best;
      }
    }
    if (!day && x.time) day = midnight(now);

    if (day) {
      if (x.time) {
        out.start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), x.time.h, x.time.m);
        if (!hasDate && !x.recur && out.start <= now) out.start = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, x.time.h, x.time.m);
        if (!hasDate && x.recur && out.start <= now) {
          // recorrente sem data: começa na próxima ocorrência válida
          var guard = 0;
          while (out.start <= now && guard++ < 400) {
            var nd = addDays(midnight(out.start), 1);
            out.start = new Date(nd.getFullYear(), nd.getMonth(), nd.getDate(), x.time.h, x.time.m);
            if (x.recur.freq === 'WEEKLY' && x.recur.byday && x.recur.byday.indexOf(out.start.getDay()) < 0) { out.start = new Date(out.start.getTime()); continue; }
          }
        }
        if (x.endTime) {
          var e = new Date(out.start.getFullYear(), out.start.getMonth(), out.start.getDate(), x.endTime.h, x.endTime.m);
          if (e > out.start) out.durMin = Math.round((e - out.start) / 60000);
        }
      } else {
        out.start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
        out.allDay = true;
      }
    }
    if (out.recur && out.recur.freq === 'WEEKLY' && !out.recur.byday && out.start) out.recur.byday = [out.start.getDay()];
    if (out.recur && out.recur.freq === 'WEEKLY' && out.recur.byday && out.start && out.recur.byday.indexOf(out.start.getDay()) < 0) {
      // data cai fora dos dias pedidos: anda até o primeiro dia válido
      for (var i = 1; i < 8; i++) {
        var t = addDays(out.start, i);
        if (out.recur.byday.indexOf(t.getDay()) >= 0) {
          out.start = new Date(t.getFullYear(), t.getMonth(), t.getDate(), out.start.getHours(), out.start.getMinutes());
          break;
        }
      }
    }
    return out;
  }

  function resolveDate(dt, x, now, withTimeCheck) {
    var base = midnight(now);
    var d = dt.d;
    if (!d && dt.dayOfMonth) {
      d = new Date(base.getFullYear(), base.getMonth(), dt.dayOfMonth);
      if (d.getMonth() !== base.getMonth()) d = new Date(base.getFullYear(), base.getMonth() + 1, 0);
      var passed = d < base || (withTimeCheck && x.time && +d === +base && new Date(d.getFullYear(), d.getMonth(), d.getDate(), x.time.h, x.time.m) <= now);
      if (passed) {
        d = new Date(base.getFullYear(), base.getMonth() + 1, dt.dayOfMonth);
        if (d.getDate() !== dt.dayOfMonth) d = new Date(base.getFullYear(), base.getMonth() + 2, 0);
      }
    }
    if (!d && dt.wd != null) {
      var strict = dt.strictWd;
      d = nextWeekday(base, dt.wd, strict);
      if (!strict && +d === +base && withTimeCheck && x.time && new Date(d.getFullYear(), d.getMonth(), d.getDate(), x.time.h, x.time.m) <= now) d = addDays(d, 7);
      if (dt.proxSemana) {
        // "sexta da semana que vem": sexta da semana seguinte
        var sundayNext = addDays(base, 7 - base.getDay());
        d = addDays(sundayNext, dt.wd);
      }
    } else if (!d && dt.proxSemana) {
      d = addDays(base, 7);
    }
    if (!d && dt.proxMes) d = new Date(base.getFullYear(), base.getMonth() + 1, base.getDate());
    return d || null;
  }

  /* ---------- repetições ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dayDiff(a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000); }

  /* evento: {start: Date, durMin, allDay, recur, exdates:[ 'YYYY-MM-DD' ], until:'YYYY-MM-DD'}
     devolve [{date: Date (início), key: 'YYYY-MM-DD'}] entre from e to (datas inclusivas) */
  function occurrences(ev, from, to) {
    var s = ev.start, out = [];
    var sDay = midnight(s), f = midnight(from), t = midnight(to);
    var ex = ev.exdates || [];
    function push(day) {
      var k = ymd(day);
      if (ex.indexOf(k) >= 0) return;
      if (ev.until && k > ev.until) return;
      out.push({ date: new Date(day.getFullYear(), day.getMonth(), day.getDate(), s.getHours(), s.getMinutes()), key: k });
    }
    if (!ev.recur) {
      if (sDay >= f && sDay <= t) push(sDay);
      return out;
    }
    var rc = ev.recur, iv = Math.max(1, rc.interval || 1);
    var cur = f > sDay ? f : sDay;
    var sWeekStart = addDays(sDay, -sDay.getDay());
    var guard = 0;
    for (; cur <= t && guard < 800; cur = addDays(cur, 1), guard++) {
      var ok = false;
      if (rc.freq === 'DAILY') ok = dayDiff(sDay, cur) % iv === 0;
      else if (rc.freq === 'WEEKLY') {
        var by = rc.byday && rc.byday.length ? rc.byday : [sDay.getDay()];
        ok = by.indexOf(cur.getDay()) >= 0 && Math.floor(dayDiff(sWeekStart, cur) / 7) % iv === 0;
      } else if (rc.freq === 'MONTHLY') {
        var md = (cur.getFullYear() - sDay.getFullYear()) * 12 + cur.getMonth() - sDay.getMonth();
        ok = cur.getDate() === sDay.getDate() && md % iv === 0;
      } else if (rc.freq === 'YEARLY') {
        ok = cur.getMonth() === sDay.getMonth() && cur.getDate() === sDay.getDate() && (cur.getFullYear() - sDay.getFullYear()) % iv === 0;
      }
      if (ok) push(cur);
    }
    return out;
  }

  /* ---------- ICS / Google Agenda ---------- */
  var BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  function rrule(rc) {
    if (!rc) return '';
    var s = 'FREQ=' + rc.freq;
    if (rc.interval && rc.interval > 1) s += ';INTERVAL=' + rc.interval;
    if (rc.freq === 'WEEKLY' && rc.byday && rc.byday.length) s += ';BYDAY=' + rc.byday.map(function (i) { return BYDAY[i]; }).join(',');
    return s;
  }
  function icsLocal(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00'; }
  function icsDate(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }
  function esc(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) {
    var out = [], i = 0;
    while (line.length - i > 60) { out.push(line.slice(i, i + 60)); i += 60; }
    out.push(line.slice(i));
    return out.join('\r\n ');
  }
  function toICS(ev) {
    var s = ev.start, L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Agenda Chat//PT-BR//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT'];
    var n = new Date();
    L.push('UID:' + ev.id + '@agenda-chat');
    L.push('DTSTAMP:' + n.getUTCFullYear() + pad(n.getUTCMonth() + 1) + pad(n.getUTCDate()) + 'T' + pad(n.getUTCHours()) + pad(n.getUTCMinutes()) + pad(n.getUTCSeconds()) + 'Z');
    if (ev.allDay) {
      L.push('DTSTART;VALUE=DATE:' + icsDate(s));
      L.push('DTEND;VALUE=DATE:' + icsDate(addDays(s, 1)));
    } else {
      L.push('DTSTART:' + icsLocal(s));
      L.push('DTEND:' + icsLocal(new Date(s.getTime() + (ev.durMin || 60) * 60000)));
    }
    L.push('SUMMARY:' + esc(ev.title));
    if (ev.recur) L.push('RRULE:' + rrule(ev.recur));
    if (ev.remind != null && ev.remind >= 0) {
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(ev.title));
      L.push('TRIGGER:' + (ev.allDay ? '-PT0M' : '-PT' + ev.remind + 'M'));
      L.push('END:VALARM');
    }
    L.push('END:VEVENT', 'END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }
  function googleURL(ev) {
    var s = ev.start, dates;
    if (ev.allDay) dates = icsDate(s) + '/' + icsDate(addDays(s, 1));
    else dates = icsLocal(s) + '/' + icsLocal(new Date(s.getTime() + (ev.durMin || 60) * 60000));
    var u = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(ev.title) + '&dates=' + dates;
    if (ev.recur) u += '&recur=' + encodeURIComponent('RRULE:' + rrule(ev.recur));
    return u;
  }

  var api = { parse: parse, occurrences: occurrences, toICS: toICS, googleURL: googleURL, rrule: rrule, ymd: ymd, midnight: midnight, addDays: addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AgendaParser = api;
})(typeof window !== 'undefined' ? window : this);
