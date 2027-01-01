"""Copie le dossier balade/ vers l'hébergement, en FTP chiffré.
Seuls les fichiers changés partent. Un inventaire (.envoi-balade.json) reste sur le serveur.
Les fichiers que ce programme n'a pas envoyés ne sont jamais touchés."""
import ftplib, hashlib, io, json, os, ssl, sys, threading, time
from concurrent.futures import ThreadPoolExecutor
SRC, INV = sys.argv[1], ".envoi-balade.json"
HOTE, UTIL, MDP = (os.environ.get(k, "").strip() for k in ("FTP_SERVEUR", "FTP_UTILISATEUR", "FTP_MOT_DE_PASSE"))
PORT, FILS = int(os.environ.get("FTP_PORT", "21")), 4
DERNIERS = ["quartiers.js", "reseau.js", "index.js", "moteur.bin", ".htaccess", "index.html", "sw.js", "version.txt"]
HTACCESS = b"""# Balade a cheval
DirectoryIndex index.html
<IfModule mod_headers.c>
<FilesMatch "^(index\\.html|sw\\.js|version\\.txt|manifest\\.json)$">
Header set Cache-Control "no-cache"
</FilesMatch>
</IfModule>
<IfModule mod_rewrite.c>
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteCond %{HTTP:X-Forwarded-Proto} !=https
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=302,L]
</IfModule>
"""
if not (HOTE and UTIL and MDP):
    print("::notice::Envoi non fait : les secrets FTP_UTILISATEUR et FTP_MOT_DE_PASSE ne sont pas encore enregistrés dans GitHub.")
    sys.exit(0)

class FTPS(ftplib.FTP_TLS):  # réutilise la session chiffrée, exigé par beaucoup de serveurs
    def ntransfercmd(self, cmd, rest=None):
        c, t = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            c = self.context.wrap_socket(c, server_hostname=self.host, session=self.sock.session)
        return c, t

base = [None]
def connexion():
    x = ssl.create_default_context(cafile=os.environ.get("FTP_CERTIFICAT") or None)
    x.maximum_version = ssl.TLSVersion.TLSv1_2
    f = FTPS(context=x, timeout=60, encoding="utf-8")
    f.connect(HOTE, PORT); f.login(UTIL, MDP); f.prot_p(); f.set_pasv(True)
    if base[0]: f.cwd(base[0])
    return f

ici = threading.local()
def faire(action, essais=5):
    for n in range(essais):
        try:
            if getattr(ici, "f", None) is None: ici.f = connexion()
            return action(ici.f)
        except ftplib.error_perm as e:
            if str(e)[:3] in ("530", "550", "553", "552"): raise
            err = e
        except (OSError, EOFError, ftplib.Error) as e: err = e
        try: ici.f.close()
        except Exception: pass
        ici.f = None; time.sleep(2 + 4 * n)
    raise err

def lire(chemin):
    return HTACCESS if chemin == ".htaccess" else open(os.path.join(SRC, chemin), "rb").read()
def poser(chemin, octets): faire(lambda f: f.storbinary("STOR " + chemin, io.BytesIO(octets), 65536))

local = {".htaccess": hashlib.sha1(HTACCESS).hexdigest()}
for r, _, fs in os.walk(SRC):
    for n in fs:
        c = os.path.relpath(os.path.join(r, n), SRC).replace(os.sep, "/")
        local[c] = hashlib.sha1(open(os.path.join(SRC, c), "rb").read()).hexdigest()
try:
    faire(lambda f: f.pwd())
except ftplib.error_perm:
    print("::error::Le serveur refuse la connexion : vérifiez FTP_UTILISATEUR et FTP_MOT_DE_PASSE dans les secrets GitHub."); sys.exit(1)
except ssl.SSLError as e:
    print("::error::Connexion chiffrée impossible :", e.__class__.__name__, getattr(e, "verify_message", "")); sys.exit(1)
except Exception as e:
    print("::error::Connexion impossible :", e.__class__.__name__, str(e)[:80]); sys.exit(1)
def contenu():
    try: return [n.split("/")[-1] for n in faire(lambda f: f.nlst())]
    except ftplib.error_perm: return []
SITE = os.environ.get("FTP_SITE", "")
if SITE and SITE in contenu(): base[0] = SITE; ici.f.cwd(SITE)
la = {}
def charge(f):
    b = io.BytesIO(); f.retrbinary("RETR " + INV, b.write); la.update(json.loads(b.getvalue()))
try: faire(charge)
except (ftplib.error_perm, ValueError): print("Premier envoi.")
if not la:
    noms = [n for n in contenu() if n not in (".", "..")]
    genant = [n for n in noms if n in ("index.html", "index.php", ".htaccess")]
    if genant and os.environ.get("REMPLACER") != "oui":
        print("::error::Le dossier contient déjà", ", ".join(genant), ": rien n'a été remplacé."); sys.exit(1)
for d in sorted({os.path.dirname(c) for c in local} - {""}):
    try: faire(lambda f: f.mkd(d))
    except ftplib.error_perm: pass
envoi = [c for c in local if la.get(c) != local[c]]
fin = [c for c in DERNIERS if c in envoi]; debut = sorted(set(envoi) - set(fin))
taille = lambda L: sum(len(HTACCESS) if c == ".htaccess" else os.path.getsize(os.path.join(SRC, c)) for c in L) / 1e6
print(f"À envoyer : {len(envoi)} fichiers sur {len(local)}, {taille(envoi):.1f} Mo", flush=True)
verrou, fait, t0 = threading.Lock(), [0], time.time()
def inventaire(): poser(INV, json.dumps(la, separators=(",", ":")).encode())
def un(c):
    poser(c, lire(c))
    with verrou:
        la[c] = local[c]; fait[0] += 1
        if fait[0] % 200 == 0:
            inventaire(); print(f"{fait[0]} fichiers, {time.time()-t0:.0f} s", flush=True)
with ThreadPoolExecutor(FILS) as P: list(P.map(un, debut))
for c in fin: un(c)
for c in [c for c in la if c not in local]:
    try: faire(lambda f: f.delete(c))
    except ftplib.error_perm: pass
    la.pop(c)
inventaire(); print(f"::notice::Envoi terminé : {len(envoi)} fichiers en {time.time()-t0:.0f} s.")
