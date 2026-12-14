"""Zasifruje holdings.json -> holdings.enc.json (AES-256-GCM, klic z hesla PBKDF2-SHA256).

Spouštět LOKÁLNĚ:  python tools/encrypt_portfolio.py transakce.csv site/portfolio.enc.json
(Totéž umí stránka: Portfolio → „Stáhnout šifrovaně“.)  Odšifrování: --decrypt
Heslo se cte z promenne PORTFOLIO_PASSWORD nebo interaktivne (getpass).
Do repa jde jen *.enc.json; čitelné CSV nikdy (viz .gitignore).
Format je kompatibilni s WebCrypto (crypto.subtle) v prohlizeci.
"""
import base64, getpass, json, os, sys

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ITER = 600_000  # OWASP doporuceni pro PBKDF2-HMAC-SHA256


def derive(password: str, salt: bytes, iterations: int = ITER) -> bytes:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations)
    return kdf.derive(password.encode("utf-8"))


def encrypt(plaintext: bytes, password: str) -> dict:
    salt, iv = os.urandom(16), os.urandom(12)
    ct = AESGCM(derive(password, salt)).encrypt(iv, plaintext, None)  # ct||tag(16 B)
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "kdf": "PBKDF2-SHA256", "iter": ITER, "salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}


def decrypt(blob: dict, password: str) -> bytes:
    d = lambda s: base64.b64decode(s)
    key = derive(password, d(blob["salt"]), blob["iter"])
    return AESGCM(key).decrypt(d(blob["iv"]), d(blob["ct"]), None)


if __name__ == "__main__":
    if sys.argv[1] == "--decrypt":
        pw = os.environ.get("PORTFOLIO_PASSWORD") or getpass.getpass("Heslo: ")
        sys.stdout.write(decrypt(json.load(open(sys.argv[2])), pw).decode("utf-8"))
        sys.exit(0)
    src, dst = sys.argv[1], sys.argv[2]
    pw = os.environ.get("PORTFOLIO_PASSWORD") or getpass.getpass("Heslo: ")
    blob = encrypt(open(src, "rb").read(), pw)
    assert decrypt(blob, pw) == open(src, "rb").read()
    json.dump(blob, open(dst, "w"), indent=1)
    print(f"OK -> {dst}")
