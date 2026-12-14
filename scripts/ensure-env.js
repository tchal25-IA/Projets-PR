/* Crée .env au premier « npm run dev » à partir de .env.example.
   Le secret de session est généré sur la machine : il n'est pas dans Git.
   Le fichier existant n'est jamais réécrit. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

if (fs.existsSync(envPath)) process.exit(0);

let text = fs.readFileSync(examplePath, 'utf8');
const secret = crypto.randomBytes(32).toString('hex');
if (/^SESSION_SECRET=.*$/m.test(text)) text = text.replace(/^SESSION_SECRET=.*$/m, 'SESSION_SECRET=' + secret);
else text = 'SESSION_SECRET=' + secret + '\n' + text;

fs.writeFileSync(envPath, text, { mode: 0o600 });
console.log('Fichier .env créé pour cet ordinateur (ignoré par Git).');
console.log('Ouvrez http://localhost:3000');
console.log('Au premier démarrage, le journal affiche le lien administrateur : LIEN_ADMINISTRATEUR /acces/…');
