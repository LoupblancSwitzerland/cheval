// Application installable : le jeu et les régions déjà visitées restent disponibles sans connexion.
// jeu-<version> : fichiers du jeu ; donnees-<n> : blocs de Suisse romande, gardés d'une version à l'autre.
const RACINE = new URL('./', self.location).href;
const NU = /^(index\.js|reseau\.js|peerjs\.min\.js|index\.audio.*\.js|affiche\.jpg|icone.*\.png|manifest\.json)$/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const coffre = (v) => (/^\d+$/.test(v) ? 'jeu-' : 'donnees-') + v;
async function ranger(nom, cle, r) { try { await (await caches.open(nom)).put(cle, r); } catch (e) { /* plus de place : on continue sans garder */ } }
async function dabordCache(req, v) {
	const c = await caches.open(coffre(v)), deja = await c.match(req.url);
	if (deja) return deja;
	const r = await fetch(req);
	if (r.status === 200) ranger(coffre(v), req.url, r.clone());
	return r;
}
async function dabordReseau(req, cle) {
	try {
		const r = await fetch(req);
		if (r.status === 200) ranger('page', cle, r.clone());
		return r;
	} catch (e) {
		const deja = await (await caches.open('page')).match(cle);
		if (deja) return deja;
		throw e;
	}
}
self.addEventListener('fetch', (e) => {
	const u = new URL(e.request.url);
	if (e.request.method !== 'GET' || !u.href.startsWith(RACINE)) return;
	const nom = u.href.slice(RACINE.length).split('?')[0];
	if (e.request.mode === 'navigate') { if (nom === '' || nom === 'index.html') e.respondWith(dabordReseau(e.request, RACINE)); return; }
	const v = u.searchParams.get('v');
	if (v) e.respondWith(dabordCache(e.request, v));
	else if (NU.test(nom)) e.respondWith(dabordReseau(e.request, RACINE + nom));
});
// La page lancée envoie sa version et ses fichiers : on complète le coffre, puis on jette les anciennes versions.
self.addEventListener('message', (e) => {
	const m = e.data;
	if (!m || !/^\d+$/.test(m.version)) return;
	e.waitUntil((async () => {
		let complet = true;
		for (const f of m.fichiers) {
			const url = new URL(f, RACINE).href;
			if (!url.startsWith(RACINE)) continue;
			const v = new URL(url).searchParams.get('v'), c = await caches.open(v ? coffre(v) : 'page');
			if (v && await c.match(url)) continue;
			try { await c.add(url); } catch (err) { complet = false; }
		}
		if (complet) for (const n of await caches.keys()) if ((n.startsWith('jeu-') && n !== 'jeu-' + m.version) || /^donnees-r[12]$/.test(n)) await caches.delete(n);
	})());
});
