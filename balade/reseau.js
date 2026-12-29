// Mode à plusieurs dans le navigateur : liaison directe entre joueurs (WebRTC).
// PeerJS et son serveur public ne servent qu'à la mise en relation, et ne sont
// chargés que si l'on choisit ce mode.
{
	const PREFIXE = 'balade-cheval-geneve-';
	let pair = null, liens = new Map(), file = [], tour = 0;
	const dire = (...e) => { if (file.length < 2000) file.push(e); };
	const charger = () => window.Peer ? Promise.resolve() : new Promise((ok, non) => {
		const s = document.createElement('script');
		s.src = 'peerjs.min.js'; s.onload = ok; s.onerror = () => non(new Error('bibliotheque'));
		document.head.appendChild(s);
	});
	function brancher(c, moi) {
		c.on('open', () => { if (moi !== tour) return; liens.set(c.peer, c); dire('arrive', c.peer); });
		c.on('data', (d) => { if (moi === tour && typeof d === 'string' && d.length <= 600) dire('msg', c.peer, d); });
		c.on('close', () => { if (moi === tour && liens.delete(c.peer)) dire('parti', c.peer); });
		c.on('error', () => c.close());
	}
	async function ouvrir(id, suite) {
		api.fermer(); const moi = ++tour;
		try { await charger(); } catch (e) { dire('erreur', 'bibliotheque'); return; }
		if (moi !== tour) return;
		pair = id ? new window.Peer(id, window.BALADE_RELAIS) : new window.Peer(window.BALADE_RELAIS);
		pair.on('open', () => { if (moi === tour) suite(moi); });
		pair.on('error', (e) => { if (moi !== tour) return; if (liens.size && e.type !== 'peer-unavailable') return; dire('erreur', e.type); });
		// La partie en cours survit à une coupure du serveur de mise en relation.
		pair.on('disconnected', () => setTimeout(() => { if (moi === tour && pair && pair.disconnected && !pair.destroyed) pair.reconnect(); }, 3000));
	}
	const api = window.baladeReseau = {
		heberger(code) { ouvrir(PREFIXE + code, (moi) => { if (!api.pret) { api.pret = true; dire('pret'); pair.on('connection', (c) => brancher(c, moi)); } }); },
		rejoindre(code) { ouvrir('', (moi) => { if (!api.pret) { api.pret = true; brancher(pair.connect(PREFIXE + code, { reliable: true, serialization: 'json' }), moi); } }); },
		envoyer(id, t) { for (const [n, c] of liens) if (!id || id === n) if (c.open && c.dataChannel.bufferedAmount < 65536) c.send(t); },
		lire() { const r = JSON.stringify(file); file = []; return r; },
		fermer() { tour++; file = []; liens.clear(); api.pret = false; if (pair) pair.destroy(); pair = null; },
	};
	addEventListener('pagehide', () => api.fermer());
}
