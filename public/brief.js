/* Logique partagée serveur + navigateur : statuts, avancement, brief Slack, export CSV.
   Les dates sont des chaînes "AAAA-MM-JJ" ; "today" est passé explicitement (fuseau Europe/Zurich côté serveur). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Suivi = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const pd = s => { const [a, b, c] = String(s).split('-').map(Number); return Date.UTC(a, b - 1, c); };
  const days = (s, today) => Math.round((pd(s) - pd(today)) / 864e5);
  const addDays = (today, n) => new Date(pd(today) + n * 864e5).toISOString().slice(0, 10);
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  const fd = s => { const d = new Date(pd(s)); return d.getUTCDate() + ' ' + MOIS[d.getUTCMonth()]; };
  const fdj = s => { const d = new Date(pd(s)); return JOURS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MOIS[d.getUTCMonth()]; };
  const SERVICES = [
    { id: 'planification', label: 'Service Planification' },
    { id: 'suivi', label: 'Service Suivi' },
    { id: 'demarches', label: 'Service Démarches' },
    { id: 'autre', label: 'Autre service' }
  ];
  function serviceLabels(p) {
    const ids = Array.isArray(p && p.services) ? p.services : [];
    return SERVICES.filter(s => ids.includes(s.id)).map(s => (s.id === 'autre' && p.serviceAutre) ? ('Autre : ' + p.serviceAutre) : s.label);
  }

  /* Même personne : nom complet, prénom, ou prénom raccourci (Thib et Thibaud). */
  function cleNom(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function prenomProche(a, b) {
    if (!a || !b || a === b) return a === b && !!a;
    const court = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    return court.length >= 4 && long.startsWith(court);
  }
  function memePersonne(a, b) {
    const x = cleNom(a).split(' ').filter(Boolean);
    const y = cleNom(b).split(' ').filter(Boolean);
    if (!x.length || !y.length) return false;
    if (x.join(' ') === y.join(' ')) return true;
    return prenomProche(x[0], y[0]);
  }
  /* Le projet concerne la personne si elle en est responsable ou membre. */
  function implique(p, nom) {
    return [p && p.resp].concat((p && p.membres) || []).some(x => memePersonne(x, nom));
  }

  /* Stats du classeur démarches, si le projet en porte un. */
  function binderLib() {
    if (typeof Demarches === 'object' && Demarches && Demarches.stats) return Demarches;
    if (typeof require === 'function') { try { return require('./demarches.js'); } catch (e) { return null; } }
    return null;
  }
  function binderStats(p) {
    const d = p && p.tableau && p.tableau.demarches;
    const lib = binderLib();
    if (!d || !lib) return null;
    const s = lib.stats(d);
    return s && s.cas ? s : null;
  }
  const progress = p => {
    const b = binderStats(p);
    if (b) return Math.round(100 * b.termines / b.cas);
    const e = p.etapes || [];
    return e.length ? Math.round(100 * e.filter(x => x.ok).length / e.length) : 0;
  };
  const nextStep = p => (p.etapes || []).filter(e => !e.ok).sort((a, b) => (a.d < b.d ? -1 : 1))[0];

  /* Statut calculé : jamais saisi à la main, pour qu'il reste juste.
     Un classeur démarches est « en cours » tant qu'un cas n'est pas terminé, même si ses jalons datés le sont. */
  function status(p, today) {
    const e = p.etapes || [];
    if (p.archive) return { label: 'Archivé', key: 'arch' };
    if (e.some(x => !x.ok && days(x.d, today) < 0) || (p.fin && days(p.fin, today) < 0)) return { label: 'En retard', key: 'late' };
    const b = binderStats(p);
    const n = nextStep(p);
    if (b) {
      if (b.termines === b.cas && (!e.length || e.every(x => x.ok))) return { label: 'Terminé', key: 'done' };
      if (n && days(n.d, today) <= 7) return { label: 'Échéance proche', key: 'soon' };
      return { label: 'En cours', key: 'run' };
    }
    if (e.length && e.every(x => x.ok)) return { label: 'Terminé', key: 'done' };
    if (n && days(n.d, today) <= 7) return { label: 'Échéance proche', key: 'soon' };
    if (!e.length) return { label: 'À cadrer', key: 'todo' };
    return { label: 'En cours', key: 'run' };
  }

  /* Brief quotidien au format Slack (mrkdwn). */
  function buildBrief(projects, today, opts) {
    opts = opts || {};
    const L = projects.filter(p => !p.archive);
    const all = L.flatMap(p => (p.etapes || []).map(e => Object.assign({}, e, { p })));
    const late = all.filter(e => !e.ok && days(e.d, today) < 0).sort((a, b) => (a.d < b.d ? -1 : 1));
    const due = all.filter(e => !e.ok && days(e.d, today) >= 0 && days(e.d, today) <= 7).sort((a, b) => (a.d < b.d ? -1 : 1));
    const doneRecently = all.filter(e => e.ok && e.doneAt && days(e.doneAt, today) >= -1 && days(e.doneAt, today) <= 0);
    const fins = L.filter(p => p.fin && days(p.fin, today) >= 0 && days(p.fin, today) <= 30).sort((a, b) => (a.fin < b.fin ? -1 : 1));
    const meet = L.flatMap(p => (p.reunions || []).filter(r => days(r.d, today) >= -1 && days(r.d, today) <= 0).map(r => Object.assign({}, r, { p })));
    const en = L.filter(p => ['run', 'soon', 'late', 'todo'].includes(status(p, today).key));
    const li = (a, f) => (a.length ? a.map(f).join('\n') : '• rien à signaler');
    const lines = [
      `*Suivi des projets · Pôle retraite* — ${fdj(today)}`,
      `${en.length} projet(s) en cours · ${late.length} étape(s) en retard · ${due.length} étape(s) dans les 7 jours`,
      '',
      ':warning: *En retard*', li(late, e => `• ${e.p.titre} : ${e.t} (prévu le ${fd(e.d)}, ${e.p.resp || '?'})`), '',
      ':calendar: *À venir dans les 7 jours*', li(due, e => `• ${fdj(e.d)} · ${e.p.titre} : ${e.t} (${e.p.resp || '?'})`), '',
      ':white_check_mark: *Terminé depuis hier*', li(doneRecently, e => `• ${e.p.titre} : ${e.t}`), '',
      ':triangular_flag_on_post: *Délais finaux sous 30 jours*', li(fins, p => `• ${p.titre} : ${fd(p.fin)} (${progress(p)} %)`), '',
      ':speech_balloon: *Réunions d\'hier et d\'aujourd\'hui*', li(meet, r => `• ${r.p.titre} : ${r.titre}${r.resume ? ' — ' + r.resume.split('\n')[0] : ''}`),
      '', '*Projets en cours*',
      li(en.sort((a, b) => ((a.fin || '9') < (b.fin || '9') ? -1 : 1)), p => {
        const n = nextStep(p);
        const b = binderStats(p);
        const extra = b ? `, ${b.termines}/${b.cas} cas (CDC ${b.stages[0]}, procédures ${b.stages[1]}, code ${b.stages[2]}, tests ${b.stages[3]}${b.reportes ? `, ${b.reportes} mis de côté` : ''})` : '';
        return `• ${p.titre} — ${status(p, today).label}, ${progress(p)} %${extra}, prochaine étape : ${n ? n.t + ' (' + fd(n.d) + ')' : 'aucune'}`;
      })
    ];
    if (opts.url) lines.push('', `<${opts.url}|Ouvrir le suivi>`);
    return lines.join('\n');
  }

  /* Synthèse d'un seul projet, classée par rapport à la date choisie. */
  function buildProjet(p, today) {
    const b = binderStats(p);
    const n = nextStep(p);
    const etapes = (p.etapes || []).slice().sort((a, c) => (a.d < c.d ? -1 : 1));
    const lines = [
      `Synthèse · ${p.titre} — ${fdj(today)}`,
      `Services : ${serviceLabels(p).join(', ') || '—'}`,
      `Responsable : ${p.resp || '—'} · membres : ${(p.membres || []).join(', ') || '—'}`,
      `Statut : ${status(p, today).label} · avancement ${progress(p)} %${p.fin ? ' · délai final ' + fd(p.fin) : ''}`,
      '',
      p.desc || '',
      '',
      'Étapes',
      etapes.length ? etapes.map(e => `• ${e.ok ? 'faite' : (days(e.d, today) < 0 ? 'en retard' : 'ouverte')} · ${e.t} · ${fd(e.d)}`).join('\n') : '• aucune',
      '',
      'Attendus',
      (p.attendus || []).length ? (p.attendus || []).map(a => `• ${a.ok ? 'livré' : 'ouvert'} · ${a.t}`).join('\n') : '• aucun'
    ];
    if (b) lines.push('', `Classeur : ${b.termines}/${b.cas} cas terminés · CDC ${b.stages[0]} · procédures ${b.stages[1]} · code ${b.stages[2]} · tests ${b.stages[3]} · ${b.reportes || 0} mis de côté`);
    lines.push('', `Prochaine étape : ${n ? n.t + ' (' + fd(n.d) + ')' : 'aucune'}`);
    lines.push(`Pièces jointes : ${(p.pj || []).map(f => f.n).join(', ') || 'aucune'}`);
    return lines.join('\n');
  }

  /* Compte-rendu : le récit garde ses lignes. Décisions et actions sont à part. */
  const MOIS_CR = { janvier: 1, janv: 1, fevrier: 2, fevr: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6, juillet: 7, juil: 7, aout: 8, septembre: 9, sept: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, dec: 12 };
  function sansAccent(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function isoJour(y, m, d) {
    const yy = Number(y), mm = Number(m), dd = Number(d);
    if (!yy || mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
    return String(yy).padStart(4, '0') + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  }
  function dateDansTexte(texte, repli) {
    const s = sansAccent(texte);
    let m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m) return m[0];
    m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
    if (m) return isoJour(m[3], m[2], m[1]);
    m = s.match(/\b(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})\b/);
    if (m && MOIS_CR[m[2]]) return isoJour(m[3], MOIS_CR[m[2]], m[1]);
    const base = /^\d{4}-\d{2}-\d{2}$/.test(String(repli || '')) ? repli : '';
    if (!base) return '';
    const an = Number(base.slice(0, 4));
    const mois = Number(base.slice(5, 7));
    const annee = mois >= 2 ? an + 1 : an;
    if (/a partir de janvier/.test(s)) return isoJour(annee, 1, 5);
    if (/apres le 15 janvier/.test(s)) return isoJour(annee, 1, 16);
    if (/\bfait\b/.test(s)) return base;
    return '';
  }
  function compteRendu(notes) {
    const lignes = [];
    const decisions = [];
    const actions = [];
    String(notes || '').split('\n').forEach(raw => {
      const s = raw.trim().replace(/\.$/, '');
      if (/^d[ée]cision\b/i.test(s)) decisions.push(s.replace(/^d[ée]cision\s*:?\s*/i, ''));
      else if (/^actions?\b/i.test(s)) actions.push(s.replace(/^actions?\s*:?\s*/i, ''));
      else lignes.push(raw.replace(/\s+$/, ''));
    });
    while (lignes.length && !lignes[0].trim()) lignes.shift();
    while (lignes.length && !lignes[lignes.length - 1].trim()) lignes.pop();
    return { lignes, decisions, actions };
  }
  function tachesDeCompteRendu(notes, dateReunion) {
    return compteRendu(notes).actions.map(a => {
      const fait = /\bfait\b/i.test(sansAccent(a));
      const d = dateDansTexte(a, dateReunion);
      if (!d) return null;
      return { t: a.slice(0, 300), d, ok: fait, doneAt: fait ? d : '' };
    }).filter(Boolean);
  }
  function summarize(notes) {
    const c = compteRendu(notes);
    const parts = [];
    const corps = c.lignes.join('\n').trim();
    if (corps) parts.push(corps);
    if (c.decisions.length) parts.push('Décisions\n' + c.decisions.map(d => '• ' + d).join('\n'));
    if (c.actions.length) parts.push('Actions\n' + c.actions.map(a => '• ' + a).join('\n'));
    return parts.join('\n\n');
  }

  /* Export CSV (séparateur ; pour Excel FR/CH, BOM UTF-8).
     Une ligne par étape, puis une ligne par cas si le projet est un classeur démarches. */
  function buildCSV(projects, today) {
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const yn = v => (v ? 'oui' : 'non');
    const rows = [['Projet', 'Services', 'Responsable', 'Membres', 'Statut', 'Avancement %', 'Délai final', 'Étape', 'Échéance étape', 'Étape faite', 'CDC', 'Procédures', 'Code', 'Tests', 'Suite']];
    const lib = binderLib();
    projects.forEach(p => {
      const base = [p.titre, serviceLabels(p).join(', '), p.resp, (p.membres || []).join(', '), status(p, today).label, progress(p), p.fin || ''];
      const e = (p.etapes || []).slice().sort((a, b) => (a.d < b.d ? -1 : 1));
      const push = (etape, echeance, fait, stages, suite) => rows.push(base.concat([etape, echeance, fait, stages[0], stages[1], stages[2], stages[3], suite || '']));
      if (!e.length) push('', '', '', ['', '', '', ''], '');
      e.forEach(x => push(x.t, x.d, x.ok ? 'oui' : 'non', ['', '', '', ''], ''));
      const d = p.tableau && p.tableau.demarches;
      if (d && lib) {
        const ix = lib.index(d.nodes);
        ix.leaves.forEach(n => {
          const c = lib.card(d.cards, n.id);
          const suite = (lib.SUITES || []).find(s => s.id && s.id === c.suite);
          push(lib.pathOf(ix, n.id, true), c.due || '', lib.leafStatus(c.st) === 2 ? 'oui' : 'non', c.st.map(yn), suite ? suite.label : '');
        });
      }
    });
    return '﻿' + rows.map(r => r.map(q).join(';')).join('\r\n');
  }

  /* Document de synthèse (PDF) : mêmes règles de date que le brief. */
  function synthesePole(projects, today) {
    const L = (projects || []).filter(p => !p.archive);
    const all = L.flatMap(p => (p.etapes || []).map(e => Object.assign({}, e, { p })));
    const late = all.filter(e => !e.ok && days(e.d, today) < 0).sort((a, b) => (a.d < b.d ? -1 : 1));
    const due = all.filter(e => !e.ok && days(e.d, today) >= 0 && days(e.d, today) <= 7).sort((a, b) => (a.d < b.d ? -1 : 1));
    const doneRecently = all.filter(e => e.ok && e.doneAt && days(e.doneAt, today) >= -1 && days(e.doneAt, today) <= 0);
    const fins = L.filter(p => p.fin && days(p.fin, today) >= 0 && days(p.fin, today) <= 30).sort((a, b) => (a.fin < b.fin ? -1 : 1));
    const meet = L.flatMap(p => (p.reunions || []).filter(r => r.d && days(r.d, today) >= -1 && days(r.d, today) <= 0).map(r => Object.assign({}, r, { p })));
    const en = L.filter(p => ['run', 'soon', 'late', 'todo'].includes(status(p, today).key));
    const blocs = [{ k: 'p', t: `${en.length} projet(s) en cours · ${late.length} étape(s) en retard · ${due.length} étape(s) dans les 7 jours` }];
    const section = (titre, rows) => {
      blocs.push({ k: 'h', t: titre });
      (rows.length ? rows : ['Rien à signaler.']).forEach(t => blocs.push({ k: 'li', t }));
    };
    section('En retard', late.map(e => `${e.p.titre} : ${e.t} (prévu le ${fd(e.d)}, ${e.p.resp || '?'})`));
    section('À venir dans les 7 jours', due.map(e => `${fdj(e.d)} · ${e.p.titre} : ${e.t} (${e.p.resp || '?'})`));
    section('Terminé depuis hier', doneRecently.map(e => `${e.p.titre} : ${e.t}`));
    section('Délais finaux sous 30 jours', fins.map(p => `${p.titre} : ${fd(p.fin)} (${progress(p)} %)`));
    section('Réunions d’hier et d’aujourd’hui', meet.map(r => `${r.p.titre} : ${r.titre}${r.resume ? ' — ' + r.resume.split('\n')[0] : ''}`));
    section('Projets en cours', en.sort((a, b) => ((a.fin || '9') < (b.fin || '9') ? -1 : 1)).map(p => {
      const n = nextStep(p);
      const b = binderStats(p);
      const extra = b ? `, ${b.termines}/${b.cas} cas (CDC ${b.stages[0]}, procédures ${b.stages[1]}, code ${b.stages[2]}, tests ${b.stages[3]}${b.reportes ? `, ${b.reportes} mis de côté` : ''})` : '';
      return `${p.titre} — ${status(p, today).label}, ${progress(p)} %${extra}, prochaine étape : ${n ? n.t + ' (' + fd(n.d) + ')' : 'aucune'}`;
    }));
    return { titre: 'Synthèse des projets', sousTitre: 'Pôle retraite · ' + fdj(today), blocs };
  }

  function syntheseProjet(p, today) {
    const b = binderStats(p);
    const n = nextStep(p);
    const etapes = (p.etapes || []).slice().sort((a, c) => (a.d < c.d ? -1 : 1));
    const blocs = [
      { k: 'p', t: `Services : ${serviceLabels(p).join(', ') || '—'}` },
      { k: 'p', t: `Responsable : ${p.resp || '—'} · membres : ${(p.membres || []).join(', ') || '—'}` },
      { k: 'p', t: `Statut : ${status(p, today).label} · avancement ${progress(p)} %${p.fin ? ' · délai final ' + fd(p.fin) : ''}` }
    ];
    if (p.desc) blocs.push({ k: 'p', t: p.desc });
    blocs.push({ k: 'h', t: 'Étapes' });
    (etapes.length ? etapes.map(e => `${e.ok ? 'Faite' : (days(e.d, today) < 0 ? 'En retard' : 'Ouverte')} · ${e.t} · ${fd(e.d)}`) : ['Aucune.']).forEach(t => blocs.push({ k: 'li', t }));
    blocs.push({ k: 'h', t: 'Attendus' });
    ((p.attendus || []).length ? p.attendus.map(a => `${a.ok ? 'Livré' : 'Ouvert'} · ${a.t}`) : ['Aucun.']).forEach(t => blocs.push({ k: 'li', t }));
    if (b) blocs.push({ k: 'p', t: `Classeur : ${b.termines}/${b.cas} cas terminés · CDC ${b.stages[0]} · procédures ${b.stages[1]} · code ${b.stages[2]} · tests ${b.stages[3]} · ${b.reportes || 0} mis de côté` });
    blocs.push({ k: 'p', t: `Prochaine étape : ${n ? n.t + ' (' + fd(n.d) + ')' : 'aucune'}` });
    blocs.push({ k: 'p', t: `Pièces jointes : ${(p.pj || []).map(f => f.n).join(', ') || 'aucune'}` });
    return { titre: p.titre || 'Projet', sousTitre: 'Synthèse au ' + fdj(today), blocs };
  }

  /* Lecture externe (Slack) : seulement l'agrégé. Pas les notes, pièces, liens ni accès. */
  function court(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }
  function syntheseLecture(projects, today) {
    const L = (projects || []).filter(p => p && !p.archive);
    const ligne = (p, e) => ({ projet: p.titre || 'Sans titre', tache: e.t || '', echeance: e.d || '', responsable: p.resp || '' });
    const all = L.flatMap(p => (p.etapes || []).filter(e => e && e.d).map(e => Object.assign(ligne(p, e), { ok: !!e.ok })));
    const tri = (a, b) => (a.echeance < b.echeance ? -1 : a.echeance > b.echeance ? 1 : 0);
    const sansOk = e => { const o = Object.assign({}, e); delete o.ok; return o; };
    const retards = all.filter(e => !e.ok && days(e.echeance, today) < 0).sort(tri).map(sansOk);
    const echeances7j = all.filter(e => !e.ok && days(e.echeance, today) >= 0 && days(e.echeance, today) <= 7).sort(tri).map(sansOk);
    const tachesOuvertes = all.filter(e => !e.ok).sort(tri).map(sansOk);
    const reunions = L.flatMap(p => (p.reunions || []).filter(r => r && r.d && days(r.d, today) >= -14 && days(r.d, today) <= 0).map(r => ({
      projet: p.titre || 'Sans titre',
      date: r.d,
      titre: r.titre || 'Réunion',
      extrait: court(String(r.resume || '').split('\n')[0], 240)
    }))).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 12);
    const en = L.filter(p => ['run', 'soon', 'late', 'todo'].includes(status(p, today).key));
    const projets = en.sort((a, b) => ((a.fin || '9') < (b.fin || '9') ? -1 : 1)).map(p => {
      const n = nextStep(p);
      const b = binderStats(p);
      const row = {
        titre: p.titre || 'Sans titre',
        statut: status(p, today).label,
        avancement: progress(p),
        responsable: p.resp || '',
        prochaine: n ? (n.t + ' (' + fd(n.d) + ')') : ''
      };
      if (p.fin) row.delaiFinal = p.fin;
      if (b) row.cas = b.termines + '/' + b.cas;
      return row;
    });
    return {
      date: today,
      resume: en.length + ' projet(s) en cours · ' + retards.length + ' étape(s) en retard · ' + echeances7j.length + ' étape(s) dans les 7 jours',
      projets, retards, echeances7j, tachesOuvertes, reunions
    };
  }
  function lectureTexte(doc) {
    const d = doc || {};
    const bloc = (titre, rows, fmt) => [titre].concat(rows && rows.length ? rows.map(fmt) : ['• Rien à signaler.']).concat(['']);
    return [
      'Synthèse des projets · Pôle retraite — ' + (d.date ? fdj(d.date) : ''),
      d.resume || '',
      ''
    ].concat(bloc('En retard', d.retards, e => '• ' + e.projet + ' : ' + e.tache + ' (prévu le ' + fd(e.echeance) + (e.responsable ? ', ' + e.responsable : '') + ')'))
      .concat(bloc('À venir dans les 7 jours', d.echeances7j, e => '• ' + fdj(e.echeance) + ' · ' + e.projet + ' : ' + e.tache + (e.responsable ? ' (' + e.responsable + ')' : '')))
      .concat(bloc('Tâches ouvertes', d.tachesOuvertes, e => '• ' + e.projet + ' : ' + e.tache + ' (' + fd(e.echeance) + ')'))
      .concat(bloc('Réunions des 14 derniers jours', d.reunions, r => '• ' + fd(r.date) + ' · ' + r.projet + ' : ' + r.titre + (r.extrait ? ' — ' + r.extrait : '')))
      .concat(bloc('Projets en cours', d.projets, p => '• ' + p.titre + ' — ' + p.statut + ', ' + p.avancement + ' %' + (p.cas ? ', ' + p.cas + ' cas' : '') + ', prochaine étape : ' + (p.prochaine || 'aucune')))
      .join('\n').replace(/\n$/, '');
  }

  return { days, addDays, fd, fdj, progress, nextStep, status, buildBrief, buildProjet, synthesePole, syntheseProjet, syntheseLecture, lectureTexte, summarize, compteRendu, tachesDeCompteRendu, buildCSV, binderStats, SERVICES, serviceLabels, memePersonne, implique };
});
