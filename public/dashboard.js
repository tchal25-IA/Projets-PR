/* Tableau de bord d'un projet : blocs réordonnables, et pour le classeur
   démarches les versions, les thèmes, les sous-thèmes et les cas. */
(function () {
  const Dem = () => window.Demarches;
  const UI = () => window.SUIVI_UI;
  let custom = false;
  let organise = false;
  let versionId = null;
  let root = 'all';
  let q = '';
  let closed = new Set();
  let closedKey = '';
  let noteId = null;
  let renId = null;
  let ask = null;
  let askDel = false;
  let pendingCustom = false;
  let suiteF = '';
  let scopeCards = {};
  let pendingSel = '';
  let focusQ = false;
  let qPos = 0;
  let lastPid = null;
  let crCaps = [];
  let crBrouillon = null;

  function esc(v) { return UI().esc(v); }
  function pid() { const p = UI().project(); return p ? p.id : ''; }

  function resetIfNeeded() {
    const id = pid();
    if (id === lastPid) return;
    lastPid = id;
    custom = pendingCustom;
    pendingCustom = false;
    organise = false;
    versionId = null;
    root = 'all';
    q = '';
    suiteF = '';
    askDel = false;
    closed = new Set();
    closedKey = '';
    noteId = null;
    renId = null;
    ask = null;
    crCaps = [];
    crBrouillon = null;
  }

  function materialize(p) {
    const D = Dem();
    if (!p.tableau || typeof p.tableau !== 'object') p.tableau = {};
    if (!Array.isArray(p.tableau.blocs) || !p.tableau.blocs.length) {
      p.tableau.blocs = D.blocsDefaut(!!p.tableau.demarches).map(b => Object.assign({}, b));
    }
  }

  function blocsOf(p) {
    if (p.tableau && Array.isArray(p.tableau.blocs) && p.tableau.blocs.length) return p.tableau.blocs;
    return Dem().blocsDefaut(!!(p.tableau && p.tableau.demarches));
  }

  function viewOf(p) {
    const dem = p.tableau && p.tableau.demarches;
    if (!dem) return null;
    if (!versionId) return { nodes: dem.nodes || [], cards: dem.cards || {}, readonly: false };
    const v = (dem.versions || []).find(x => x.id === versionId);
    if (!v) { versionId = null; return { nodes: dem.nodes || [], cards: dem.cards || {}, readonly: false }; }
    return { nodes: v.nodes || [], cards: v.cards || {}, readonly: true, version: v };
  }

  function inScope(ix, id, ignoreSuite) {
    const D = Dem();
    if (root !== 'all' && D.rootOf(ix, id) !== root) return false;
    const query = q.trim().toLowerCase();
    if (query && !D.pathOf(ix, id, true).toLowerCase().includes(query)) return false;
    if (!ignoreSuite && suiteF && D.card(scopeCards, id).suite !== suiteF) return false;
    return true;
  }

  function syncClosed(ix, cards) {
    const key = pid() + '|' + (versionId || '') + '|' + root;
    if (key === closedKey) return;
    closedKey = key;
    closed = new Set();
    const D = Dem();
    ix.nodes.forEach(n => {
      if (!ix.C[n.id]) return;
      const L = D.leavesOf(ix, n.id);
      if (!L.length) return;
      const allDone = L.every(id => D.leafStatus(D.card(cards, id).st) === 2);
      if (allDone || D.depth(ix, n.id) >= 1) closed.add(n.id);
    });
  }

  function bar(r) {
    const o = r.cas ? r.termines / r.cas * 100 : 0;
    const w = r.cas ? r.enCours / r.cas * 100 : 0;
    const l = r.cas ? (r.reportes || 0) / r.cas * 100 : 0;
    return `<span class="db-bar" title="${r.termines} terminés, ${r.enCours} en cours, ${r.reportes || 0} mis de côté"><i class="ok" style="width:${o}%"></i><i class="wip" style="width:${w}%"></i><i class="later" style="width:${l}%"></i></span>`;
  }

  function pill(st, suite) {
    const D = Dem();
    const s = D.leafStatus(st);
    if (s === 2) return '<span class="pill s-done">Terminé</span>';
    const meta = D.SUITES.find(x => x.id === suite);
    if (meta && meta.id) return `<span class="pill s-soon">${esc(meta.label)}</span>`;
    const cls = s === 1 ? 's-run' : 's-todo';
    const lab = s === 1 ? 'En cours' : 'À faire';
    return `<span class="pill ${cls}">${lab}</span>`;
  }

  function suiteSelect(id, suite, readonly) {
    const opts = Dem().SUITES.map(s => `<option value="${esc(s.id)}" ${suite === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('');
    return `<select class="db-suite" data-suite="${esc(id)}" aria-label="Suite de ce cas" ${readonly ? 'disabled' : ''}>${opts}</select>`;
  }

  function togs(id, st, readonly, group) {
    return Dem().STAGES.map((s, i) => `<button type="button" class="tog" aria-pressed="${st && st[i] ? 'true' : 'false'}" aria-label="${esc(s.long)}" title="${esc(group ? 'Cocher ou décocher « ' + s.long + ' » pour tout le groupe' : s.long)}" data-d="${group ? 'gstage' : 'stage'}" data-id="${esc(id)}" data-s="${i}" ${readonly ? 'disabled' : ''}>${esc(s.court)}</button>`).join('');
  }

  function blocHead(b) {
    const title = custom
      ? `<input data-bt="${esc(b.id)}" value="${esc(b.titre)}" aria-label="Titre du bloc">`
      : esc(b.titre);
    const acts = custom ? `<span class="db-acts"><button type="button" class="btn sm" data-d="bloc-up" data-id="${esc(b.id)}" aria-label="Monter le bloc">Monter</button><button type="button" class="btn sm" data-d="bloc-down" data-id="${esc(b.id)}" aria-label="Descendre le bloc">Descendre</button><button type="button" class="btn sm" data-d="bloc-hide" data-id="${esc(b.id)}">Masquer</button>${b.type === 'texte' || b.type === 'liste' ? `<button type="button" class="btn sm danger" data-d="bloc-del" data-id="${esc(b.id)}">Retirer</button>` : ''}</span>` : '';
    return `<h2>${title}${acts}</h2>`;
  }

  function casHtml(ix, node, cards, readonly) {
    const D = Dem();
    const c = D.card(cards, node.id);
    const late = c.due && D.leafStatus(c.st) !== 2 && c.due < UI().today();
    const pages = node.n > 0 ? `<small class="np"> · ${node.n} p.</small>` : '';
    const openAdj = (c.adj || []).map((a, i) => ({ a, i })).filter(x => !x.a.d);
    const tags = openAdj.map(({ a, i }) => `<span class="tag ${a.k === 'q' ? 'q' : ''}">${esc(D.KINDS[a.k] || 'Ajustement')} · ${esc(a.t)}</span>${readonly ? '' : `<button type="button" class="x" data-d="adj-tog" data-id="${esc(node.id)}" data-i="${i}" aria-label="Marquer comme fait">×</button>`}`).join(' ');
    const name = renId === node.id
      ? `<input id="db-ren" data-ren="${esc(node.id)}" value="${esc(node.name)}" aria-label="Nom">`
      : esc(node.name);
    let org = '';
    if (organise && !readonly) {
      const sure = ask && ask.t === 'node' && ask.id === node.id;
      org = `<div class="db-org">${sure
        ? `<button type="button" class="btn sm danger" data-d="del-yes" data-id="${esc(node.id)}">Confirmer la suppression</button><button type="button" class="btn sm" data-d="ask-no">Annuler</button>`
        : `<button type="button" class="btn sm" data-d="ren" data-id="${esc(node.id)}">Renommer</button><button type="button" class="btn sm" data-d="move" data-id="${esc(node.id)}" data-dir="-1" aria-label="Monter">Monter</button><button type="button" class="btn sm" data-d="move" data-id="${esc(node.id)}" data-dir="1" aria-label="Descendre">Descendre</button><button type="button" class="btn sm danger" data-d="del" data-id="${esc(node.id)}">Supprimer</button>`}
        <label class="np">Pages <input class="db-num" type="number" min="0" max="999" data-pages="${esc(node.id)}" value="${node.n != null ? node.n : ''}" aria-label="Nombre de pages"></label>
        <label class="np">Échéance <input type="date" data-due="${esc(node.id)}" value="${esc(c.due || '')}" aria-label="Échéance"></label>
        </div>`;
    }
    const note = noteId === node.id && !readonly
      ? `<textarea class="db-note" data-note="${esc(node.id)}" aria-label="Note">${esc(c.note || '')}</textarea>`
      : (c.note ? `<div class="np">${esc(c.note)}</div>` : '');
    const noteBtn = !readonly && noteId !== node.id ? `<button type="button" class="btn sm" data-d="note" data-id="${esc(node.id)}">Note</button>` : '';
    const latePill = late && !c.suite ? ' <span class="pill s-late">Retard</span>' : '';
    return `<div class="db-cas"><div><div class="db-nm">${name}${pages}${latePill}</div>${note}${tags ? `<div class="db-tags">${tags}</div>` : ''}${org}</div><div class="db-side">${suiteSelect(node.id, c.suite, readonly)}<div class="togs">${togs(node.id, c.st, readonly, false)}</div>${pill(c.st, c.suite)}${noteBtn}</div></div>`;
  }

  function groupHtml(ix, node, cards, readonly, depth) {
    const D = Dem();
    if (!ix.C[node.id] && !node.theme) {
      if (!inScope(ix, node.id)) return '';
      return casHtml(ix, node, cards, readonly);
    }
    const ids = D.leavesOf(ix, node.id).filter(id => inScope(ix, id));
    if ((q.trim() || suiteF) && !ids.length) return '';
    const r = D.rollup(cards, D.leavesOf(ix, node.id).filter(id => inScope(ix, id)));
    const isClosed = !q.trim() && !suiteF && closed.has(node.id);
    const kids = (ix.C[node.id] || []).map(ch => groupHtml(ix, ch, cards, readonly, depth + 1)).join('');
    const pc = r.cas ? Math.round(100 * r.termines / r.cas) : 0;
    const name = renId === node.id
      ? `<input id="db-ren" data-ren="${esc(node.id)}" value="${esc(node.name)}" aria-label="Nom">`
      : esc(node.name);
    let org = '';
    if (organise && !readonly) {
      const sure = ask && ask.t === 'node' && ask.id === node.id;
      org = sure
        ? `<button type="button" class="btn sm danger" data-d="del-yes" data-id="${esc(node.id)}">Confirmer</button><button type="button" class="btn sm" data-d="ask-no">Annuler</button>`
        : `<button type="button" class="btn sm" data-d="add" data-id="${esc(node.id)}" data-kind="theme">+ Sous-thème</button><button type="button" class="btn sm" data-d="add" data-id="${esc(node.id)}" data-kind="cas">+ Cas</button><button type="button" class="btn sm" data-d="ren" data-id="${esc(node.id)}">Renommer</button><button type="button" class="btn sm" data-d="move" data-id="${esc(node.id)}" data-dir="-1">Monter</button><button type="button" class="btn sm" data-d="move" data-id="${esc(node.id)}" data-dir="1">Descendre</button><button type="button" class="btn sm danger" data-d="del" data-id="${esc(node.id)}">Supprimer</button>`;
    }
    const stageBtns = !readonly && r.cas ? `<span class="togs">${togs(node.id, null, false, true)}</span>` : '';
    return `<details class="db-grp d${Math.min(depth, 2)}" ${isClosed ? '' : 'open'}><summary data-d="tree" data-id="${esc(node.id)}"><span class="db-sum"><span class="db-chev" aria-hidden="true"></span><span class="db-nm">${name} <small class="np">${r.cas} cas</small></span>${stageBtns}${bar(r)}<span class="db-pc">${r.termines}/${r.cas} · ${pc} %</span></span></summary><div class="db-kids">${org}${kids || '<p class="empty">Aucun cas dans ce groupe.</p>'}</div></details>`;
  }

  function toolsHtml(ix, cards) {
    const D = Dem();
    const roots = ix.C[''] || [];
    const btns = [`<button type="button" data-d="root" data-id="all" aria-pressed="${root === 'all' ? 'true' : 'false'}">Tous</button>`].concat(roots.map(r => {
      const L = D.leavesOf(ix, r.id);
      const roll = D.rollup(cards, L);
      const pc = roll.cas ? Math.round(100 * roll.termines / roll.cas) : 0;
      return `<button type="button" data-d="root" data-id="${esc(r.id)}" aria-pressed="${root === r.id ? 'true' : 'false'}">${esc(r.name)} <small>${roll.cas ? pc + ' %' : 'vide'}</small></button>`;
    })).join('');
    const suites = D.SUITES.filter(s => s.id).map(s => `<button type="button" data-d="suite" data-id="${esc(s.id)}" aria-pressed="${suiteF === s.id ? 'true' : 'false'}">${esc(s.label)}</button>`).join('');
    return `<div class="db-tools"><input id="db-q" type="search" placeholder="Thème, sous-thème ou cas" value="${esc(q)}" aria-label="Recherche"><div class="roots" role="group" aria-label="Classeur">${btns}</div><div class="roots" role="group" aria-label="Suite des cas"><button type="button" data-d="suite" data-id="" aria-pressed="${suiteF ? 'false' : 'true'}">Toutes les suites</button>${suites}</div></div>`;
  }

  let viewCards = null;

  function synthese(p, view) {
    const ui = UI();
    const S = ui.S;
    const D = Dem();
    let body = '';
    if (view) {
      const full = D.stats({ nodes: view.nodes, cards: view.cards });
      const sub = (root !== 'all' || q.trim()) ? D.stats({ nodes: view.nodes, cards: view.cards }, { root, q }) : null;
      body += `<div class="kpis"><div class="kpi"><b>${full.cas}</b><span>cas</span></div><div class="kpi"><b>${full.termines}</b><span>terminés</span></div><div class="kpi"><b>${full.enCours}</b><span>en cours</span></div><div class="kpi"><b>${full.aFaire}</b><span>à faire</span></div><div class="kpi"><b>${full.reportes || 0}</b><span>mis de côté</span></div><div class="kpi"><b>${full.ajustementsOuverts}</b><span>ajustements ouverts</span></div></div>`;
      body += `<div class="stages">${D.STAGES.map((s, i) => {
        const d = full.stages[i];
        const pc = full.cas ? Math.round(100 * d / full.cas) : 0;
        return `<div class="stage"><span class="kick">${esc(s.court)}</span><b>${d}<small> / ${full.cas}</small></b><span class="sub">${esc(s.long)}</span><div class="mini"><i style="width:${pc}%"></i></div></div>`;
      }).join('')}</div>`;
      if (sub) body += `<p class="note">Filtre en cours : ${sub.termines} / ${sub.cas} cas affichés. La synthèse ci-dessus reste celle de l’ensemble.</p>`;
      const late = D.retard({ nodes: view.nodes, cards: view.cards }, ui.today());
      if (late) body += `<p class="note" style="color:var(--late)">${late} cas avec une échéance dépassée.</p>`;
    } else {
      const e = p.etapes || [];
      const done = e.filter(x => x.ok).length;
      const late = e.filter(x => !x.ok && S.days(x.d, ui.today()) < 0).length;
      const n = S.nextStep(p);
      body += `<div class="kpis"><div class="kpi gold"><b>${S.progress(p)}<small> %</small></b><span>d’avancement</span></div><div class="kpi"><b>${done}<small> / ${e.length}</small></b><span>étapes faites</span></div><div class="kpi ${late ? 'late' : ''}"><b>${late}</b><span>étapes en retard</span></div><div class="kpi"><b>${p.fin ? esc(S.fd(p.fin)) : '—'}</b><span>délai final</span></div></div>`;
      body += `<p class="note">Prochaine étape : ${n ? esc(n.t) + ' (' + esc(S.fd(n.d)) + ')' : 'aucune'}.</p>`;
    }
    const on = new Set(p.services || []);
    const boxes = S.SERVICES.map(s => `<label><input type="checkbox" data-svc-pick="${s.id}" ${on.has(s.id) ? 'checked' : ''}> ${esc(s.label)}</label>`).join('');
    const autre = on.has('autre') ? `<input id="db-saut" type="text" maxlength="80" value="${esc(p.serviceAutre || '')}" placeholder="Préciser l’autre service" aria-label="Préciser l’autre service">` : '';
    body += `<div style="margin-top:14px"><label class="f">Services concernés</label><div class="chips">${boxes}</div>${autre}</div>`;
    body += `<div class="two" style="margin-top:14px"><div><label class="f" for="db-resp">Responsable</label><input id="db-resp" type="text" value="${esc(p.resp || '')}"></div><div><label class="f" for="db-fin">Délai final</label><input id="db-fin" type="date" value="${esc(p.fin || '')}"></div><div><label class="f" for="db-mem">Membres (séparés par des virgules)</label><input id="db-mem" type="text" value="${esc((p.membres || []).join(', '))}"></div></div><div style="margin-top:12px"><label class="f" for="db-desc">Description et objectif</label><textarea id="db-desc">${esc(p.desc || '')}</textarea></div>`;
    return body;
  }

  function versions(p, view) {
    const D = Dem();
    const dem = p.tableau.demarches;
    const ui = UI();
    const rows = [];
    const cur = D.stats(dem);
    rows.push(`<tr class="${view.readonly ? '' : 'vcur'}"><td><b>Version courante</b></td><td>${esc(ui.fdl(ui.today(), { day: 'numeric', month: 'short', year: 'numeric' }))}</td><td>Édition en cours</td><td class="c">${cur.termines} / ${cur.cas}</td><td class="c">${cur.stages[0]}</td><td class="c">${cur.stages[1]}</td><td class="c">${cur.stages[2]}</td><td class="c">${cur.stages[3]}</td><td>${view.readonly ? '<button type="button" class="btn sm" data-d="ver-courante">Revenir à l’édition</button>' : '<span class="pill s-run">En édition</span>'}</td></tr>`);
    (dem.versions || []).forEach(v => {
      const s = D.stats({ nodes: v.nodes, cards: v.cards });
      const on = view.version && view.version.id === v.id;
      const sureDel = ask && ask.t === 'version' && ask.id === v.id;
      const sureRes = ask && ask.t === 'restore' && ask.id === v.id;
      let act = '';
      if (sureDel) act = `<button type="button" class="btn sm danger" data-d="ver-del-yes" data-id="${esc(v.id)}">Confirmer</button> <button type="button" class="btn sm" data-d="ask-no">Annuler</button>`;
      else if (sureRes) act = `<button type="button" class="btn sm mar" data-d="ver-restore-yes" data-id="${esc(v.id)}">Remplacer la version courante</button> <button type="button" class="btn sm" data-d="ask-no">Annuler</button>`;
      else act = `${on ? '<span class="pill s-soon">Consultée</span> ' : ''}<button type="button" class="btn sm" data-d="ver-voir" data-id="${esc(v.id)}">${on ? 'Actualiser la vue' : 'Consulter'}</button> <button type="button" class="btn sm" data-d="ver-restore" data-id="${esc(v.id)}">Reprendre</button> <button type="button" class="btn sm danger" data-d="ver-del" data-id="${esc(v.id)}">Retirer</button>`;
      rows.push(`<tr class="${on ? 'vcur' : ''}"><td><b>${esc(v.label)}</b></td><td>${v.date ? esc(ui.fdl(v.date, { day: 'numeric', month: 'short', year: 'numeric' })) : '—'}</td><td>${esc(v.note || '')}</td><td class="c">${s.termines} / ${s.cas}</td><td class="c">${s.stages[0]}</td><td class="c">${s.stages[1]}</td><td class="c">${s.stages[2]}</td><td class="c">${s.stages[3]}</td><td>${act}</td></tr>`);
    });
    let diff = '';
    const last = (dem.versions || [])[dem.versions.length - 1];
    if (last && !view.readonly) {
      const d = D.diffDem(last, dem);
      const ix = D.index(dem.nodes);
      const nom = id => esc(D.pathOf(ix, id, true) || id);
      const line = (arr, label) => arr.length ? `<div>${label} : ${arr.slice(0, 6).map(nom).join(', ')}${arr.length > 6 ? ' et ' + (arr.length - 6) + ' autre(s)' : ''}.</div>` : '';
      const any = d.avances.length + d.reculs.length + d.ajouts.length + d.retraits.length;
      diff = `<div class="diff"><b>Depuis « ${esc(last.label)} ».</b> ${any ? '' : 'Aucun écart sur les cas.'}${line(d.avances, 'Ont avancé')}${line(d.reculs, 'Ont reculé')}${line(d.ajouts, 'Ajoutés')}${line(d.retraits, 'Retirés')}</div>`;
    }
    return `<div class="scroll"><table><thead><tr><th>Version</th><th>Date</th><th>Note</th><th class="c">Terminés</th><th class="c">CDC</th><th class="c">Proc.</th><th class="c">Code</th><th class="c">Tests</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>${diff}<div class="db-row"><button type="button" class="btn mar" data-d="ver-new" ${view.readonly ? 'disabled' : ''}>Enregistrer la version courante</button><p class="note">Une version figée conserve l’arborescence et les cases. La reprise du 7 décembre 2026 est la version « Reprise 1 ».</p></div>`;
  }

  function themes(view) {
    const D = Dem();
    const ix = D.index(view.nodes);
    const roots = (ix.C[''] || []).filter(r => root === 'all' || r.id === root);
    const sections = roots.map(r => {
      const kids = ix.C[r.id] || [];
      const body = kids.map(k => themeRows(ix, k, 0, view.cards)).join('');
      if (!body) return `<h3 class="db-h3">${esc(r.name)}</h3><p class="empty">Aucun cas${q.trim() ? ' pour cette recherche' : ''}.</p>`;
      return `<h3 class="db-h3">${esc(r.name)}</h3><div class="scroll"><table><thead><tr><th>Thème / sous-thème</th><th class="c">Cas</th>${D.STAGES.map(s => `<th class="c">${esc(s.court)}</th>`).join('')}<th class="c">Terminés</th></tr></thead><tbody>${body}</tbody></table></div>`;
    }).join('');
    return sections || '<p class="empty">Aucun thème.</p>';
  }

  function themeRows(ix, node, depth, cards) {
    const D = Dem();
    const leaf = !ix.C[node.id] && !node.theme;
    if (leaf) {
      if (!inScope(ix, node.id)) return '';
      return themeRow(node, [node.id], depth, cards);
    }
    const ids = D.leavesOf(ix, node.id).filter(id => inScope(ix, id));
    if (!ids.length) return '';
    let html = themeRow(node, ids, depth, cards);
    (ix.C[node.id] || []).forEach(ch => { html += themeRows(ix, ch, depth + 1, cards); });
    return html;
  }

  function themeRow(node, ids, depth, cards) {
    const r = Dem().rollup(cards, ids);
    const pad = 12 + depth * 18;
    const weight = depth === 0 ? 'font-weight:700;background:var(--bleu2)' : '';
    const cell = (done) => `<td class="c"><b>${done}</b> / ${r.cas}<div class="mini"><i style="width:${r.cas ? done / r.cas * 100 : 0}%"></i></div></td>`;
    return `<tr style="${weight}"><td style="padding-left:${pad}px">${esc(node.name)}</td><td class="c">${r.cas}</td>${r.stages.map(cell).join('')}<td class="c"><b>${r.termines}</b> / ${r.cas}</td></tr>`;
  }

  function arbre(view) {
    const D = Dem();
    const ix = D.index(view.nodes);
    viewCards = view.cards;
    syncClosed(ix, view.cards);
    const roots = (ix.C[''] || []).filter(r => root === 'all' || r.id === root);
    const body = roots.map(r => groupHtml(ix, r, view.cards, view.readonly, 0)).join('');
    const orgBtn = view.readonly ? '' : `<button type="button" class="btn sm ${organise ? 'mar' : ''}" data-d="organise">${organise ? 'Terminer l’organisation' : 'Organiser les thèmes'}</button>`;
    const addRoot = organise && !view.readonly ? `<button type="button" class="btn sm" data-d="add" data-id="" data-kind="theme">Ajouter un classeur</button>` : '';
    return `<div class="db-row">${orgBtn}<button type="button" class="btn sm" data-d="exp">Tout déplier</button><button type="button" class="btn sm" data-d="col">Tout replier</button>${addRoot}<span class="note">CDC : cahier des charges · Proc. : procédures · une case est terminée lorsque les quatre étapes sont cochées. La liste « Suite » met un cas de côté sans effacer ses coches : pour plus tard, en pause, en attente ou écarté.</span></div>${body || '<p class="empty">Rien à afficher pour ce filtre.</p>'}`;
  }

  function reste(view) {
    const D = Dem();
    const ix = D.index(view.nodes);
    const ids = ix.leaves.map(n => n.id).filter(id => {
      if (!inScope(ix, id)) return false;
      const c = D.card(view.cards, id);
      if (D.leafStatus(c.st) === 2) return false;
      if (!suiteF && c.suite) return false;
      return true;
    });
    const aside = ix.leaves.filter(n => {
      const c = D.card(view.cards, n.id);
      return c.suite && D.leafStatus(c.st) !== 2 && inScope(ix, n.id, true);
    }).length;
    if (!ids.length) return `<p class="empty">${aside && !suiteF ? aside + ' cas sont mis de côté. Choisissez « Pour plus tard », « En pause », « En attente » ou « Écarté » dans les filtres pour les revoir.' : 'Tous les cas de cet affichage sont terminés.'}</p>`;
    const note = aside && !suiteF ? ` ${aside} autre(s) cas sont mis de côté.` : '';
    return `<p class="note">${ids.length} cas encore ouverts.${note} Les cases se mettent à jour aussi ici.</p>` + ids.map(id => {
      const path = D.pathOf(ix, id, true);
      return `<div class="db-path">${esc(path)}</div>` + casHtml(ix, ix.M[id], view.cards, view.readonly);
    }).join('');
  }

  function ajustements(p, view) {
    const D = Dem();
    const ix = D.index(view.nodes);
    const ids = ix.leaves.map(n => n.id).filter(id => inScope(ix, id));
    let n = 0;
    let html = '';
    ids.forEach(id => {
      const items = D.card(view.cards, id).adj.map((a, i) => ({ a, i })).filter(x => !x.a.d);
      if (!items.length) return;
      n += items.length;
      html += `<div class="db-cas"><div><div class="db-nm">${esc(D.pathOf(ix, id, true))}</div><div class="db-tags">${items.map(({ a, i }) => `<span class="tag ${a.k === 'q' ? 'q' : ''}">${esc(D.KINDS[a.k] || '')}</span> <span>${esc(a.t)}</span> ${view.readonly ? '' : `<button type="button" class="btn sm" data-d="adj-tog" data-id="${esc(id)}" data-i="${i}">Fait</button>`}`).join('<br>')}</div></div></div>`;
    });
    let form = '';
    if (!view.readonly) {
      const opts = ids.map(id => `<option value="${esc(id)}">${esc(D.pathOf(ix, id, true))}</option>`).join('');
      form = `<div class="add db-add"><select id="adj-cas" aria-label="Cas">${opts}</select><select id="adj-k" aria-label="Type">${Object.keys(D.KINDS).map(k => `<option value="${k}">${esc(D.KINDS[k])}</option>`).join('')}</select><input id="adj-t" type="text" placeholder="Décrire l’ajustement, la demande ou la question" aria-label="Texte"><button type="button" class="btn mar" data-d="adj-add">Ajouter</button></div>`;
    }
    return form + (html || '<p class="empty">Aucun ajustement ouvert.</p>') + (n ? `<p class="note">${n} élément(s) ouvert(s).</p>` : '');
  }

  function attendus(p) {
    const list = p.attendus || [];
    const rows = list.map((a, i) => `<div class="chk ${a.ok ? 'done' : ''}"><input type="checkbox" data-att="${i}" ${a.ok ? 'checked' : ''} aria-label="Livré"><span>${esc(a.t)}</span><span></span><button type="button" class="x" data-d="att-del" data-i="${i}" aria-label="Supprimer">×</button></div>`).join('');
    return (rows || '<p class="empty">Aucun livrable défini.</p>') + `<div class="add" style="grid-template-columns:minmax(0,1fr) auto"><input id="att-new" type="text" placeholder="Nouveau livrable attendu" aria-label="Nouveau livrable"><button type="button" class="btn" data-d="att-add">Ajouter</button></div>`;
  }

  function etapes(p) {
    const ui = UI();
    const S = ui.S;
    const rows = (p.etapes || []).slice().sort((a, b) => (a.d < b.d ? -1 : 1)).map(e => {
      const n = S.days(e.d, ui.today());
      return `<div class="chk ${e.ok ? 'done' : ''}"><input type="checkbox" data-et="${esc(e.id)}" ${e.ok ? 'checked' : ''} aria-label="Étape faite"><span>${esc(e.t)}</span><time class="${!e.ok && n < 0 ? 'late' : ''}">${esc(S.fd(e.d))} · ${n === 0 ? "aujourd'hui" : n > 0 ? 'dans ' + n + ' j' : 'il y a ' + (-n) + ' j'}</time><button type="button" class="x" data-d="et-del" data-id="${esc(e.id)}" aria-label="Supprimer">×</button></div>`;
    }).join('');
    return (rows || '<p class="empty">Aucune étape.</p>') + `<div class="add"><input id="et-new" type="text" placeholder="Nouvelle étape" aria-label="Nouvelle étape"><input id="et-date" type="date" value="${esc(S.addDays(ui.today(), 14))}" aria-label="Date de l'étape"><button type="button" class="btn" data-d="et-add">Ajouter</button></div>`;
  }

  function lireBrouillon() {
    const ti = document.getElementById('cr-ti');
    if (!ti) return;
    crBrouillon = {
      titre: ti.value,
      date: (document.getElementById('cr-da') || {}).value || '',
      part: (document.getElementById('cr-pa') || {}).value || '',
      notes: (document.getElementById('cr-no') || {}).value || ''
    };
  }
  function reunions(p) {
    const ui = UI();
    const me = ui.me() || {};
    const brouillon = crBrouillon || { titre: 'Compte-rendu', date: ui.today(), part: me.name || '', notes: '' };
    const rows = (p.reunions || []).slice().sort((a, b) => (a.d < b.d ? 1 : -1)).map(r => `<div class="meet"><header><span>${esc(r.titre)}</span><span class="np">${r.d ? esc(ui.fdl(r.d, { day: 'numeric', month: 'long', year: 'numeric' })) : ''} · ${esc(r.part || '')}</span></header>${ui.reunionCorps(r, p.id)}</div>`).join('');
    const pret = crCaps.length ? `<p class="note">${crCaps.length} capture(s) prête(s) : ${crCaps.map(c => esc(c.n)).join(', ')}</p>` : '';
    const form = me.role === 'invite' ? '' : `<form class="meet" id="cr-form">
      <h3 style="font-size:18px;margin:0">Ajouter des captures</h3>
      <div class="two"><div><label class="f" for="cr-ti">Titre</label><input id="cr-ti" type="text" value="${esc(brouillon.titre)}"></div><div><label class="f" for="cr-da">Date</label><input id="cr-da" type="date" value="${esc(brouillon.date)}"></div><div><label class="f" for="cr-pa">Participants</label><input id="cr-pa" type="text" value="${esc(brouillon.part)}"></div></div>
      <label class="drop" for="cr-fi">Captures d'écran du compte-rendu, PNG ou JPEG<input id="cr-fi" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden></label>
      ${pret}
      <label class="f" for="cr-no">Texte du compte-rendu. Une ligne « Décision : … ». Une ligne « Action Prénom : … », avec une date, devient une tâche.</label>
      <textarea id="cr-no">${esc(brouillon.notes)}</textarea>
      <button type="button" class="btn mar" data-d="cr-save">Enregistrer la synthèse et les tâches</button>
      <p class="note">Les captures restent sur la réunion. Le site ne lit pas le texte d'une image : collez le compte-rendu ici, ou envoyez les captures dans la conversation pour que la synthèse et les tâches soient rédigées.</p>
    </form>`;
    return (rows || '<p class="empty">Aucune réunion enregistrée.</p>') + form;
  }

  function texte(b) {
    return `<textarea data-texte="${esc(b.id)}" aria-label="${esc(b.titre)}">${esc(b.corps || '')}</textarea>`;
  }

  function liste(b) {
    const cols = b.colonnes || ['Fait'];
    const head = cols.map((c, i) => `<th class="c">${custom ? `<input class="db-col" data-col="${esc(b.id)}" data-i="${i}" value="${esc(c)}" aria-label="Nom de la colonne">` : esc(c)}${custom && cols.length > 1 ? `<button type="button" class="x" data-d="col-del" data-id="${esc(b.id)}" data-i="${i}" aria-label="Retirer la colonne">×</button>` : ''}</th>`).join('');
    const rows = (b.lignes || []).map((l, li) => `<tr><td><input data-ln="${esc(b.id)}" data-i="${li}" value="${esc(l.t)}" aria-label="Libellé"></td>${cols.map((_, s) => `<td class="c"><button type="button" class="tog" data-d="lstog" data-id="${esc(b.id)}" data-li="${li}" data-s="${s}" aria-pressed="${l.st && l.st[s] ? 'true' : 'false'}" aria-label="${esc(cols[s])}">${l.st && l.st[s] ? 'Oui' : ''}</button></td>`).join('')}<td><button type="button" class="x" data-d="ln-del" data-id="${esc(b.id)}" data-i="${li}" aria-label="Supprimer la ligne">×</button></td></tr>`).join('');
    const addCol = custom && cols.length < 6 ? `<button type="button" class="btn sm" data-d="col-add" data-id="${esc(b.id)}">Ajouter une colonne</button>` : '';
    return `<div class="db-row">${addCol}</div><div class="scroll"><table><thead><tr><th>Élément</th>${head}<th></th></tr></thead><tbody>${rows || ''}</tbody></table></div><div class="db-row"><button type="button" class="btn sm" data-d="ln-add" data-id="${esc(b.id)}">Ajouter une ligne</button></div>`;
  }

  function blocBody(b, p, view) {
    if (b.type === 'synthese') return synthese(p, view);
    if (b.type === 'versions') return view ? versions(p, view) : '<p class="empty">Les versions concernent le classeur démarches.</p>';
    if (b.type === 'themes') return view ? themes(view) : '<p class="empty">Les thèmes concernent le classeur démarches.</p>';
    if (b.type === 'arbre') return view ? arbre(view) : '<p class="empty">L’arborescence concerne le classeur démarches.</p>';
    if (b.type === 'reste') return view ? reste(view) : '<p class="empty">Réservé au classeur démarches.</p>';
    if (b.type === 'ajustements') return view ? ajustements(p, view) : '<p class="empty">Réservé au classeur démarches.</p>';
    if (b.type === 'attendus') return attendus(p);
    if (b.type === 'etapes') return etapes(p);
    if (b.type === 'reunions') return reunions(p);
    if (b.type === 'texte') return texte(b);
    if (b.type === 'liste') return liste(b);
    return '';
  }

  function render(host) {
    resetIfNeeded();
    const ui = UI();
    const p = ui.project();
    if (!p) { ui.leave(); return; }
    const S = ui.S;
    const D = Dem();
    const view = viewOf(p);
    scopeCards = view ? view.cards : {};
    const st = S.status(p, ui.today());
    const blocs = blocsOf(p).filter(b => b.on !== false);
    const hidden = blocsOf(p).filter(b => b.on === false);
    let banner = '';
    if (view && view.readonly) banner = `<div class="db-ro">Consultation de la version « ${esc(view.version.label)} »${view.version.date ? ' du ' + esc(ui.fdl(view.version.date, { day: 'numeric', month: 'long', year: 'numeric' })) : ''}. Les cases ne sont pas modifiables. <button type="button" class="btn sm" data-d="ver-courante">Revenir à l’édition</button></div>`;
    let cust = '';
    if (custom) {
      const have = new Set(blocsOf(p).map(b => b.type));
      const catalog = [['synthese', 'Synthèse'], ['attendus', 'Ce qui est attendu'], ['etapes', 'Étapes et délais'], ['reunions', 'Réunions']];
      if (p.tableau && p.tableau.demarches) catalog.push(['versions', 'Versions'], ['themes', 'Thèmes et sous-thèmes'], ['arbre', 'Cas par thème'], ['reste', 'Cas encore ouverts'], ['ajustements', 'Ajustements ouverts']);
      const missing = catalog.filter(c => !have.has(c[0]));
      const colors = (ui.colors ? ui.colors() : []).map((c, i) => `<button type="button" class="swatch" data-d="couleur" data-id="${i}" style="background:${c}" aria-pressed="${(p.couleur || 0) === i ? 'true' : 'false'}" aria-label="${['Marine', 'Or', 'Bleu', 'Or foncé', 'Lavande', 'Ardoise'][i] || 'Couleur'}"></button>`).join('');
      cust = `<div class="db-cust"><b>Personnalisation.</b> Choisissez la couleur, réordonnez les blocs, masquez ceux qui ne servent pas, ou ajoutez une note et une liste de suivi. Le titre, le responsable et le délai se modifient dans la synthèse, ou via « Modifier ». <span class="db-colors" role="group" aria-label="Couleur du projet">${colors}</span><span class="db-row"><button type="button" class="btn sm" data-d="add-texte">Ajouter une note</button><button type="button" class="btn sm" data-d="add-liste">Ajouter une liste de suivi</button>${missing.map(c => `<button type="button" class="btn sm" data-d="bloc-std" data-type="${c[0]}">Afficher : ${esc(c[1])}</button>`).join('')}</span>${hidden.length ? `<div class="note">Masqués : ${hidden.map(b => `${esc(b.titre)} <button type="button" class="btn sm" data-d="bloc-show" data-id="${esc(b.id)}">Afficher</button>`).join(' ')}</div>` : ''}</div>`;
    }
    const tools = view ? toolsHtml(D.index(view.nodes), view.cards) : '';
    const role = (ui.me() || {}).role;
    const headActs = askDel
      ? `<button type="button" class="btn sm danger" data-d="del-projet-yes">Confirmer la suppression</button><button type="button" class="btn sm" data-d="del-projet-no">Annuler</button>`
      : `${role === 'invite' ? '<button type="button" class="btn sm" data-d="fiche">Fiche</button>' : `<button type="button" class="btn sm" data-d="fiche">Modifier</button><button type="button" class="btn sm ${custom ? 'mar' : ''}" data-d="custom">${custom ? 'Terminer' : 'Personnaliser'}</button>`}<button type="button" class="btn sm" data-act="synthese" data-id="${esc(p.id)}">Synthèse</button>${role === 'admin' ? '<button type="button" class="btn sm danger" data-d="del-projet">Supprimer</button>' : ''}`;
    host.innerHTML = `<div class="db-top"><button type="button" class="btn sm" data-d="back">← Tous les projets</button><div class="acts">${headActs}</div></div>
    <div class="ph" style="border-top:4px solid ${ui.col(p)}"><div class="kick">Tableau de bord du projet</div><input class="db-ti" id="db-ti" value="${esc(p.titre)}" aria-label="Titre du projet"><div class="meta"><span class="pill ${(p.services || []).length ? 's-run' : 's-todo'}">${esc(S.serviceLabels(p).join(' · ') || 'Service à préciser')}</span><span class="pill s-${st.key}">${esc(st.label)}</span><span><b>${S.progress(p)} %</b></span><span>Responsable : <b>${esc(p.resp || '—')}</b></span>${p.fin ? `<span>Délai final : <b>${esc(ui.fdl(p.fin, { day: 'numeric', month: 'long', year: 'numeric' }))}</b></span>` : ''}${view ? `<span><b>${D.stats(p.tableau.demarches).termines}/${D.stats(p.tableau.demarches).cas}</b> cas</span>` : ''}</div></div>
    ${ui.pjHtml ? ui.pjHtml(p) : ''}
    ${banner}${cust}${tools}${blocs.map(b => `<section class="db-bloc" id="bloc-${esc(b.id)}">${blocHead(b)}${blocBody(b, p, view)}</section>`).join('')}`;
    if (pendingSel) {
      const el = document.querySelector(pendingSel);
      pendingSel = '';
      if (el) {
        if (el.scrollIntoView) el.scrollIntoView({ block: 'center' });
        const field = el.matches && el.matches('textarea, input') ? el : el.querySelector && el.querySelector('textarea, input');
        if (field && field.focus) field.focus();
      }
    }
    if (focusQ) {
      const el = document.getElementById('db-q');
      if (el && el.focus) { el.focus(); try { el.setSelectionRange(qPos, qPos); } catch (e) {} }
      focusQ = false;
    } else if (renId) {
      const el = document.getElementById('db-ren');
      if (el && el.focus) { el.focus(); if (el.select) el.select(); }
    }
  }

  function needLive(view) {
    if (view && view.readonly) { UI().toast('Cette version est figée. Revenez à la version courante pour la modifier.'); return false; }
    return true;
  }

  function onClick(e) {
    const el = e.target.closest('[data-d]');
    if (!el) return false;
    if (el.dataset.d === 'tree' && e.target.closest('button, input, select, textarea')) return false;
    e.preventDefault();
    const ui = UI();
    const D = Dem();
    const p = ui.project();
    const d = el.dataset.d;
    const id = el.dataset.id;
    if (d === 'back') { ui.leave(); return true; }
    if (!p) return true;
    const view = viewOf(p);
    if (d === 'fiche') { ui.openFiche(); return true; }
    if (d === 'cr-save') {
      lireBrouillon();
      const b = crBrouillon || {};
      const captures = crCaps.slice();
      crCaps = [];
      crBrouillon = null;
      ui.enregistrerCompteRendu(p.id, { titre: b.titre, date: b.date || ui.today(), part: b.part, notes: b.notes, captures });
      return true;
    }
    if (d === 'custom') { custom = !custom; ui.render(); return true; }
    if (d === 'couleur') { ui.upd(pr => { pr.couleur = (+id) % 12; }); return true; }
    if (d === 'del-projet') { askDel = true; ui.render(); return true; }
    if (d === 'del-projet-no') { askDel = false; ui.render(); return true; }
    if (d === 'del-projet-yes') { askDel = false; ui.removeProject(); return true; }
    if (d === 'suite') { suiteF = id || ''; ui.render(); return true; }
    if (d === 'root') { root = id; ui.render(); return true; }
    if (d === 'tree') {
      if (closed.has(id)) closed.delete(id); else closed.add(id);
      ui.render(); return true;
    }
    if (d === 'exp') { closed = new Set(); ui.render(); return true; }
    if (d === 'col') {
      const ix = view ? D.index(view.nodes) : null;
      if (ix) ix.nodes.forEach(n => { if (ix.C[n.id]) closed.add(n.id); });
      ui.render(); return true;
    }
    if (d === 'organise') { organise = !organise; renId = null; ask = null; ui.render(); return true; }
    if (d === 'ask-no') { ask = null; ui.render(); return true; }
    if (d === 'ver-courante') { versionId = null; ui.render(); return true; }
    if (d === 'ver-voir') { versionId = id; organise = false; ui.render(); return true; }
    if (d === 'ver-new') { openVersionForm(p); return true; }
    if (d === 'ver-del' || d === 'ver-restore' || d === 'del') { ask = { t: d === 'del' ? 'node' : d === 'ver-del' ? 'version' : 'restore', id }; ui.render(); return true; }
    if (d === 'note') { noteId = id; ui.render(); return true; }

    if (['stage', 'gstage', 'add', 'ren', 'move', 'del-yes', 'adj-add', 'adj-tog'].includes(d) && !needLive(view)) return true;

    if (d === 'stage') ui.upd(pr => D.toggleStage(pr.tableau.demarches, id, +el.dataset.s));
    else if (d === 'gstage') ui.upd(pr => D.toggleGroup(pr.tableau.demarches, id, +el.dataset.s));
    else if (d === 'add') {
      ui.upd(pr => {
        const nid = D.addNode(pr.tableau.demarches, id, el.dataset.kind === 'cas' ? 'cas' : 'theme');
        if (!nid) ui.toast('Ajout impossible ici.');
        else { renId = nid; if (id) closed.delete(id); }
      });
    } else if (d === 'ren') { renId = id; ui.render(); }
    else if (d === 'move') ui.upd(pr => D.moveNode(pr.tableau.demarches, id, +el.dataset.dir));
    else if (d === 'del-yes') { ask = null; ui.upd(pr => D.removeNode(pr.tableau.demarches, id)); }
    else if (d === 'adj-add') {
      const cas = document.getElementById('adj-cas');
      const kind = document.getElementById('adj-k');
      const text = document.getElementById('adj-t');
      if (!text || !text.value.trim()) { ui.toast('Décrivez l’élément avant de l’ajouter.'); return true; }
      ui.upd(pr => D.addAdj(pr.tableau.demarches, cas.value, kind.value, text.value, ui.today()));
    } else if (d === 'adj-tog') ui.upd(pr => D.toggleAdj(pr.tableau.demarches, id, +el.dataset.i));
    else if (d === 'ver-restore-yes') { ask = null; versionId = null; ui.upd(pr => D.restaurer(pr.tableau.demarches, id)); ui.toast('Version courante remplacée par cet instantané.'); }
    else if (d === 'ver-del-yes') {
      ask = null;
      if (versionId === id) versionId = null;
      ui.upd(pr => D.supprimerVersion(pr.tableau.demarches, id));
    } else if (d === 'bloc-up' || d === 'bloc-down' || d === 'bloc-hide' || d === 'bloc-show' || d === 'bloc-del' || d === 'bloc-std' || d === 'add-texte' || d === 'add-liste') {
      ui.upd(pr => {
        materialize(pr);
        const list = pr.tableau.blocs;
        const i = list.findIndex(b => b.id === id);
        if (d === 'bloc-up' && i > 0) { const t = list[i]; list[i] = list[i - 1]; list[i - 1] = t; }
        if (d === 'bloc-down' && i >= 0 && i < list.length - 1) { const t = list[i]; list[i] = list[i + 1]; list[i + 1] = t; }
        if (d === 'bloc-hide' && i >= 0) list[i].on = false;
        if (d === 'bloc-show' && i >= 0) list[i].on = true;
        if (d === 'bloc-del' && i >= 0) list.splice(i, 1);
        if (d === 'bloc-std') {
          const type = el.dataset.type;
          const titles = { synthese: 'Synthèse', attendus: 'Ce qui est attendu', etapes: 'Étapes et délais', reunions: 'Réunions', versions: 'Versions', themes: 'Thèmes et sous-thèmes', arbre: 'Cas par thème', reste: 'Cas encore ouverts', ajustements: 'Ajustements ouverts' };
          list.unshift({ id: type, type, titre: titles[type] || 'Bloc', on: true });
        }
        if (d === 'add-texte') { const id = ui.nid(); list.push({ id, type: 'texte', titre: 'Note', on: true, corps: '' }); pendingSel = '#bloc-' + id + ' textarea'; }
        if (d === 'add-liste') { const id = ui.nid(); list.push({ id, type: 'liste', titre: 'Liste de suivi', on: true, colonnes: ['Fait'], lignes: [] }); pendingSel = '#bloc-' + id; }
      });
    } else if (d === 'att-add') {
      const v = (document.getElementById('att-new') || {}).value || '';
      if (!v.trim()) return true;
      ui.upd(pr => pr.attendus.push({ t: v.trim(), ok: false }));
    } else if (d === 'att-del') ui.upd(pr => pr.attendus.splice(+el.dataset.i, 1));
    else if (d === 'et-add') {
      const t = (document.getElementById('et-new') || {}).value || '';
      const date = (document.getElementById('et-date') || {}).value || '';
      if (!t.trim() || !date) { ui.toast('Indiquez un intitulé et une date.'); return true; }
      ui.upd(pr => pr.etapes.push({ id: ui.nid(), t: t.trim(), d: date, ok: false, doneAt: '' }));
    } else if (d === 'et-del') ui.upd(pr => { pr.etapes = pr.etapes.filter(x => x.id !== id); });
    else if (d === 'col-add') ui.upd(pr => {
      const b = pr.tableau.blocs.find(x => x.id === id);
      if (!b || b.colonnes.length >= 6) return;
      b.colonnes.push('Colonne');
      b.lignes.forEach(l => l.st.push(0));
    });
    else if (d === 'col-del') ui.upd(pr => {
      const b = pr.tableau.blocs.find(x => x.id === id);
      const i = +el.dataset.i;
      if (!b || b.colonnes.length < 2) return;
      b.colonnes.splice(i, 1);
      b.lignes.forEach(l => l.st.splice(i, 1));
    });
    else if (d === 'ln-add') ui.upd(pr => {
      const b = pr.tableau.blocs.find(x => x.id === id);
      if (!b) return;
      b.lignes.push({ id: ui.nid(), t: 'Nouvelle ligne', st: b.colonnes.map(() => 0), note: '' });
    });
    else if (d === 'ln-del') ui.upd(pr => {
      const b = pr.tableau.blocs.find(x => x.id === id);
      if (b) b.lignes.splice(+el.dataset.i, 1);
    });
    else if (d === 'lstog') ui.upd(pr => {
      const b = pr.tableau.blocs.find(x => x.id === id);
      const line = b && b.lignes[+el.dataset.li];
      if (!line) return;
      line.st[+el.dataset.s] = line.st[+el.dataset.s] ? 0 : 1;
    });
    return true;
  }

  function openVersionForm(p) {
    const ui = UI();
    const n = ((p.tableau.demarches || {}).versions || []).length + 1;
    ui.modal(`<div class="modal" id="mbg"><form class="mbox" id="ver-form"><h2 style="font-size:22px">Enregistrer une version</h2><p class="note" style="margin:0">L’arborescence et les cases du moment sont conservées. Vous pourrez les consulter plus tard.</p><div><label class="f" for="ver-label">Nom</label><input id="ver-label" type="text" value="Reprise ${n}" required></div><div><label class="f" for="ver-date">Date</label><input id="ver-date" type="date" value="${esc(ui.today())}" required></div><div><label class="f" for="ver-note">Note</label><input id="ver-note" type="text" placeholder="Ce qui distingue cette version"></div><div style="display:flex;gap:8px"><button class="btn mar" type="submit">Enregistrer</button><button class="btn" type="button" id="mclose">Annuler</button></div></form></div>`);
    const lab = document.getElementById('ver-label');
    if (lab) lab.select();
  }

  function onChange(e) {
    const t = e.target;
    const ui = UI();
    const p = ui.project();
    if (!p || !t) return false;
    const D = Dem();
    if (t.id === 'cr-fi') {
      const files = [...t.files];
      t.value = '';
      lireBrouillon();
      (async () => {
        for (const f of files) {
          const meta = await ui.upload(f);
          if (meta) crCaps.push({ id: meta.id, n: meta.n });
        }
        ui.render();
      })();
      return true;
    }
    if (t.id === 'db-ti') { ui.upd(pr => { pr.titre = t.value.trim() || 'Sans titre'; }); return true; }
    if (t.id === 'db-desc') { ui.upd(pr => { pr.desc = t.value; }); return true; }
    if (t.id === 'db-resp') { ui.upd(pr => { pr.resp = t.value.trim(); }); return true; }
    if (t.dataset.svcPick) { ui.upd(pr => { const set = new Set(pr.services || []); t.checked ? set.add(t.dataset.svcPick) : set.delete(t.dataset.svcPick); pr.services = ui.S.SERVICES.map(s => s.id).filter(id => set.has(id)); if (!set.has('autre')) pr.serviceAutre = ''; }); return true; }
    if (t.id === 'db-saut') { ui.upd(pr => { pr.serviceAutre = t.value.trim(); }); return true; }
    if (t.id === 'db-mem') { ui.upd(pr => { pr.membres = t.value.split(',').map(s => s.trim()).filter(Boolean); }); return true; }
    if (t.id === 'db-fin') { ui.upd(pr => { pr.fin = t.value; }); return true; }
    if (t.dataset.suite != null) {
      if (viewOf(p).readonly) return true;
      ui.upd(pr => D.setSuite(pr.tableau.demarches, t.dataset.suite, t.value));
      return true;
    }
    if (t.dataset.att != null) { ui.upd(pr => { pr.attendus[+t.dataset.att].ok = t.checked; }); return true; }
    if (t.dataset.et) { ui.upd(pr => { const x = pr.etapes.find(y => y.id === t.dataset.et); if (x) { x.ok = t.checked; x.doneAt = t.checked ? ui.today() : ''; } }); return true; }
    if (t.dataset.bt) { ui.upd(pr => { const b = (pr.tableau.blocs || []).find(x => x.id === t.dataset.bt); if (b && t.value.trim()) b.titre = t.value.trim(); }); return true; }
    if (t.dataset.texte) { ui.upd(pr => { const b = (pr.tableau.blocs || []).find(x => x.id === t.dataset.texte); if (b) b.corps = t.value; }); return true; }
    if (t.dataset.ren) { const id = t.dataset.ren; renId = null; ui.upd(pr => D.renameNode(pr.tableau.demarches, id, t.value)); return true; }
    if (t.dataset.pages != null) { ui.upd(pr => D.setPages(pr.tableau.demarches, t.dataset.pages, t.value)); return true; }
    if (t.dataset.due != null) {
      if (viewOf(p).readonly) return true;
      ui.upd(pr => D.setDue(pr.tableau.demarches, t.dataset.due, t.value)); return true;
    }
    if (t.dataset.note != null) { noteId = null; ui.upd(pr => D.setNote(pr.tableau.demarches, t.dataset.note, t.value)); return true; }
    if (t.dataset.col) { ui.upd(pr => { const b = pr.tableau.blocs.find(x => x.id === t.dataset.col); if (b && t.value.trim()) b.colonnes[+t.dataset.i] = t.value.trim(); }); return true; }
    if (t.dataset.ln) { ui.upd(pr => { const b = pr.tableau.blocs.find(x => x.id === t.dataset.ln); const line = b && b.lignes[+t.dataset.i]; if (line && t.value.trim()) line.t = t.value.trim(); }); return true; }
    return false;
  }

  function onInput(e) {
    const t = e.target;
    if (!t) return false;
    if (t.id === 'db-q') {
      q = t.value;
      focusQ = true;
      qPos = t.selectionStart || q.length;
      UI().render();
      return true;
    }
    const ui = UI();
    if (!ui.project()) return false;
    const quiet = { paint: false };
    if (t.id === 'db-ti') { ui.upd(pr => { pr.titre = t.value; }, quiet); return true; }
    if (t.id === 'db-desc') { ui.upd(pr => { pr.desc = t.value; }, quiet); return true; }
    if (t.id === 'db-resp') { ui.upd(pr => { pr.resp = t.value; }, quiet); return true; }
    if (t.id === 'db-saut') { ui.upd(pr => { pr.serviceAutre = t.value; }, quiet); return true; }
    if (t.id === 'db-mem') { ui.upd(pr => { pr.membres = t.value.split(',').map(s => s.trim()).filter(Boolean); }, quiet); return true; }
    if (t.id === 'db-fin') { ui.upd(pr => { pr.fin = t.value; }, quiet); return true; }
    if (t.dataset && t.dataset.texte) { ui.upd(pr => { const b = (pr.tableau.blocs || []).find(x => x.id === t.dataset.texte); if (b) b.corps = t.value; }, quiet); return true; }
    if (t.dataset && t.dataset.bt) { ui.upd(pr => { const b = (pr.tableau.blocs || []).find(x => x.id === t.dataset.bt); if (b) b.titre = t.value; }, quiet); return true; }
    if (t.dataset && t.dataset.ln) { ui.upd(pr => { const b = (pr.tableau && pr.tableau.blocs || []).find(x => x.id === t.dataset.ln); const line = b && b.lignes[+t.dataset.i]; if (line) line.t = t.value; }, quiet); return true; }
    if (t.dataset && t.dataset.col) { ui.upd(pr => { const b = (pr.tableau && pr.tableau.blocs || []).find(x => x.id === t.dataset.col); if (b && t.value.trim()) b.colonnes[+t.dataset.i] = t.value; }, quiet); return true; }
    if (t.dataset && t.dataset.note) {
      const prj = ui.project();
      if (prj.tableau && prj.tableau.demarches) ui.upd(pr => Dem().setNote(pr.tableau.demarches, t.dataset.note, t.value), quiet);
      return true;
    }
    if (t.id === 'att-new' || t.id === 'et-new' || t.id === 'et-date' || t.id === 'adj-t') return false;
    return false;
  }

  document.addEventListener('submit', e => {
    if (!e.target || e.target.id !== 'ver-form') return;
    e.preventDefault();
    const ui = UI();
    const p = ui.project();
    if (!p || !p.tableau || !p.tableau.demarches) return;
    const label = document.getElementById('ver-label').value;
    const date = document.getElementById('ver-date').value;
    const note = document.getElementById('ver-note').value;
    const r = Dem().figerVersion(p.tableau.demarches, label, date, note);
    if (r.error) { ui.toast(r.error); return; }
    ui.modal('');
    ui.upd(() => {});
    ui.toast('Version « ' + r.version.label + ' » enregistrée.');
  });

  function arm(mode) { if (mode === 'custom') pendingCustom = true; }

  window.Dashboard = { render, onClick, onChange, onInput, arm };
})();
