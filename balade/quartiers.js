// Relief et quartiers de Genève téléchargés à part, seulement quand on en a besoin.
{
	const GARDE = 26, vraiFetch = window.fetch.bind(window);
	const zones = new Map(), enCours = new Map();
	const nom = (i) => 'zones/z' + String(i).padStart(3, '0') + '.bin?v=' + window.VERSION;
	const pause = (ms) => new Promise((r) => setTimeout(r, ms));
	const garder = (i, b) => {
		zones.delete(i); zones.set(i, b);
		while (zones.size > GARDE) zones.delete(zones.keys().next().value);
		return b;
	};
	async function octets(url, essais, jauge) {
		for (let n = 1; ; n++) {
			try {
				const r = await vraiFetch(url);
				if (!r.ok) throw new Error(url + ' : erreur ' + r.status);
				return jauge && window.JAUGE ? await JAUGE.lire(r) : new Uint8Array(await r.arrayBuffer());
			} catch (e) { if (n >= essais) throw e; await pause(900 * n); }
		}
	}
	function demander(i, jauge) {
		if (zones.has(i)) return Promise.resolve();
		if (!enCours.has(i)) enCours.set(i, octets(nom(i), 4, jauge).then((b) => { garder(i, b); }).finally(() => enCours.delete(i)));
		return enCours.get(i);
	}
	// Téléportation : le quartier d'arrivée doit être là tout de suite.
	function lireMaintenant(i) {
		const b = lireSync(nom(i));
		return b && garder(i, b);
	}
	function lireSync(url) {
		for (let n = 0; n < 3; n++) {
			try {
				const x = new XMLHttpRequest();
				x.open('GET', url, false);
				x.overrideMimeType('text/plain; charset=x-user-defined');
				x.send();
				if (x.status !== 200) continue;
				const t = x.responseText, b = new Uint8Array(t.length);
				for (let k = 0; k < t.length; k++) b[k] = t.charCodeAt(k) & 255;
				return b;
			} catch (e) { /* on réessaie */ }
		}
		return null;
	}
	// Suisse romande : blocs de 4 km, gardés par le navigateur d'une version à l'autre.
	const DONNEES = 'r3', blocs = new Map(), blocsEnCours = new Map(), blocsRates = new Map();
	const urlBloc = (n) => 'romandie/' + n + '?v=' + DONNEES;
	const garderBloc = (n, b) => {
		blocs.delete(n); blocs.set(n, b);
		while (blocs.size > 30) blocs.delete(blocs.keys().next().value);
		return b;
	};
	let brut = null, R = 0, N = 0, Q = 1, base = 0;
	window.BALADE = {
		doigts: matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 1 && /Mac|iPad|iPhone|Android/.test(navigator.userAgent)),
		relief_r: 0, relief_n: 0, relief_base: 0,
		pret(i) {
			if (zones.has(i)) return true;
			demander(i).catch(() => {});
			return false;
		},
		tuile(i, debut, taille) {
			const b = zones.has(i) ? garder(i, zones.get(i)) : lireMaintenant(i);
			return b ? b.slice(debut, debut + taille) : null;
		},
		romandie_pret(n) {
			if (blocs.has(n)) return true;
			if (!blocsEnCours.has(n) && !((blocsRates.get(n) || 0) > Date.now()) && blocsEnCours.size < 6)
				blocsEnCours.set(n, octets(urlBloc(n), 3).then((b) => { garderBloc(n, b); }, () => { blocsRates.set(n, Date.now() + 15000); }).finally(() => blocsEnCours.delete(n)));
			return false;
		},
		romandie(n) {
			if (blocs.has(n)) return garderBloc(n, blocs.get(n));
			const b = lireSync(urlBloc(n));
			return b && garderBloc(n, b);
		},
		relief(i) {
			const n = R * R, cle = 20 + i * 8, bas = 20 + N * 8 + i * n, haut = bas + N * n;
			const sortie = new Uint8Array(8 + n * 4), f = new Float32Array(sortie.buffer, 8), p = new Int32Array(n);
			sortie.set(brut.subarray(cle, cle + 8));
			for (let y = 0, k = 0; y < R; y++) for (let x = 0; x < R; x++, k++) {
				const z = brut[bas + k] | (brut[haut + k] << 8), d = (z >>> 1) ^ -(z & 1);
				const u = d + (y ? p[k - R] : 0) + (x ? p[k - 1] : 0) - (x && y ? p[k - R - 1] : 0);
				p[k] = u; f[k] = u > 0 ? (u - 1) / Q : -9999;
			}
			return sortie;
		},
		relief_fini() { brut = null; },
		async preparer(depart) {
			const z = octets('relief.bin?v=' + window.VERSION, 5, true).then(async (b) => {
				brut = b[0] === 0x1f && b[1] === 0x8b ? new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : b;
				const v = new DataView(brut.buffer);
				R = v.getInt32(4, true); N = v.getInt32(8, true); Q = v.getInt32(12, true); base = v.getFloat32(16, true);
				if (!(R > 1 && N > 0)) throw new Error('relief illisible.');
				this.relief_r = R; this.relief_n = N; this.relief_base = base;
			});
			await Promise.all([z, ...depart.map((i) => demander(i, true))]);
		},
	};
}
