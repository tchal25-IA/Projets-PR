/* Classeur démarches : arborescence thèmes / sous-thèmes / cas,
   quatre étapes (CDC, procédures, code, tests) et versions figées.
   Logique partagée serveur + navigateur. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Demarches = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const STAGES = [
    { court: 'CDC', long: 'Cahier des charges' },
    { court: 'Proc.', long: 'Procédures' },
    { court: 'Code', long: 'Code' },
    { court: 'Tests', long: 'Tests' }
  ];
  const KINDS = { aj: 'Ajustement', dp: 'Demande particulière', q: 'Question' };
  const SUITES = [
    { id: '', label: 'En suivi' },
    { id: 'plus-tard', label: 'Pour plus tard' },
    { id: 'pause', label: 'En pause' },
    { id: 'attente', label: 'En attente' },
    { id: 'ecarte', label: 'Écarté' }
  ];
  const suiteOk = v => SUITES.some(s => s.id === v);
  const BLOC_TYPES = ['synthese', 'attendus', 'etapes', 'reunions', 'versions', 'themes', 'arbre', 'reste', 'ajustements', 'texte', 'liste'];
  const DEM_TYPES = ['versions', 'themes', 'arbre', 'reste', 'ajustements'];
  const clone = o => JSON.parse(JSON.stringify(o));
  const str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  const idOk = v => /^[A-Za-z0-9_-]{1,40}$/.test(String(v || ''));

  function index(nodes) {
    const list = Array.isArray(nodes) ? nodes.filter(n => n && n.id) : [];
    const M = {};
    const C = {};
    list.forEach(n => {
      M[n.id] = n;
      const p = n.p || '';
      (C[p] = C[p] || []).push(n);
    });
    Object.keys(C).forEach(k => C[k].sort((a, b) => (a.o || 0) - (b.o || 0) || String(a.name).localeCompare(String(b.name), 'fr')));
    const leaves = list.filter(n => isLeaf(n, C));
    return { M, C, leaves, nodes: list };
  }

  function isLeaf(n, C) {
    return !!(n && n.p && !n.theme && !C[n.id]);
  }

  function depth(ix, id) {
    let d = 0;
    let n = ix.M[id];
    let g = 0;
    while (n && n.p && ix.M[n.p] && g++ < 40) { d++; n = ix.M[n.p]; }
    return d;
  }

  function rootOf(ix, id) {
    let n = ix.M[id];
    let g = 0;
    while (n && n.p && ix.M[n.p] && g++ < 40) n = ix.M[n.p];
    return n ? n.id : '';
  }

  function pathOf(ix, id, withRoot) {
    const a = [];
    let n = ix.M[id];
    let g = 0;
    while (n && g++ < 40) { a.unshift(n.name || ''); n = ix.M[n.p]; }
    if (!withRoot) a.shift();
    return a.join(' › ');
  }

  function leavesOf(ix, id, acc) {
    acc = acc || [];
    const n = ix.M[id];
    if (!n) return acc;
    if (!ix.C[id]) { if (isLeaf(n, ix.C)) acc.push(id); return acc; }
    ix.C[id].forEach(ch => leavesOf(ix, ch.id, acc));
    return acc;
  }

  function card(cards, id) {
    const c = (cards && cards[id]) || {};
    const st = [0, 1, 2, 3].map(i => (c.st && Number(c.st[i]) ? 1 : 0));
    return { st, adj: Array.isArray(c.adj) ? c.adj : [], due: c.due || '', note: c.note || '', suite: suiteOk(c.suite) ? c.suite : '' };
  }

  function leafStatus(st) {
    const s = (st || []).reduce((a, b) => a + (b ? 1 : 0), 0);
    return s === 0 ? 0 : s === 4 ? 2 : 1;
  }

  function scopedIds(ix, cards, opt) {
    opt = opt || {};
    let ids = ix.leaves.map(n => n.id);
    if (opt.root && opt.root !== 'all') ids = ids.filter(id => rootOf(ix, id) === opt.root);
    if (opt.q) {
      const q = String(opt.q).trim().toLowerCase();
      if (q) ids = ids.filter(id => pathOf(ix, id, true).toLowerCase().includes(q));
    }
    return ids;
  }

  function rollup(cards, ids) {
    const stages = [0, 0, 0, 0];
    let termines = 0;
    let enCours = 0;
    let reportes = 0;
    let ajustementsOuverts = 0;
    const parType = { aj: 0, dp: 0, q: 0 };
    (ids || []).forEach(id => {
      const c = card(cards, id);
      c.st.forEach((v, i) => { if (v) stages[i]++; });
      const s = leafStatus(c.st);
      if (s === 2) termines++;
      else if (c.suite) reportes++;
      else if (s === 1) enCours++;
      c.adj.forEach(a => {
        if (a && !a.d) {
          ajustementsOuverts++;
          if (parType[a.k] != null) parType[a.k]++;
        }
      });
    });
    const cas = (ids || []).length;
    return { cas, termines, enCours, reportes, aFaire: cas - termines - enCours - reportes, stages, ajustementsOuverts, parType };
  }

  function stats(dem, opt) {
    if (!dem) return null;
    const ix = index(dem.nodes);
    return rollup(dem.cards, scopedIds(ix, dem.cards, opt));
  }

  function retard(dem, today, opt) {
    if (!dem || !today) return 0;
    const ix = index(dem.nodes);
    return scopedIds(ix, dem.cards, opt).filter(id => {
      const c = card(dem.cards, id);
      return c.due && !c.suite && leafStatus(c.st) !== 2 && c.due < today;
    }).length;
  }

  function diffDem(avant, apres) {
    const A = index(avant && avant.nodes);
    const B = index(apres && apres.nodes);
    const ids = new Set(A.leaves.map(n => n.id).concat(B.leaves.map(n => n.id)));
    const avances = [];
    const reculs = [];
    const ajouts = [];
    const retraits = [];
    ids.forEach(id => {
      const la = isLeaf(A.M[id], A.C);
      const lb = isLeaf(B.M[id], B.C);
      if (la && !lb) { retraits.push(id); return; }
      if (!la && lb) { ajouts.push(id); return; }
      const sa = card(avant && avant.cards, id).st.reduce((x, y) => x + y, 0);
      const sb = card(apres && apres.cards, id).st.reduce((x, y) => x + y, 0);
      if (sb > sa) avances.push(id);
      else if (sb < sa) reculs.push(id);
    });
    return { avances, reculs, ajouts, retraits };
  }

  function ensureCard(dem, id) {
    if (!dem.cards || typeof dem.cards !== 'object') dem.cards = {};
    if (!dem.cards[id]) dem.cards[id] = { st: [0, 0, 0, 0], adj: [], due: '', note: '' };
    const c = dem.cards[id];
    c.st = [0, 1, 2, 3].map(i => (c.st && c.st[i] ? 1 : 0));
    if (!Array.isArray(c.adj)) c.adj = [];
    return c;
  }

  function toggleStage(dem, id, s) {
    const c = ensureCard(dem, id);
    if (s < 0 || s > 3) return;
    c.st[s] = c.st[s] ? 0 : 1;
  }

  function toggleGroup(dem, id, s) {
    const ix = index(dem.nodes);
    const ids = leavesOf(ix, id);
    const all = ids.length && ids.every(l => card(dem.cards, l).st[s]);
    ids.forEach(l => { ensureCard(dem, l).st[s] = all ? 0 : 1; });
  }

  function addNode(dem, parentId, kind) {
    if (!Array.isArray(dem.nodes)) dem.nodes = [];
    const ix = index(dem.nodes);
    const parent = parentId || '';
    if (parent && !ix.M[parent]) return null;
    if (parent && isLeaf(ix.M[parent], ix.C)) return null;
    if (dem.nodes.length >= 400) return null;
    const siblings = dem.nodes.filter(n => (n.p || '') === parent);
    const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const node = { id, name: kind === 'cas' ? 'Nouveau cas' : 'Nouveau thème', p: parent, o: siblings.length };
    if (kind === 'theme') node.theme = 1;
    else node.n = 0;
    dem.nodes.push(node);
    return id;
  }

  function renameNode(dem, id, name) {
    const n = (dem.nodes || []).find(x => x.id === id);
    if (!n) return;
    const v = str(name, 200).trim();
    if (v) n.name = v;
  }

  function setPages(dem, id, n) {
    const node = (dem.nodes || []).find(x => x.id === id);
    if (!node) return;
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) delete node.n;
    else node.n = Math.min(999, Math.round(v));
  }

  function removeNode(dem, id) {
    const ix = index(dem.nodes);
    if (!ix.M[id]) return;
    const ids = [];
    (function walk(x) { ids.push(x); (ix.C[x] || []).forEach(n => walk(n.id)); })(id);
    const drop = new Set(ids);
    const parent = ix.M[id].p || '';
    dem.nodes = dem.nodes.filter(n => !drop.has(n.id));
    ids.forEach(x => { if (dem.cards) delete dem.cards[x]; });
    dem.nodes.filter(n => (n.p || '') === parent).sort((a, b) => (a.o || 0) - (b.o || 0)).forEach((n, i) => { n.o = i; });
  }

  function moveNode(dem, id, dir) {
    const n = (dem.nodes || []).find(x => x.id === id);
    if (!n) return;
    const arr = dem.nodes.filter(x => (x.p || '') === (n.p || '')).sort((a, b) => (a.o || 0) - (b.o || 0));
    const i = arr.findIndex(x => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
    arr.forEach((node, k) => { node.o = k; });
  }

  function addAdj(dem, id, kind, text, date) {
    const t = str(text, 500).trim();
    if (!t) return false;
    const c = ensureCard(dem, id);
    if (c.adj.length >= 40) return false;
    c.adj.push({ t, k: KINDS[kind] ? kind : 'aj', d: 0, c: isDate(date) ? date : '' });
    return true;
  }

  function toggleAdj(dem, id, index) {
    const c = ensureCard(dem, id);
    const a = c.adj[index];
    if (!a) return;
    a.d = a.d ? 0 : 1;
  }

  function removeAdj(dem, id, index) {
    const c = ensureCard(dem, id);
    if (c.adj[index]) c.adj.splice(index, 1);
  }

  function setNote(dem, id, note) {
    ensureCard(dem, id).note = str(note, 2000);
  }

  function setDue(dem, id, due) {
    ensureCard(dem, id).due = isDate(due) ? due : '';
  }

  function setSuite(dem, id, suite) {
    ensureCard(dem, id).suite = suiteOk(suite) ? suite : '';
  }

  function figerVersion(dem, label, date, note) {
    if (!Array.isArray(dem.versions)) dem.versions = [];
    if (dem.versions.length >= 12) return { error: 'Douze versions au maximum. Supprimez-en une avant d’en enregistrer une nouvelle.' };
    const v = {
      id: 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
      label: str(label, 120).trim() || ('Version ' + (dem.versions.length + 1)),
      date: isDate(date) ? date : '',
      note: str(note, 500).trim(),
      nodes: clone(dem.nodes || []),
      cards: clone(dem.cards || {})
    };
    dem.versions.push(v);
    return { version: v };
  }

  function restaurer(dem, versionId) {
    const v = (dem.versions || []).find(x => x.id === versionId);
    if (!v) return false;
    dem.nodes = clone(v.nodes || []);
    dem.cards = clone(v.cards || {});
    return true;
  }

  function supprimerVersion(dem, versionId) {
    const before = (dem.versions || []).length;
    dem.versions = (dem.versions || []).filter(v => v.id !== versionId);
    return dem.versions.length < before;
  }

  function blocsDefaut(demarches) {
    const base = [
      { id: 'synthese', type: 'synthese', titre: 'Synthèse', on: true },
      { id: 'attendus', type: 'attendus', titre: 'Ce qui est attendu', on: true },
      { id: 'etapes', type: 'etapes', titre: 'Étapes et délais', on: true },
      { id: 'reunions', type: 'reunions', titre: 'Réunions', on: true }
    ];
    if (!demarches) return base;
    return [
      { id: 'synthese', type: 'synthese', titre: 'Synthèse', on: true },
      { id: 'versions', type: 'versions', titre: 'Versions', on: true },
      { id: 'themes', type: 'themes', titre: 'Thèmes et sous-thèmes', on: true },
      { id: 'arbre', type: 'arbre', titre: 'Cas par thème', on: true },
      { id: 'reste', type: 'reste', titre: 'Cas encore ouverts', on: true },
      { id: 'ajustements', type: 'ajustements', titre: 'Ajustements ouverts', on: true }
    ].concat(base.slice(1));
  }

  function cleanNodes(nodes) {
    const raw = (Array.isArray(nodes) ? nodes : []).slice(0, 400);
    const seen = new Set();
    let list = [];
    raw.forEach(n => {
      if (!n || !idOk(n.id) || seen.has(n.id)) return;
      seen.add(n.id);
      const item = { id: n.id, name: str(n.name, 200).trim() || 'Sans nom', p: n.p && idOk(n.p) ? n.p : '', o: Number.isFinite(Number(n.o)) ? Math.max(0, Math.min(9999, Math.round(Number(n.o)))) : 0 };
      if (n.theme) item.theme = 1;
      else if (n.n != null && n.n !== '' && Number.isFinite(Number(n.n))) item.n = Math.max(0, Math.min(999, Math.round(Number(n.n))));
      list.push(item);
    });
    let guard = 0;
    let changed = true;
    while (changed && guard++ < 30) {
      changed = false;
      const ids = new Set(list.map(n => n.id));
      const next = list.filter(n => !n.p || ids.has(n.p));
      if (next.length !== list.length) { changed = true; list = next; }
    }
    return list;
  }

  function cleanCards(cards, nodeIds) {
    const out = {};
    if (!cards || typeof cards !== 'object') return out;
    Object.keys(cards).slice(0, 500).forEach(id => {
      if (nodeIds && !nodeIds.has(id)) return;
      if (!idOk(id)) return;
      const c = cards[id] || {};
      const item = { st: [0, 1, 2, 3].map(i => (c.st && Number(c.st[i]) ? 1 : 0)) };
      const adj = (Array.isArray(c.adj) ? c.adj : []).slice(0, 40).map(a => ({
        t: str(a && a.t, 500).trim(),
        k: a && KINDS[a.k] ? a.k : 'aj',
        d: a && a.d ? 1 : 0,
        c: a && isDate(a.c) ? a.c : ''
      })).filter(a => a.t);
      if (adj.length) item.adj = adj;
      if (isDate(c.due)) item.due = c.due;
      if (suiteOk(c.suite) && c.suite) item.suite = c.suite;
      const note = str(c.note, 2000).trim();
      if (note) item.note = note;
      out[id] = item;
    });
    return out;
  }

  function cleanDem(dem) {
    if (!dem || typeof dem !== 'object') return null;
    const nodes = cleanNodes(dem.nodes);
    if (!nodes.length) return null;
    const ids = new Set(nodes.map(n => n.id));
    const cards = cleanCards(dem.cards, ids);
    const versions = [];
    const seenV = new Set();
    (Array.isArray(dem.versions) ? dem.versions : []).slice(0, 12).forEach(v => {
      if (!v || !idOk(v.id) || seenV.has(v.id)) return;
      const vn = cleanNodes(v.nodes);
      if (!vn.length) return;
      seenV.add(v.id);
      versions.push({
        id: v.id,
        label: str(v.label, 120).trim() || 'Version',
        date: isDate(v.date) ? v.date : '',
        note: str(v.note, 500).trim(),
        nodes: vn,
        cards: cleanCards(v.cards, new Set(vn.map(n => n.id)))
      });
    });
    return { nodes, cards, versions };
  }

  function cleanLignes(lignes, ncol) {
    return (Array.isArray(lignes) ? lignes : []).slice(0, 200).map(l => {
      const st = [];
      for (let i = 0; i < ncol; i++) st.push(l && l.st && Number(l.st[i]) ? 1 : 0);
      return { id: idOk(l && l.id) ? l.id : ('l' + Math.random().toString(36).slice(2, 10)), t: str(l && l.t, 300).trim() || 'Sans titre', st, note: str(l && l.note, 500).trim() };
    });
  }

  function cleanTableau(t) {
    if (!t || typeof t !== 'object') return null;
    const dem = t.demarches ? cleanDem(t.demarches) : null;
    const seen = new Set();
    let blocs = (Array.isArray(t.blocs) ? t.blocs : []).slice(0, 30).map(b => {
      if (!b || !BLOC_TYPES.includes(b.type)) return null;
      if (!dem && DEM_TYPES.includes(b.type)) return null;
      let id = idOk(b.id) ? b.id : '';
      if (!id || seen.has(id)) id = b.type + '-' + Math.random().toString(36).slice(2, 8);
      seen.add(id);
      const bloc = { id, type: b.type, titre: str(b.titre, 120).trim() || 'Bloc', on: b.on !== false };
      if (b.type === 'texte') bloc.corps = str(b.corps, 8000);
      if (b.type === 'liste') {
        const colonnes = (Array.isArray(b.colonnes) ? b.colonnes : ['Fait']).slice(0, 6).map(c => str(c, 40).trim()).filter(Boolean);
        bloc.colonnes = colonnes.length ? colonnes : ['Fait'];
        bloc.lignes = cleanLignes(b.lignes, bloc.colonnes.length);
      }
      return bloc;
    }).filter(Boolean);
    if (!blocs.length) blocs = blocsDefaut(!!dem);
    const out = { blocs };
    if (dem) out.demarches = dem;
    return out;
  }

  function projetSeed(data) {
    const nodes = clone((data && data.nodes) || []);
    const cards = clone((data && data.cards) || {});
    return {
      titre: 'Classeur démarches',
      desc: 'Reprise du classeur de démarches : chaque cas est une procédure, rangée par thème et sous-thème, suivie en quatre étapes (cahier des charges, procédures, code, tests).',
      resp: 'Thibaud',
      membres: [],
      fin: '',
      couleur: 0,
      archive: false,
      acces: [],
      attendus: [
        { t: 'Cahier des charges validé pour chaque cas', ok: false },
        { t: 'Procédures à jour pour chaque cas', ok: false },
        { t: 'Code développé pour chaque cas', ok: false },
        { t: 'Tests validés pour chaque cas', ok: false }
      ],
      etapes: [{ id: 'reprise-1', t: 'État des lieux — reprise 1', d: '2026-12-07', ok: true, doneAt: '2026-12-07' }],
      reunions: [],
      pj: [],
      tableau: {
        blocs: blocsDefaut(true),
        demarches: {
          nodes,
          cards,
          versions: [{
            id: 'reprise-1',
            label: 'Reprise 1',
            date: '2026-12-07',
            note: 'Import des cases cochées et de l’arborescence au 7 décembre 2026.',
            nodes: clone(nodes),
            cards: clone(cards)
          }]
        }
      }
    };
  }

  return {
    STAGES, KINDS, SUITES, DEM_TYPES, clone, index, depth, rootOf, pathOf, leavesOf, card, leafStatus,
    scopedIds, rollup, stats, retard, diffDem, ensureCard, toggleStage, toggleGroup, addNode,
    renameNode, setPages, removeNode, moveNode, addAdj, toggleAdj, removeAdj, setNote, setDue, setSuite,
    figerVersion, restaurer, supprimerVersion, blocsDefaut, cleanTableau, projetSeed
  };
});
