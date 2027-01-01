"""Copie le dossier balade/ vers l'hébergement, en SFTP.
Seuls les fichiers changés partent. Un inventaire (.envoi-balade.json) reste sur le serveur.
Les fichiers que ce programme n'a pas envoyés ne sont jamais touchés."""
import base64, hashlib, io, json, os, socket, sys, threading, time
import paramiko
from concurrent.futures import ThreadPoolExecutor
SRC, INV = sys.argv[1], ".envoi-balade.json"
HOTE, UTIL, MDP = (os.environ.get(k, "").strip() for k in ("FTP_SERVEUR", "FTP_UTILISATEUR", "FTP_MOT_DE_PASSE"))
PORT, FILS = int(os.environ.get("FTP_PORT", "22")), 4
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
CLE = os.environ.get("FTP_EMPREINTE", "").strip()  # empreinte connue de la clé du serveur
SITE = os.environ.get("FTP_SITE", "").strip()

def empreinte(cle): return cle.get_name() + " SHA256:" + base64.b64encode(hashlib.sha256(cle.asbytes()).digest()).decode().rstrip("=")
def ouvrir():
    t = paramiko.Transport(socket.create_connection((HOTE, PORT), 30)); t.start_client(timeout=30)
    return t, empreinte(t.get_remote_server_key())
manque = [n for n, v in (("FTP_UTILISATEUR", UTIL), ("FTP_MOT_DE_PASSE", MDP)) if not v]
if manque:
    print("::notice::Envoi non fait. Secret absent dans GitHub :", " et ".join(manque))
if manque or not CLE:
    try: t, e = ouvrir(); t.close(); print("::notice::Clé du serveur :", e)
    except Exception as x: print("::warning::Serveur SFTP injoignable :", x.__class__.__name__)
    sys.exit(0)

class Refus(Exception): pass
base = [None]
def connexion():
    t, e = ouvrir()
    if e != CLE: t.close(); raise Refus("la clé du serveur a changé")
    try: t.auth_password(UTIL, MDP)
    except paramiko.AuthenticationException:
        t.close(); raise Refus("nom d'utilisateur ou mot de passe refusé")
    f = paramiko.SFTPClient.from_transport(t); f.get_channel().settimeout(60)
    if base[0]: f.chdir(base[0])
    return f

ici = threading.local()
def faire(action, essais=5):
    for n in range(essais):
        try:
            if getattr(ici, "f", None) is None: ici.f = connexion()
            return action(ici.f)
        except (Refus, FileNotFoundError, PermissionError): raise
        except (OSError, EOFError, paramiko.SSHException) as e: err = e
        try: ici.f.close(); ici.f.get_channel().get_transport().close()
        except Exception: pass
        ici.f = None; time.sleep(2 + 4 * n)
    raise err

def lire(chemin):
    return HTACCESS if chemin == ".htaccess" else open(os.path.join(SRC, chemin), "rb").read()
def poser(chemin, octets): faire(lambda f: f.putfo(io.BytesIO(octets), chemin, confirm=True))

local = {".htaccess": hashlib.sha1(HTACCESS).hexdigest()}
for r, _, fs in os.walk(SRC):
    for n in fs:
        c = os.path.relpath(os.path.join(r, n), SRC).replace(os.sep, "/")
        local[c] = hashlib.sha1(open(os.path.join(SRC, c), "rb").read()).hexdigest()
try: noms = faire(lambda f: f.listdir("."))
except Refus as e: print("::error::Connexion refusée :", e); sys.exit(1)
if SITE in noms:  # le compte arrive un étage au-dessus du site
    base[0] = SITE; ici.f.chdir(SITE); noms = faire(lambda f: f.listdir("."))
la = {}
if INV in noms:
    try: la.update(json.loads(faire(lambda f: f.open(INV).read())))
    except ValueError: pass
if not la: print("Premier envoi.")
if not la:
    genant = [n for n in noms if n in ("index.html", "index.php", ".htaccess")]
    if genant and os.environ.get("REMPLACER") != "oui":
        print("::error::Le dossier contient déjà", ", ".join(genant), ": rien n'a été remplacé."); sys.exit(1)
for d in sorted({os.path.dirname(c) for c in local} - {""}):
    try: faire(lambda f: f.stat(d))
    except FileNotFoundError: faire(lambda f: f.mkdir(d))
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
    try: faire(lambda f: f.remove(c))
    except FileNotFoundError: pass
    la.pop(c)
inventaire(); print(f"::notice::Envoi terminé : {len(envoi)} fichiers en {time.time()-t0:.0f} s.")
