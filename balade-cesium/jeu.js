// Balade à cheval sur CesiumJS : relief, photos, bâtiments, ponts et arbres de swisstopo, chargés au fur et à mesure.
const C = window.Cesium, $ = (i) => document.getElementById(i), R = Math.PI / 180, borne = (x, a, b) => Math.min(b, Math.max(a, x));
const GEO = 'https://3d.geo.admin.ch/', WMTS = 'https://wmts.geo.admin.ch/1.0.0/';
const DEPART = { lon: 6.14010, lat: 46.19830, cap: 25, nom: 'Plaine de Plainpalais, Genève' };

// ---------------------------------------------------------------- voix et messages
let voix = true, dernier = '';
try { voix = localStorage.getItem('voix') !== 'non'; } catch (e) { /* stockage indisponible */ }
function dire(t, toujours) {
	$('message').textContent = t; if ((!voix && !toujours) || !window.speechSynthesis) return;
	speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'fr-FR'; u.rate = 1.05;
	const f = speechSynthesis.getVoices().find((x) => x.lang.startsWith('fr')); if (f) u.voice = f; speechSynthesis.speak(u);
}
// ---------------------------------------------------------------- sons fabriqués sur place
let son = null, moteur = null;
function sons() { if (son) return; try { son = new AudioContext(); } catch (e) { return; }
	moteur = { o: son.createOscillator(), p: son.createOscillator(), g: son.createGain(), f: son.createBiquadFilter() };
	moteur.o.type = 'sawtooth'; moteur.p.type = 'square'; moteur.f.type = 'lowpass'; moteur.f.frequency.value = 700; moteur.g.gain.value = 0;
	moteur.o.connect(moteur.f); moteur.p.connect(moteur.f); moteur.f.connect(moteur.g); moteur.g.connect(son.destination); moteur.o.start(); moteur.p.start(); }
function coup(f, d, g, bruit) { if (!son) return; const t = son.currentTime, a = son.createGain(); a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.0008, t + d); a.connect(son.destination); let s;
	if (bruit) { s = son.createBufferSource(); const n = Math.floor(son.sampleRate * d), b = son.createBuffer(1, n, son.sampleRate), x = b.getChannelData(0); let l = 0; for (let i = 0; i < n; i++) { l += (Math.random() * 2 - 1 - l) * bruit; x[i] = l; } s.buffer = b; } else { s = son.createOscillator(); s.frequency.value = f; }
	s.connect(a); s.start(t); s.stop(t + d); }

// ---------------------------------------------------------------- la scène
C.CreditDisplay.cesiumCredit = new C.Credit('<a href="https://cesium.com/platform/cesiumjs/" target="_blank">CesiumJS</a>', true);
C.RequestScheduler.maximumRequestsPerServer = 18;
const vue = new C.Viewer('vue', { baseLayer: false, animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false, selectionIndicator: false, scene3DOnly: true, msaaSamples: window.__fixe || matchMedia('(pointer:coarse)').matches ? 1 : 2, orderIndependentTranslucency: false, contextOptions: { webgl: { powerPreference: 'high-performance' } } });
const scene = vue.scene, globe = scene.globe, cam = vue.camera;
scene.screenSpaceCameraController.enableInputs = false; globe.baseColor = C.Color.fromCssColorString('#7f8f63'); globe.depthTestAgainstTerrain = true; globe.maximumScreenSpaceError = 3; globe.tileCacheSize = 160; globe.preloadSiblings = false; globe.preloadAncestors = true;
cam.frustum.near = 0.1; cam.frustum.fov = 62 * R; scene.fog.density = 0.00018; vue.clock.shouldAnimate = true;
const suisse = C.Rectangle.fromDegrees(5.9, 45.75, 10.6, 47.85);
const couches = [
	new C.WebMapTileServiceImageryProvider({ url: 'https://data.geopf.fr/wmts', layer: 'ORTHOIMAGERY.ORTHOPHOTOS', style: 'normal', format: 'image/jpeg', tileMatrixSetID: 'PM', maximumLevel: 19, credit: 'IGN' }),
	new C.UrlTemplateImageryProvider({ url: WMTS + 'ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg', minimumLevel: 8, maximumLevel: 20, rectangle: suisse, credit: new C.Credit('<a href="https://www.swisstopo.admin.ch/" target="_blank">© swisstopo</a>', true) }),
];
// Chaque photo n'est demandée que du bon côté de la frontière (grille de 3 km : 0 dehors, 1 à cheval, 2 en Suisse).
let grille = null; const vide = document.createElement('canvas'); vide.width = vide.height = 1; const cote = (x, y, z) => { if (!grille || z < 13) return '1'; const d = 2 ** (z - 13), l = grille.g[Math.floor(y / d) - grille.y]; return (l && l[Math.floor(x / d) - grille.x]) || '0'; };
couches.forEach((p, i) => { const o = p.requestImage.bind(p); p.requestImage = (x, y, z, r) => cote(x, y, z) === (i ? '0' : '2') ? Promise.resolve(vide) : o(x, y, z, r); });
const calques = [];
let bat = null, arbres = null, voirArbres = true;

// Façades : des fenêtres dessinées sur les murs clairs, éclairées la nuit.
const facades = new C.CustomShader({ uniforms: { u_nuit: { type: C.UniformType.FLOAT, value: 0 } }, varyings: { v_p: C.VaryingType.VEC3, v_n: C.VaryingType.VEC3 },
	vertexShaderText: 'void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput){ v_p=vsInput.attributes.positionMC; v_n=vsInput.attributes.normalMC; }',
	fragmentShaderText: `float ha(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material){
	czm_modelMaterial m=material;
	vec3 n=normalize(v_n);float mur=1.0-smoothstep(0.25,0.4,abs(n.HAUT));
	if(mur>0.5){
		vec2 t=normalize(vec2(-n.B,n.A));vec2 q=vec2(dot(v_p.AB,t)/2.9,v_p.HAUT/3.0);vec2 c=floor(q),f=fract(q);
		float d=length(fwidth(q));float w=step(0.30,f.x)*step(f.x,0.70)*step(0.28,f.y)*step(f.y,0.80);float cadre=step(0.25,f.x)*step(f.x,0.75)*step(0.23,f.y)*step(f.y,0.85)-w;
		float net=1.0-smoothstep(0.35,1.0,d);float r=ha(c+floor(vec2(n.A,n.B)*7.0));
		m.diffuse=mix(m.diffuse,mix(m.diffuse*0.80,vec3(0.16,0.20,0.25),w),net*max(w,cadre*0.8));
		m.diffuse*=mix(1.0,0.86,(1.0-net)*0.5);
		m.emissive+=u_nuit*net*w*step(0.62,r)*mix(vec3(1.0,0.58,0.22),vec3(1.0,0.82,0.55),ha(c+3.1))*0.75;
		m.emissive+=u_nuit*(1.0-net)*vec3(0.20,0.13,0.06)*0.35;
	}
	if(m.diffuse.r>m.diffuse.g*1.35)m.diffuse=mix(m.diffuse,vec3(0.36,0.15,0.10),0.72);
	material.diffuse=m.diffuse*mix(1.0,0.30,u_nuit);material.emissive=m.emissive+m.diffuse*mix(0.24,0.012,u_nuit);
}`.replaceAll('HAUT', 'z').replaceAll('n.A', 'n.x').replaceAll('n.B', 'n.y').replaceAll('v_p.AB', 'v_p.xy') });

// ---------------------------------------------------------------- montures
const MONT = [
	{ nom: 'cheval', f: 'cheval.glb', v: [0, 1.8, 4.2, 9.5], cycle: [3, 1.15, 0.72, 0.52], noms: ['Arrêt', 'Pas', 'Trot', 'Galop'], rec: 6.4, haut: 3.3, oeil: [0, 2.45, 0.25], h: 2.3, tour: 1.5 },
	{ nom: 'loup blanc géant', f: 'loup.glb', v: [0, 2.6, 7.5, 16], cycle: [2.7, 0.86, 0.5, 0.44], noms: ['Arrêt', 'Pas', 'Trot', 'Galop'], rec: 10.5, haut: 5, oeil: [0, 3.7, 1.6], h: 3.5, tour: 1.5 },
	{ nom: 'coupé sport rouge', f: 'voiture1.glb', poste: 'poste1.glb', v: [0, 13.9, 27.8, 55.6], noms: ['Arrêt', '50 kilomètres à l’heure', '100 kilomètres à l’heure', '200 kilomètres à l’heure'], rec: 7, haut: 2.5, oeil: [0.38, 1.03, -0.34], h: 1.1, tour: 1.7 },
	{ nom: 'drone', v: [0, 12, 28, 60], noms: ['Vol stationnaire', 'Vol lent', 'Vol rapide', 'Vol très rapide'], rec: 0, haut: 0, oeil: [0, 0, 0], h: 0, tour: 1.1 },
];
const j = { lon: DEPART.lon * R, lat: DEPART.lat * R, h: 400, sol: null, cap: DEPART.cap * R, v: 0, g: 0, m: 0, saut: -1, phase: 0, tour: 0, pente: 0, interieur: false, vol: 60, pret: false };
const touches = {}; let nuit = false, occupe = false;
const charge = (k) => (MONT[k].attente ||= MONT[k].f ? chargeUn(k) : Promise.resolve());
async function chargeUn(k) { const M = MONT[k]; let mo, de;
	mo = scene.primitives.add(await C.Model.fromGltfAsync({ url: M.f, show: false, incrementallyLoadTextures: false, minimumPixelSize: 0 }));
	if (M.poste) { de = scene.primitives.add(await C.Model.fromGltfAsync({ url: M.poste, show: false })); }
	const pret = (x) => x.ready ? Promise.resolve() : new Promise((o) => x.readyEvent.addEventListener(o)); // loin sous terre le temps de se préparer
	const cache = C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromRadians(j.lon, j.lat, -300)); for (const x of [mo, de]) if (x) { x.modelMatrix = cache; x.show = true; await pret(x); x.show = false; }
	if (M.cycle) ['arret', 'pas', 'trot', 'galop'].concat(k === 0 ? ['saut'] : []).forEach((n, i) => { (M.anim ||= {})[n] = { name: n }; });
	if (M.poste) { M.roues = [0, 1, 2, 3].map((i) => mo.getNode('Roue' + i)).filter(Boolean).map((n) => [n, C.Matrix4.clone(n.matrix)]); for (const n of ['Volant', 'Aiguille0', 'Aiguille1']) { const x = de.getNode(n); if (x) (M.pieces ||= {})[n] = [x, C.Matrix4.clone(x.matrix)]; } }
	M.modele = mo; M.dedans = de; ombre(M); }
let animee = '';
function allure(M, n) { const cle = j.m + n; if (animee === cle) return; animee = cle; const a = M.modele.activeAnimations; a.removeAll(); a.animateWhilePaused = true;
	a.add({ name: n, loop: C.ModelAnimationLoop.REPEAT, animationTime: () => n === 'saut' ? borne(j.saut, 0, 0.999) : j.phase % 1 }); }

// ---------------------------------------------------------------- sol, ponts, murs
const _c = new C.Cartographic(), deplace = (lon, lat, cap, d, lateral = 0) => { const e = Math.sin(cap) * d + Math.cos(cap) * lateral, n = Math.cos(cap) * d - Math.sin(cap) * lateral; return [lon + e / (6378137 * Math.cos(lat)), lat + n / 6367000]; };
const terrain = (lon, lat) => { _c.longitude = lon; _c.latitude = lat; _c.height = 0; return globe.getHeight(_c); };
// Hauteur des toits : chaque tuile de bâtiments proche est rangée une seule fois dans des cases de dix mètres.
const index = new WeakMap(), _q = new C.Cartesian3(), _t = [new C.Cartesian3(), new C.Cartesian3(), new C.Cartesian3()], CASE = 10;
function range(tuile) {
	const mo = tuile.content && tuile.content._model; if (!mo || !mo.ready) return; const e = C.Transforms.eastNorthUpToFixedFrame(tuile.contentBoundingVolume.boundingSphere.center), inv = C.Matrix4.inverseTransformation(e, new C.Matrix4()), T = [], cases = new Map(), m = new C.Matrix4();
	C.ModelReader.forEachPrimitive(mo, {}, (rp, p, instances) => { const at = p.attributes.find((x) => x.semantic === 'POSITION'); if (!at || !p.indices) return; const V = C.ModelReader.readAttributeAsTypedArray(at), I = C.ModelReader.readIndicesAsTypedArray(p.indices); if (!V || !I) return; const pas = V.length / at.count;
		for (const q of instances) { C.Matrix4.multiply(inv, q.transform, m); const n = at.count, L = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const x = V[i * pas], y = V[i * pas + 1], z = V[i * pas + 2]; for (let k = 0; k < 3; k++) L[i * 3 + k] = m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]; }
			for (let i = 0; i < I.length; i += 3) { const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, ax = L[a], ay = L[a + 1], bx = L[b], by = L[b + 1], cx = L[c], cy = L[c + 1]; if (Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) < 0.02) continue; // mur vertical
				const k = T.length; T.push(ax, ay, L[a + 2], bx, by, L[b + 2], cx, cy, L[c + 2]); const X1 = Math.floor(Math.max(ax, bx, cx) / CASE), Y1 = Math.floor(Math.max(ay, by, cy) / CASE); for (let X = Math.floor(Math.min(ax, bx, cx) / CASE); X <= X1; X++) for (let Y = Math.floor(Math.min(ay, by, cy) / CASE); Y <= Y1; Y++) { const g = X * 65536 + Y, l = cases.get(g); if (l) l.push(k); else cases.set(g, [k]); } } } });
	const h0 = C.Cartographic.fromCartesian(tuile.contentBoundingVolume.boundingSphere.center).height; index.set(tuile, { inv, T: new Float32Array(T), cases, h0 });
}
// Une tuile par image au plus, la plus proche d'abord.
function rangeProches() { if (!bat || !bat.show) return; let m = null, d = 260; for (const t of bat._selectedTiles) { if (index.has(t)) continue; const b = t.contentBoundingVolume.boundingSphere, e = C.Cartesian3.distance(b.center, P) - b.radius; if (e < d) { d = e; m = t; } } if (m) try { range(m); } catch (e) { index.set(m, { cases: new Map() }); console.warn(e); } }
function hauteur(tuiles, lon, lat) { if (!tuiles || !tuiles.show) return undefined; let h; const w = C.Cartesian3.fromRadians(lon, lat, j.h || 400, undefined, _q), W = _t[0];
	for (const t of tuiles._selectedTiles) { const b = t.contentBoundingVolume.boundingSphere, i = index.get(t); if (!i || !i.inv || C.Cartesian3.distance(b.center, w) > b.radius + 400) continue; C.Matrix4.multiplyByPoint(i.inv, w, W); const x = W.x, y = W.y, l = i.cases.get(Math.floor(x / CASE) * 65536 + Math.floor(y / CASE)); if (!l) continue; const T = i.T;
		for (const k of l) { const ax = T[k], ay = T[k + 1], bx = T[k + 3] - ax, by = T[k + 4] - ay, cx = T[k + 6] - ax, cy = T[k + 7] - ay, D = bx * cy - cx * by, u = ((x - ax) * cy - cx * (y - ay)) / D, v = (bx * (y - ay) - (x - ax) * by) / D; if (u < 0 || v < 0 || u + v > 1) continue; const z = T[k + 2] + u * (T[k + 5] - T[k + 2]) + v * (T[k + 8] - T[k + 2]) + i.h0; if (h === undefined || z > h) h = z; } }
	return h; }
let pont = -1e4, pontT = 0, murT = 0;
// Un lac est le seul terrain parfaitement plat sur quatre-vingts mètres.
function eau(lon, lat) { const h = terrain(lon, lat); if (h === undefined) return false; for (let a = 0; a < 4; a++) { const [x, y] = deplace(lon, lat, a * Math.PI / 2 + 0.4, 40), t = terrain(x, y); if (t === undefined || Math.abs(t - h) > 0.012) return false; } return true; }
function sol(lon, lat) { const t = terrain(lon, lat); if (t === undefined) return j.sol; return pont > t && pont < j.h + 2.2 ? pont : t; }

// ---------------------------------------------------------------- ponts routiers et passerelles (swissTLM3D, Suisse romande)
const PC = 0.012, casesPonts = new Map(), pontsPoses = new Map(); let pontCase = '';
const clePont = (lon, lat) => Math.floor(lon / PC) + '/' + Math.floor(lat / PC);
function rangePonts(L) { for (const q of L) { const p = []; let x = 0, y = 0, z = 0; for (let i = 2; i < q.length; i += 3) { x += q[i]; y += q[i + 1]; z += q[i + 2]; p.push([x / 1e6, y / 1e6, z / 10]); } const o = { l: q[0] / 20, g: q[1], p }, vu = new Set(); o.maison = clePont(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) for (let k = 0; k <= 8; k++) vu.add(clePont(p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / 8, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / 8)); for (const c of vu) { if (!casesPonts.has(c)) casesPonts.set(c, []); casesPonts.get(c).push(o); } } pontCase = ''; }
function hauteurPont(lon, lat) { lon /= R; lat /= R; let h = -1e4; const kx = 111320 * Math.cos(lat * R); for (const o of casesPonts.get(clePont(lon, lat)) || []) for (let i = 1; i < o.p.length; i++) { const a = o.p[i - 1], b = o.p[i], ax = (a[0] - lon) * kx, ay = (a[1] - lat) * 111200, bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * 111200, n = bx * bx + by * by, t = n ? borne(-(ax * bx + ay * by) / n, 0, 1) : 0; if (Math.hypot(ax + t * bx, ay + t * by) < o.l + 0.4) { const y = a[2] + (b[2] - a[2]) * t; if (y > h && y < j.h + 2.2) h = y; } } return h; }
function posePonts() { const X = Math.floor(j.lon / R / PC), Y = Math.floor(j.lat / R / PC), c = X + '/' + Y; if (c === pontCase || !casesPonts.size) return; pontCase = c; const garde = new Set(); for (let x = X - 2; x <= X + 2; x++) for (let y = Y - 2; y <= Y + 2; y++) garde.add(x + '/' + y);
	for (const [k, p] of pontsPoses) if (!garde.has(k)) { if (p) scene.primitives.remove(p); pontsPoses.delete(k); } for (const k of garde) if (!pontsPoses.has(k)) pontsPoses.set(k, batitPonts(k)); }
function refaitPonts() { for (const p of pontsPoses.values()) if (p) scene.primitives.remove(p); pontsPoses.clear(); pontCase = ''; }
function batitPonts(cle) {
	const V = [[], []], N = [[], []], q = (k, a, b, c, d) => { const u = C.Cartesian3.subtract(b, a, new C.Cartesian3()), v = C.Cartesian3.subtract(c, a, new C.Cartesian3()), n = C.Cartesian3.normalize(C.Cartesian3.cross(u, v, new C.Cartesian3()), new C.Cartesian3()); for (const p of [a, b, c, b, d, c]) { V[k].push(p.x, p.y, p.z); N[k].push(n.x, n.y, n.z); } };
	for (const o of casesPonts.get(cle) || []) { if (o.maison !== cle || o.p.length < 2) continue; let av = null; const kx = 111320 * Math.cos(o.p[0][1] * R), e = o.l > 2.5 ? 1.3 : 0.6;
		for (let i = 0; i < o.p.length; i++) { const p = o.p[i], a = o.p[Math.max(0, i - 1)], b = o.p[Math.min(o.p.length - 1, i + 1)]; let dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * 111200; const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n; const P3 = (s, h, m = 1) => C.Cartesian3.fromDegrees(p[0] - dy * s * o.l * m / kx, p[1] + dx * s * o.l * m / 111200, p[2] + h); const c = { g: P3(1, 0), d: P3(-1, 0), gb: P3(1, -e), db: P3(-1, -e), gh: P3(1, 0.95), dh: P3(-1, 0.95) };
			if (av) { q(0, av.d, c.d, av.g, c.g); q(1, av.g, c.g, av.gb, c.gb); q(1, c.d, av.d, c.db, av.db); q(1, av.gb, c.gb, av.db, c.db); if (o.l > 1) { q(1, av.gh, c.gh, av.g, c.g); q(1, c.dh, av.dh, c.d, av.d); } } av = c; } }
	if (!V[0].length) return null; const T = nuit ? [[0.05, 0.055, 0.075], [0.09, 0.095, 0.12]] : [[0.40, 0.40, 0.41], [0.68, 0.67, 0.63]];
	const inst = [0, 1].map((k) => { const v = new Float64Array(V[k]); return new C.GeometryInstance({ geometry: new C.Geometry({ attributes: { position: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: v }), normal: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: new Float32Array(N[k]) }) }, primitiveType: C.PrimitiveType.TRIANGLES, boundingSphere: C.BoundingSphere.fromVertices(V[k]) }), attributes: { color: new C.ColorGeometryInstanceAttribute(...T[k], 1) } }); });
	return scene.primitives.add(new C.Primitive({ geometryInstances: inst, appearance: new C.PerInstanceColorAppearance({ translucent: false, closed: false, flat: false }), asynchronous: false }));
}

// ---------------------------------------------------------------- un pas de jeu
const enu = new C.Matrix4(), hpr = new C.HeadingPitchRoll(), P = new C.Cartesian3(), camP = new C.Cartesian3(), camD = new C.Cartesian3(), camU = new C.Cartesian3(), rot = new C.Matrix3(), m4 = new C.Matrix4(); let recul = 1, pas = 0;
function pasDeJeu(dt) {
	const M = MONT[j.m], drone = j.m === 3, auto = !!M.poste; dt = Math.min(dt, 0.1);
	const cible = M.v[j.g]; j.v += borne(cible - j.v, -(auto ? 17 : 9) * dt, (auto ? 9.5 : 5) * dt);
	let t = (touches.ArrowRight ? 1 : 0) - (touches.ArrowLeft ? 1 : 0); j.tour += (t - j.tour) * Math.min(1, dt * 6);
	const vire = auto ? j.tour * M.tour * Math.min(1, 9 / Math.max(j.v, 0.1)) * borne(j.v / 3, 0, 1) : j.tour * M.tour; j.cap = C.Math.zeroToTwoPi(j.cap + vire * dt);
	if (j.v > 0.05) {
		const [lo, la] = deplace(j.lon, j.lat, j.cap, j.v * dt); murT -= dt;
		if (!drone && murT <= 0) { murT = 0.09; const [a, b] = deplace(j.lon, j.lat, j.cap, (auto ? 2.4 : 1.7) + j.v * 0.22), h = hauteur(bat, a, b); if (h !== undefined && h > j.h + 1.5) { j.v = 0; j.g = 0; coup(140, 0.35, 0.3); dire('Un bâtiment : tournez avec les flèches.'); allureTexte(); }
			else if (hauteurPont(a, b) < -9e3 && pont < -9e3 && eau(a, b) && !eau(j.lon, j.lat)) { j.v = 0; j.g = 0; dire('L’eau du lac : tournez avec les flèches.'); } }
		if (j.v > 0) { j.lon = lo; j.lat = la; }
	}
	pontT -= dt; if (pontT <= 0) { pontT = 0.12; const [a, b] = deplace(j.lon, j.lat, j.cap, j.v * 0.1); pont = hauteurPont(a, b); posePonts(); }
	const s = sol(j.lon, j.lat); if (s !== null && s !== undefined) { if (j.sol === null || Math.abs(s - j.sol) > 25) j.sol = s; else j.sol += (s - j.sol) * Math.min(1, dt * 14); }
	const base = j.sol ?? 400;
	if (drone) { j.vol = borne(j.vol + ((touches.PageUp ? 1 : 0) - (touches.PageDown ? 1 : 0)) * dt * Math.max(12, j.vol * 0.6), 3, 4000); j.h = base + j.vol; }
	else { let bond = 0; if (j.saut >= 0) { j.saut += dt / 0.9; if (j.saut >= 1) { j.saut = -1; coup(90, 0.2, 0.35, 0.2); } else bond = Math.sin(j.saut * Math.PI) * 1.5; } j.h = base + bond; }
	// pente sous les pieds
	const dp = auto ? 1.4 : 1.1, [x1, y1] = deplace(j.lon, j.lat, j.cap, dp), [x2, y2] = deplace(j.lon, j.lat, j.cap, -dp), h1 = sol(x1, y1), h2 = sol(x2, y2); j.pente += ((drone || h1 == null || h2 == null ? 0 : borne(Math.atan2(h1 - h2, 2 * dp), -0.6, 0.6)) - j.pente) * Math.min(1, dt * 6);
	C.Cartesian3.fromRadians(j.lon, j.lat, j.h, undefined, P);
	if (M.modele) {
		hpr.heading = j.cap - Math.PI / 2; hpr.pitch = j.pente; hpr.roll = 0; const mm = C.Transforms.headingPitchRollToFixedFrame(P, hpr, C.Ellipsoid.WGS84, C.Transforms.eastNorthUpToFixedFrame, m4);
		const de = j.interieur; M.modele.modelMatrix = C.Matrix4.clone(mm, M.modele.modelMatrix); M.modele.show = !(de && auto) && !(de && j.m < 2);
		if (M.dedans) { M.dedans.show = de; M.dedans.modelMatrix = C.Matrix4.clone(mm, M.dedans.modelMatrix); }
		if (M.cycle) { const g = j.v < 0.3 ? 0 : j.v < (M.v[1] + M.v[2]) / 2 ? 1 : j.v < (M.v[2] + M.v[3]) / 2 ? 2 : 3, av = j.phase; j.phase += dt / M.cycle[g] * (g ? borne(j.v / M.v[g], 0.6, 1.3) : 1); allure(M, j.saut >= 0 && j.m === 0 ? 'saut' : ['arret', 'pas', 'trot', 'galop'][g]);
			if (g && j.saut < 0) { const n = g === 3 ? 3 : g === 2 ? 2 : 4; if (Math.floor(av * n) !== Math.floor(j.phase * n)) coup(700, 0.07, j.m ? 0.05 : 0.13, 0.5); } }
		if (M.roues && !de) { pas += j.v * dt / 0.36; M.roues.forEach(([n, o], i) => { C.Matrix3.fromRotationX(pas, rot); const r = C.Matrix4.fromRotationTranslation(rot); n.matrix = C.Matrix4.multiply(o, r, new C.Matrix4()); }); }
		if (M.pieces && de) { const tourne = (n, a) => { const p = M.pieces[n]; if (p) p[0].matrix = C.Matrix4.multiply(p[1], C.Matrix4.fromRotationTranslation(C.Matrix3.fromRotationZ(a)), new C.Matrix4()); }; const k = j.v * 3.6; tourne('Volant', j.tour * 1.3); tourne('Aiguille0', (225 - 270 * borne(k / 280, 0, 1)) * R); tourne('Aiguille1', (225 - 270 * borne(regime() / 9, 0, 1)) * R); }
	}
	if (moteur) { const r = regime(), t0 = son.currentTime; moteur.g.gain.setTargetAtTime(auto ? 0.022 + 0.02 * borne(j.v / 40, 0, 1) : 0, t0, 0.1); moteur.o.frequency.setTargetAtTime(28 + r * 17, t0, 0.06); moteur.p.frequency.setTargetAtTime(14 + r * 8.5, t0, 0.06); }
	camera(M, dt, auto, drone);
}
function regime() { const k = j.v * 3.6, L = [0, 50, 90, 135, 180, 240]; for (let i = 0; i < 5; i++) if (k <= L[i + 1]) return (i ? 4.2 : 1) + (7.4 - (i ? 4.2 : 1)) * (k - L[i]) / (L[i + 1] - L[i]); return 7.6; }
let camCap = null, recT = 0;
function camera(M, dt, auto, drone) {
	const de = j.interieur && !drone; if (camCap === null) camCap = j.cap; camCap += C.Math.negativePiToPi(j.cap - camCap) * (de || drone ? 1 : Math.min(1, dt * 4.5));
	C.Transforms.eastNorthUpToFixedFrame(P, C.Ellipsoid.WGS84, enu); let ox, oy, oz, pi = -0.12, regard = camCap;
	if (de) { const [g, u, a] = M.oeil, c = Math.cos(j.pente), s = Math.sin(j.pente), av = a * c - u * s; ox = Math.sin(j.cap) * av - Math.cos(j.cap) * g; oy = Math.cos(j.cap) * av + Math.sin(j.cap) * g; oz = u * c + a * s; pi = j.pente - (auto ? 0.19 : 0.10); regard = j.cap + (auto ? j.tour * 0.10 : 0); }
	else if (drone) { ox = oy = oz = 0; pi = -borne(0.10 + j.vol / 2600, 0.10, 0.55); }
	else {
		// la caméra se rapproche si un mur passe derrière nous
		recT -= dt; if (recT <= 0 && (j.v > 0.05 || Math.abs(j.tour) > 0.01 || recT < -1.5)) { recT = 0.18; const [a, b] = deplace(j.lon, j.lat, camCap, -M.rec * 0.95), h = hauteur(bat, a, b); recul = h !== undefined && h > j.h + M.haut - 0.6 ? 0.42 : 1; }
		M.r = (M.r ?? 1) + (recul - (M.r ?? 1)) * Math.min(1, dt * 5); const d = M.rec * M.r; ox = -Math.sin(camCap) * d; oy = -Math.cos(camCap) * d; oz = M.haut * (0.7 + 0.3 * M.r); const [a, b] = deplace(j.lon, j.lat, camCap, -d), t = terrain(a, b); if (t !== undefined) oz = Math.max(oz, t + 1.2 - j.h); pi = Math.atan2(M.h * 0.72 - oz, d + 3.5); }
	C.Matrix4.multiplyByPoint(enu, new C.Cartesian3(ox, oy, oz), camP); const c = Math.cos(pi), s = Math.sin(pi);
	C.Matrix4.multiplyByPointAsVector(enu, new C.Cartesian3(Math.sin(regard) * c, Math.cos(regard) * c, s), camD); C.Matrix4.multiplyByPointAsVector(enu, new C.Cartesian3(-Math.sin(regard) * s, -Math.cos(regard) * s, c), camU);
	cam.setView({ destination: camP, orientation: { direction: camD, up: camU } });
}
const allureTexte = () => { const M = MONT[j.m]; $('allure').textContent = `${M.nom[0].toUpperCase() + M.nom.slice(1)}${M.poste ? '' : ', ' + M.noms[j.g].toLowerCase()}, ${Math.round(j.v * 3.6)} km/h, altitude ${Math.round(j.h - ondul)} m`; };
// Le relief de swisstopo donne directement l'altitude suisse.
const ondul = 0;

// ---------------------------------------------------------------- rues et lieux
let rue = '', commune = '', rueP = null;
async function ouSuisJe(parle) {
	const lon = j.lon / R, lat = j.lat / R; if (!parle && rueP && Math.hypot((lon - rueP[0]) * 77000, (lat - rueP[1]) * 111000) < 18) return; rueP = [lon, lat];
	try {
		const d = 0.004, u = `https://api3.geo.admin.ch/rest/services/all/MapServer/identify?geometry=${lon},${lat}&geometryType=esriGeometryPoint&layers=all:ch.swisstopo.amtliches-strassenverzeichnis&tolerance=30&mapExtent=${lon - d},${lat - d},${lon + d},${lat + d}&imageDisplay=1000,1000,96&sr=4326&returnGeometry=true&geometryFormat=geojson&lang=fr`;
		const L = (await (await fetch(u)).json()).results || []; let mieux = 1e9, q = null;
		for (const e of L) { const g = e.geometry; if (!g) continue; for (const l of g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : []) for (let i = 1; i < l.length; i++) { const ax = (l[i - 1][0] - lon) * 77000, ay = (l[i - 1][1] - lat) * 111000, bx = (l[i][0] - lon) * 77000, by = (l[i][1] - lat) * 111000, n = (bx - ax) ** 2 + (by - ay) ** 2, t = n ? borne(-(ax * (bx - ax) + ay * (by - ay)) / n, 0, 1) : 0, x = Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)); if (x < mieux) { mieux = x; q = e; } } }
		const p = q && (q.properties || q.attributes), r = p && mieux < 22 ? p.stn_label.replace(/[A-ZÀ-Þ]{3,}/g, (x) => x[0] + x.slice(1).toLowerCase()).replace(/-(De|Du|Des|La|Le|Les)-/g, (x) => x.toLowerCase()) : ''; commune = p ? p.com_name : '';
		if (r !== rue) { rue = r; if (r && !parle) dire(r); } $('lieu').textContent = (rue || 'Hors des rues') + (commune ? ', ' + commune : '');
	} catch (e) { /* service momentanément muet */ }
	if (parle) { const N = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'][Math.round(j.cap / R / 45) % 8]; dire(`${rue || 'Hors des rues'}${commune ? ', commune de ' + commune : ''}. Altitude ${Math.round(j.h - ondul)} mètres. Vous regardez vers ${/^[aeio]/.test(N) ? 'l’' : 'le '}${N}.`, true); }
}
// ---------------------------------------------------------------- voyages
async function aller(lon, lat, nom, cap) {
	if (occupe) return; occupe = true; dire('En route vers ' + nom + '…'); j.v = 0; j.g = 0; j.saut = -1;
	try { const [q] = await C.sampleTerrainMostDetailed(vue.terrainProvider, [C.Cartographic.fromDegrees(lon, lat)]); j.sol = q.height ?? 450; } catch (e) { j.sol = 450; }
	j.lon = lon * R; j.lat = lat * R; pont = -1e4; if (cap !== undefined) j.cap = cap * R; camCap = null; rueP = null; rue = commune = ''; $('lieu').textContent = nom; j.h = j.sol + 90; pont = hauteurPont(j.lon, j.lat); if (pont > j.sol) j.sol = pont; j.h = j.sol; pontT = 0; occupe = false;
	// on ne reste pas dans un bâtiment : recherche d'une place libre autour
	const t0 = performance.now(); const libre = () => { if (!bat || j.m === 3) return; if (!bat.tilesLoaded && performance.now() - t0 < 6000) return setTimeout(libre, 300); for (let r = 0; r < 90; r += 6) for (let a = 0; a < (r ? 8 : 1); a++) { const [x, y] = deplace(lon * R, lat * R, a * Math.PI / 4, r), h = hauteur(bat, x, y), t = terrain(x, y); if (h === undefined || t === undefined || h < Math.max(t, r ? -1e4 : pont) + 1) { if (r) { j.lon = x; j.lat = y; j.sol = null; } return; } } }; if (j.v === 0) setTimeout(libre, 900);
	dire(nom + '. Bonne balade !'); setTimeout(() => ouSuisJe(false), 1500);
}
let attend = 0; $('recherche').addEventListener('input', () => { clearTimeout(attend); attend = setTimeout(cherche, 300); });
$('recherche').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const b = $('trouve').querySelector('button'); if (b) b.click(); } });
async function cherche() { const t = $('recherche').value.trim(), z = $('trouve'); if (t.length < 2) { z.replaceChildren(); return; }
	try { const r = await (await fetch('https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&sr=4326&limit=7&lang=fr&searchText=' + encodeURIComponent(t))).json(); if ($('recherche').value.trim() !== t) return;
		z.replaceChildren(...r.results.map((x) => { const b = document.createElement('button'); const d = new DOMParser().parseFromString(x.attrs.label, 'text/html'); b.textContent = d.body.textContent.trim(); b.onclick = () => { $('voyage').close(); aller(x.attrs.lon, x.attrs.lat, b.textContent); }; return b; })); if (!r.results.length) z.textContent = 'Aucun lieu trouvé.'; } catch (e) { z.textContent = 'La recherche ne répond pas.'; } }

// ---------------------------------------------------------------- cartes (Carte nationale)
const images = new Map(); function tuile(z, x, y, fait) { const k = z + '/' + x + '/' + y; let i = images.get(k); if (!i) { i = new Image(); i.crossOrigin = 'anonymous'; i.onload = fait; i.src = `${WMTS}ch.swisstopo.pixelkarte-farbe/default/current/3857/${k}.jpeg`; images.set(k, i); if (images.size > 500) images.delete(images.keys().next().value); } return i.complete && i.naturalWidth ? i : null; }
const merc = (lon, lat) => [(lon / 360 + 0.5), (0.5 - Math.log(Math.tan(Math.PI / 4 + lat * R / 2)) / (2 * Math.PI))], inv = (x, y) => [(x - 0.5) * 360, (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / R];
function dessine(cv, cx, cy, z, refaire) { const c = cv.getContext('2d'), W = cv.width, H = cv.height, zi = Math.min(18, Math.floor(z)), s = 256 * 2 ** (z - zi), n = 2 ** zi; c.fillStyle = '#dfe6d8'; c.fillRect(0, 0, W, H);
	const x0 = cx * n - W / 2 / s, y0 = cy * n - H / 2 / s; for (let x = Math.floor(x0); x <= x0 + W / s; x++) for (let y = Math.floor(y0); y <= y0 + H / s; y++) { const i = tuile(zi, x, y, refaire); if (i) c.drawImage(i, (x - x0) * s, (y - y0) * s, s + 0.6, s + 0.6); }
	const [mx, my] = merc(j.lon / R, j.lat / R); c.save(); c.translate((mx * n - x0) * s, (my * n - y0) * s); c.rotate(j.cap); c.beginPath(); c.moveTo(0, -19); c.lineTo(12, 13); c.lineTo(0, 6); c.lineTo(-12, 13); c.closePath(); c.fillStyle = '#e4002b'; c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); c.fill(); c.restore(); }
const pl = { x: 0, y: 0, z: 14 }, plan = $('plan'); let planD = 0; const dessinePlan = () => { if (!planD && $('carte').open) planD = requestAnimationFrame(() => { planD = 0; dessine(plan, pl.x, pl.y, pl.z, dessinePlan); }); };
function ouvreCarte() { $('carte').showModal(); const r = plan.getBoundingClientRect(); plan.width = r.width * 1.5; plan.height = r.height * 1.5; [pl.x, pl.y] = merc(j.lon / R, j.lat / R); pl.z = 15; plan.focus(); dessinePlan(); dire('Carte. Cliquez pour vous y rendre.'); }
const ech = () => 1.5 / (256 * 2 ** pl.z), zoom = (d) => { pl.z = borne(pl.z + d, 8, 19); dessinePlan(); }; let gl = null;
plan.addEventListener('pointerdown', (e) => { gl = [e.clientX, e.clientY, 0]; plan.setPointerCapture(e.pointerId); });
plan.addEventListener('pointermove', (e) => { if (!gl) return; const dx = e.clientX - gl[0], dy = e.clientY - gl[1]; pl.x -= dx * ech(); pl.y -= dy * ech(); gl = [e.clientX, e.clientY, gl[2] + Math.abs(dx) + Math.abs(dy)]; dessinePlan(); });
plan.addEventListener('pointerup', (e) => { const c = gl && gl[2] < 6; gl = null; if (!c) return; const r = plan.getBoundingClientRect(), [lon, lat] = inv(pl.x + (e.clientX - r.left - r.width / 2) * ech(), pl.y + (e.clientY - r.top - r.height / 2) * ech()); $('carte').close(); aller(lon, lat, 'Lieu choisi sur la carte'); });
plan.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 0.5 : -0.5); }, { passive: false });
plan.addEventListener('keydown', (e) => { const p = 80 * ech(); if (e.key.startsWith('Arrow')) { pl.x += (e.key === 'ArrowRight' ? p : e.key === 'ArrowLeft' ? -p : 0); pl.y += (e.key === 'ArrowDown' ? p : e.key === 'ArrowUp' ? -p : 0); e.preventDefault(); dessinePlan(); } else if (e.key === '+') zoom(1); else if (e.key === '-') zoom(-1); else if (e.key === 'Enter') { const [a, b] = inv(pl.x, pl.y); $('carte').close(); aller(a, b, 'Lieu choisi sur la carte'); } });
$('plus').onclick = () => zoom(1); $('moins').onclick = () => zoom(-1); $('mini').onclick = ouvreCarte;

// ---------------------------------------------------------------- jour et nuit
function pose(n) {
	nuit = n; vue.clock.currentTime = C.JulianDate.fromIso8601(n ? '2026-12-23T22:20:00Z' : '2026-06-21T09:40:00Z'); facades.setUniform('u_nuit', n ? 1 : 0);
	for (const l of calques) { l.brightness = n ? 0.20 : 1; l.saturation = n ? 0.55 : 1; l.hue = n ? 0.0 : 0; }
	scene.light = n ? new C.DirectionalLight({ direction: C.Cartesian3.normalize(C.Cartesian3.negate(C.Cartesian3.add(P, new C.Cartesian3(2e6, 2e6, 0), new C.Cartesian3()), new C.Cartesian3()), new C.Cartesian3()), color: new C.Color(0.55, 0.68, 1), intensity: 0.55 }) : new C.SunLight({ intensity: 2.6 });
	scene.skyAtmosphere.show = globe.showGroundAtmosphere = !n; scene.fog.enabled = !n; scene.backgroundColor = C.Color.fromCssColorString('#050a18'); for (const M of MONT) ombre(M); scene.fog.minimumBrightness = n ? 0.0 : 0.03; if (arbres) arbres.style = teinteArbres(); refaitPonts();
}
const ombre = (M) => { for (const m of [M.modele, M.dedans]) if (m) m.imageBasedLighting.imageBasedLightingFactor = nuit ? new C.Cartesian2(0.10, 0.10) : new C.Cartesian2(1, 1); };
const teinteArbres = () => new C.Cesium3DTileStyle({ color: nuit ? "color('#4a5a78')" : "color('#ffffff')" });

// ---------------------------------------------------------------- commandes
function commande(k) {
	const M = MONT[j.m]; if (k === 'ArrowUp' || k === 'ArrowDown') { const g = borne(j.g + (k === 'ArrowUp' ? 1 : -1), 0, 3); if (g !== j.g) { j.g = g; dire(M.noms[g]); } }
	else if (k === ' ') { if (j.m === 0 && j.saut < 0) { j.saut = 0; coup(900, 0.08, 0.1); } else if (j.m === 1) hurle(); else if (M.poste) coup(420, 0.5, 0.15); }
	else if (k === 'v') change((voulu + 1) % 4); else if (k === 'f') { if (j.m < 3) { j.interieur = !j.interieur; dire(j.interieur ? (M.poste ? 'Au volant.' : 'Vue du cavalier.') : 'Vue de derrière.'); } }
	else if (k === 'y') setTimeout(() => { $('voyage').showModal(); $('recherche').value = ''; $('trouve').replaceChildren(); $('recherche').focus(); }, 0); else if (k === 'm') ouvreCarte(); else if (k === 'i') ouSuisJe(true);
	else if (k === 'z') { pose(!nuit); dire(nuit ? 'La nuit tombe. La lune est levée.' : 'Le jour se lève.'); }
	else if (k === 'o') { voirArbres = !voirArbres; if (voirArbres && qualite === 0) { qualite = 1; choisie = true; } regle(); dire(voirArbres ? 'Arbres visibles.' : 'Arbres masqués.'); }
	else if (k === 'q') { qualite = (qualite + 1) % NIVEAUX.length; choisie = true; try { localStorage.setItem('qualite', qualite); } catch (e) { /* rien */ } regle(); dire('Image ' + NIVEAUX[qualite].nom + '.'); }
	else if (k === 's') { voix = !voix; try { localStorage.setItem('voix', voix ? 'oui' : 'non'); } catch (e) { /* rien */ } dire(voix ? 'Voix activée.' : 'Voix coupée.', true); }
}
function hurle() { if (!son) return; const t = son.currentTime, o = son.createOscillator(), g = son.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(260, t); o.frequency.linearRampToValueAtTime(560, t + 0.7); o.frequency.setValueAtTime(560, t + 1.6); o.frequency.linearRampToValueAtTime(300, t + 2.7); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.5); g.gain.linearRampToValueAtTime(0, t + 2.7); o.connect(g); g.connect(son.destination); o.start(); o.stop(t + 2.8); }
let voulu = 0;
async function change(k) { voulu = k; if (MONT[k].f && !MONT[k].modele) dire('Un instant : ' + MONT[k].nom + ' arrive.'); try { await charge(k); } catch (e) { MONT[k].attente = null; dire('Cette monture ne se charge pas.'); return; } if (voulu !== k) return; const a = MONT[j.m]; if (a.modele) a.modele.show = false; if (a.dedans) a.dedans.show = false; if (k === 3) j.vol = 60; j.m = k; j.v = 0; j.g = 0; j.interieur = false; animee = ''; dire('Vous voyagez avec : ' + MONT[k].nom + '.' + (MONT[k].poste ? ' F pour voir le volant.' : k === 3 ? ' Page haut et page bas pour l’altitude.' : '')); }
const norme = (e) => e.key.length === 1 ? e.key.toLowerCase() : e.key;
addEventListener('keydown', (e) => { if (!j.pret || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return; const k = norme(e); if (k === 'Tab' || (k === ' ' || k === 'Enter') && document.activeElement?.tagName === 'BUTTON' && document.activeElement.matches(':focus-visible')) return; if (k.startsWith('Arrow') || k.startsWith('Page') || k === ' ') e.preventDefault(); touches[k] = true; if (!e.repeat) commande(k); });
addEventListener('keyup', (e) => { touches[norme(e)] = false; }); addEventListener('blur', () => { for (const k in touches) touches[k] = false; });
for (const b of document.querySelectorAll('[data-t]')) { const k = b.dataset.t, c = k === 'ArrowLeft' || k === 'ArrowRight'; if (c) { b.onpointerdown = () => { touches[k] = true; }; b.onpointerup = b.onpointerleave = () => { touches[k] = false; }; } else b.onclick = () => { commande(k); b.blur(); }; }
for (const b of document.querySelectorAll('[data-ferme]')) b.onclick = () => b.closest('dialog').close();

// ---------------------------------------------------------------- boucle et qualité
const NIVEAUX = [ // échelle, lissage, sol, bâtiments, arbres
	{ nom: 'légère', e: 0.6, l: 1, s: 6, b: 60, a: 0, db: 1800, da: 0 }, { nom: 'rapide', e: 0.8, l: 1, s: 4.2, b: 40, a: 70, db: 2800, da: 500 }, { nom: 'normale', e: 1, l: 2, s: 3, b: 26, a: 44, db: 4500, da: 1000 }, { nom: 'belle', e: 1, l: 4, s: 1.8, b: 16, a: 20, db: 9000, da: 2500 }];
let av = performance.now(), im = 0, tq = av, tl = 0, lent = 0, qualite = matchMedia('(pointer:coarse)').matches ? 1 : 2, choisie = false, calme = 0, vuP = '';
try { const q = localStorage.getItem('qualite'); if (NIVEAUX[q]) { qualite = +q; choisie = true; } } catch (e) { /* rien */ }
scene.preUpdate.addEventListener(() => {
	const t = performance.now(), dt = (t - av) / 1000; av = t; if (!j.pret || occupe) return; if (dt > 4) { im = 0; tq = t; } pasDeJeu(dt); rangeProches(); im++;
	if (t - tl > 900) { tl = t; allureTexte(); if (j.m !== 3) ouSuisJe(false); const [x, y] = merc(j.lon / R, j.lat / R), c = [x.toFixed(8), y.toFixed(8), j.cap.toFixed(2)] + ''; if (!$('carte').open && c !== vuP) { dessine($('mini'), x, y, 17.4, () => { vuP = ''; }); vuP = c; } }
	// à l'arrêt, une fois le décor arrivé, vingt images par seconde suffisent
	calme = j.v < 0.05 && !Object.values(touches).some(Boolean) && Math.abs(j.tour) < 0.01 && j.saut < 0 && globe.tilesLoaded ? calme + dt : 0; const repos = calme > 2; if (repos !== !!vue.targetFrameRate) { vue.targetFrameRate = repos ? 20 : undefined; im = 0; tq = t; }
	if (t - tq > 3000) { const f = im * 1000 / (t - tq); tq = t; im = 0; window.__ips = f; lent = f < 27 && !repos ? lent + 1 : 0; if (lent > 1 && !choisie && !window.__fixe && qualite > 0) { lent = 0; qualite--; regle(); } }
});
// Au-delà d'une certaine distance, bâtiments et arbres ne sont ni demandés ni dessinés ; le drone voit plus loin.
const portees = new Map(); function porte(t, cle) { portees.set(t, cle); const p = Object.getPrototypeOf(t.root); if (p.__porte) return; p.__porte = true; const v = p.visibility; p.visibility = function (...x) { const c = portees.get(this._tileset); return c && this._distanceToCamera > NIVEAUX[qualite][c] * (j.m === 3 ? 1 + Math.min(1.5, j.vol / 400) : 1) ? C.CullingVolume.MASK_OUTSIDE : v.apply(this, x); }; }
function regle() { const n = NIVEAUX[qualite]; vue.resolutionScale = n.e; scene.msaaSamples = n.l; scene.fog.screenSpaceErrorFactor = [6, 5, 3, 2][qualite]; globe.maximumScreenSpaceError = n.s; if (bat) { bat.maximumScreenSpaceError = n.b; porte(bat, 'db'); } if (arbres) { porte(arbres, 'da'); arbres.maximumScreenSpaceError = n.a || 200; arbres.show = voirArbres && n.a > 0; } }

// ---------------------------------------------------------------- démarrage
async function tuiles(n, o) { try { return scene.primitives.add(await C.Cesium3DTileset.fromUrl(GEO + n + '/v1/tileset.json', { maximumScreenSpaceError: 40, skipLevelOfDetail: false, dynamicScreenSpaceError: true, dynamicScreenSpaceErrorDensity: 5e-4, dynamicScreenSpaceErrorFactor: 40, cacheBytes: 160 * 2 ** 20, maximumCacheOverflowBytes: 128 * 2 ** 20, ...o })); } catch (e) { console.warn(n, e); return null; } }
async function demarre() {
	const etat = (t) => { $('etat').textContent = t; };
	try {
		etat('Relief et photos de swisstopo…'); const [, , q] = await Promise.all([charge(0), fetch('frontiere.json').then((r) => r.json()).then((g) => { grille = g; }).catch(() => {}).then(() => { calques.push(...couches.map((p) => vue.imageryLayers.addImageryProvider(p))); }), C.CesiumTerrainProvider.fromUrl(GEO + 'ch.swisstopo.terrain.3d/v1', { credit: 'swisstopo' }).then(async (p) => { vue.terrainProvider = p; return C.sampleTerrainMostDetailed(p, [C.Cartographic.fromDegrees(DEPART.lon, DEPART.lat)]); })]);
		j.sol = q[0].height; j.h = j.sol; C.Cartesian3.fromRadians(j.lon, j.lat, j.h, undefined, P); pose(false); j.pret = true;
	} catch (e) { console.error(e); etat('Le jeu ne peut pas démarrer : les données de swisstopo ne répondent pas, ou ce navigateur ne permet pas la 3D.'); return; }
	tuiles('ch.swisstopo.swissbuildings3d.3d', { customShader: facades }).then((t) => { bat = t; regle(); });
	fetch('ponts.json').then((r) => r.json()).then(rangePonts).catch(() => {});
	const t0 = performance.now(), apres = (f, max) => { const v = () => (globe.tilesLoaded && bat && bat.tilesLoaded) || performance.now() - t0 > max ? f() : setTimeout(v, 400); setTimeout(v, 1500); };
	apres(() => tuiles('ch.swisstopo.vegetation.3d', {}).then((t) => { arbres = t; if (t) t.style = teinteArbres(); regle(); }), 9000); regle();
	etat('Prêt. Les bâtiments et les arbres arrivent pendant la balade.'); $('partir').disabled = false; $('partir').focus(); document.documentElement.dataset.pret = '1';
	apres(async () => { for (const k of [1, 2]) try { await charge(k); } catch (e) { MONT[k].attente = null; } }, 20000);
}
$('partir').onclick = () => { sons(); $('accueil').remove(); dire(DEPART.nom + '. Flèche du haut pour avancer.'); };
fetch('villes.json').then((r) => r.json()).then((L) => $('liste').replaceChildren(...L.map(([n, lon, lat]) => { const b = document.createElement('button'); b.textContent = n; b.onclick = () => { $('voyage').close(); aller(lon, lat, n); }; return b; })));
window.__jeu = { j, vue, aller, change, commande, pose, MONT, get t() { return { bat, arbres, pontsPoses }; }, hauteurPont, C, hauteur, terrain, facades };
demarre();
