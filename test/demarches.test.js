'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const D = require('../public/demarches.js');
const S = require('../public/brief.js');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/classeur.json'), 'utf8'));
const projet = D.projetSeed(raw);
const dem = projet.tableau.demarches;
const st = D.stats(dem);

assert.equal(st.cas, 84, 'cas');
assert.deepEqual(st.stages, [59, 57, 54, 37], 'CDC PROC Code Tests');
assert.equal(st.termines, 37, 'cas terminés');
assert.equal(st.enCours, 22, 'en cours');
assert.equal(st.aFaire, 25, 'à faire');
assert.equal(st.ajustementsOuverts, 2, 'ajustements ouverts');
assert.equal(st.parType.dp, 1);
assert.equal(st.parType.q, 1);

const ix = D.index(dem.nodes);
assert.equal(D.leavesOf(ix, 'r-fr').length, 70);
assert.equal(D.leavesOf(ix, 'r-ch').length, 14);
assert.equal(D.leavesOf(ix, 'r-chfr').length, 0);
assert.equal(D.stats(dem, { root: 'r-fr' }).cas, 70);
assert.equal(D.card(dem.cards, 'n011').note, 'Ayants droits -> procédures à compléter');
assert.deepEqual(D.card(dem.cards, 'n011').adj.map(a => a.k + ':' + a.t), ['dp:sommaire', 'q:procédures']);
assert.deepEqual(D.card(dem.cards, 'n061').st, [1, 1, 0, 0]);
assert.deepEqual(D.card(dem.cards, 'xmx4m4tekvto').st, [1, 1, 0, 0]);
assert.equal(D.pathOf(ix, 'n003', true), 'Résident FR › 2P › Demande classique (retraite)');

const diff0 = D.diffDem(dem.versions[0], dem);
assert.equal(diff0.avances.length + diff0.reculs.length + diff0.ajouts.length + diff0.retraits.length, 0);

const cleaned = D.cleanTableau(projet.tableau);
assert.deepEqual(D.stats(cleaned.demarches).stages, [59, 57, 54, 37]);
assert.equal(cleaned.demarches.versions[0].label, 'Reprise 1');
assert.equal(cleaned.demarches.cards.n011.note.includes('procédures'), true);

D.toggleStage(dem, 'n002', 0);
assert.equal(D.stats(dem).stages[0], 60);
assert.equal(D.leafStatus(D.card(dem.cards, 'n002').st), 1);
D.toggleStage(dem, 'n002', 0);
assert.equal(D.stats(dem).stages[0], 59);

const nid = D.addNode(dem, 'r-chfr', 'theme');
assert.ok(nid);
const cid = D.addNode(dem, nid, 'cas');
assert.ok(cid);
assert.equal(D.stats(dem).cas, 85);
D.renameNode(dem, cid, 'Arrivée en France');
D.removeNode(dem, nid);
assert.equal(D.stats(dem).cas, 84);
assert.equal(D.index(dem.nodes).M[cid], undefined);

const figee = D.figerVersion(dem, 'Contrôle', '2026-12-07', 'test');
assert.equal(figee.version.label, 'Contrôle');
D.toggleGroup(dem, 'n001', 3);
assert.ok(D.diffDem(figee.version, dem).avances.length >= 1);
assert.equal(D.restaurer(dem, figee.version.id), true);
assert.equal(D.diffDem(figee.version, dem).avances.length, 0);
assert.equal(D.supprimerVersion(dem, figee.version.id), true);

assert.equal(D.addNode(dem, 'n003', 'cas'), null, 'un cas terminé ne devient pas parent');

const today = '2026-12-07';
const p = Object.assign({ id: 'classeur-demarches', rev: 1 }, projet);
assert.equal(S.binderStats(p).cas, 84);
assert.equal(S.progress(p), 44);
assert.equal(S.status(p, today).key, 'run');
const brief = S.buildBrief([p], today);
assert.match(brief, /37\/84 cas/);
assert.match(S.buildBrief([p], '2026-06-01'), /lun\. 1 juin/);
assert.match(S.buildProjet(p, today), /Classeur démarches/);
const Pdf = require('../public/pdf.js');
const pdf = Buffer.from(Pdf.bytes(S.synthesePole([p], today)));
assert.equal(pdf.slice(0, 5).toString(), '%PDF-');
assert.ok(pdf.includes(Buffer.from('37/84')), 'le PDF contient l’avancement du classeur');
assert.match(S.buildProjet(p, today), /37\/84|cas terminés/);
assert.match(brief, /Classeur démarches/);
const csv = S.buildCSV([p], today);
assert.match(csv, /Capital décès/);
assert.match(csv, /CDC/);
const faits = csv.split('\n').filter(l => l.includes('"oui";"oui";"oui";"oui";"oui"')).length;
assert.equal(faits, 37, 'lignes de cas terminés dans le CSV');

const avantSuite = D.stats(dem);
D.setSuite(dem, 'n061', 'plus-tard');
assert.equal(D.stats(dem).reportes, avantSuite.reportes + 1);
assert.equal(D.stats(dem).enCours, avantSuite.enCours - 1);
assert.equal(D.stats(dem).aFaire, avantSuite.aFaire);
assert.equal(D.cleanTableau(projet.tableau).demarches.cards.n061.suite, 'plus-tard');
D.setSuite(dem, 'n061', 'inconnu');
assert.equal(D.card(dem.cards, 'n061').suite, '');
assert.equal(D.stats(dem).enCours, avantSuite.enCours);

const sale = D.cleanTableau({
  blocs: [{ id: 'x', type: 'script', titre: '<b>', on: true }, { type: 'texte', titre: 'Note', corps: 'Bonjour' }],
  demarches: { nodes: [{ id: 'r-fr', name: 'Résident FR', p: '', o: 0 }, { id: '../x', name: 'no', p: 'r-fr', o: 0 }, { id: 'n1', name: 'Cas', p: 'absent', o: 0 }], cards: { n1: { st: [2, -1, 1, 0] } } }
});
assert.equal(sale.blocs.some(b => b.type === 'script'), false);
assert.equal(sale.demarches.nodes.some(n => n.id === '../x' || n.id === 'n1'), false);
assert.deepEqual(sale.demarches.cards.n1, undefined);

assert.equal(S.implique({ resp: 'Thibaud', membres: [] }, 'Thibaud'), true);
assert.equal(S.implique({ resp: 'Thib', membres: [] }, 'Thibaud'), true);
assert.equal(S.implique({ resp: 'Tolga', membres: ['Thibaud'] }, 'Thibaud'), true);
assert.equal(S.implique({ resp: 'Tolga', membres: ['Médard'] }, 'Thibaud'), false);
assert.equal(S.implique({ resp: 'Benjamin', membres: ['Dorian'] }, 'Tolga'), false);
assert.equal(S.implique({ resp: 'Thibaud Martin', membres: [] }, 'thibaud'), true);
const cr = S.compteRendu('Bonjour.\n\nRéussites : le test est concluant.\n\nDécision : reporter la suite.\nAction Thibaud : finir le Démarachatron, d’ici le 15 janvier 2027. En cours.\nAction Thibaud : partager l’outil. Fait.\nAction Thibaud : alerte à mettre en place. Échéance à fixer.');
assert.deepEqual(cr.decisions, ['reporter la suite']);
assert.equal(cr.actions.length, 3);
assert.ok(cr.lignes.some(l => l.includes('Réussites')));
assert.ok(!cr.lignes.some(l => /^Décision/.test(l)));
const synthese = S.summarize('Décision : reporter.\nAction Thibaud : finir, d’ici le 15 janvier 2027.');
assert.match(synthese, /Décisions\n• reporter/);
assert.match(synthese, /Actions\n• Thibaud : finir/);
const taches = S.tachesDeCompteRendu(cr.lignes.concat(cr.decisions.map(d => 'Décision : ' + d), cr.actions.map(a => 'Action ' + a)).join('\n'), '2026-12-10');
assert.equal(taches[0].d, '2027-01-15');
assert.equal(taches[0].ok, false);
assert.equal(taches[1].ok, true);
assert.equal(taches[1].d, '2026-12-10');
assert.equal(taches.length, 2);

const lu = S.syntheseLecture([{
  titre: 'OCR',
  resp: 'Thibaud',
  desc: 'DESCRIPTION-SENSIBLE',
  acces: ['secret-id'],
  pj: [{ n: 'bulletin.pdf' }],
  etapes: [
    { t: 'Relancer', d: '2026-12-01', ok: false },
    { t: 'Point proche', d: '2026-12-12', ok: false },
    { t: 'Déjà fait', d: '2026-12-02', ok: true },
    { t: 'Plus loin', d: '2027-03-01', ok: false }
  ],
  reunions: [
    { d: '2026-12-10', titre: 'Point Tolga', notes: 'NOTES-SENSIBLES', resume: 'Décision : reporter.\nligne cachée', part: 'Tolga' },
    { d: '2026-11-01', titre: 'Vieille', resume: 'ancienne' }
  ]
}, { titre: 'Archivé', archive: true, etapes: [{ t: 'Oubli', d: '2026-12-01', ok: false }] }], '2026-12-10');
assert.ok(lu.retards.some(e => e.tache === 'Relancer' && e.responsable === 'Thibaud'));
assert.ok(lu.echeances7j.some(e => e.tache === 'Point proche'));
assert.ok(lu.tachesOuvertes.some(e => e.tache === 'Plus loin'));
assert.equal(lu.tachesOuvertes.some(e => e.tache === 'Déjà fait' || e.tache === 'Oubli'), false);
assert.equal(lu.reunions.length, 1);
assert.equal(lu.reunions[0].extrait, 'Décision : reporter.');
const brut = JSON.stringify(lu);
assert.equal(brut.includes('NOTES-SENSIBLES'), false);
assert.equal(brut.includes('ligne cachée'), false);
assert.equal(brut.includes('secret-id'), false);
assert.equal(brut.includes('bulletin'), false);
assert.equal(brut.includes('DESCRIPTION-SENSIBLE'), false);
assert.equal(brut.includes('ancienne'), false);
assert.match(S.lectureTexte(lu), /Relancer/);
assert.match(S.lectureTexte(lu), /Point Tolga/);
const classeurLu = S.syntheseLecture([p], today);
assert.equal(classeurLu.projets[0].cas, '37/84');
assert.equal(JSON.stringify(classeurLu).includes('Ayants droits'), false);

console.log('demarches.test.js : ok');
