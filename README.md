# 📈 Moje tickery – vlastní malá náhrada Yahoo Finance

Statická stránka na **GitHub Pages** + data, která 3× denně stahuje **GitHub Actions**.
Zdarma, bez serveru, bez reklam, bez API klíčů (všechny zdroje jsou keyless).

| Co | Odkud | Jak často |
|---|---|---|
| Ceny (US, Xetra, Londýn, Amsterdam, Praha, krypto), dividendy, splity | Yahoo přes `yfinance` | 3× denně |
| Kurzy CZK (oficiální, i pro daně) | ČNB | denně |
| Fundamenty US firem (TTM tržby, zisk, FCF, P/E, EV/EBITDA, marže) | SEC EDGAR XBRL | denně (cache 20 h) |
| Insider nákupy/prodeje (Form 4), filingy 8-K/10-Q/10-K | SEC EDGAR | denně |
| Termíny výsledků, dividend, odhady EPS a překvapení | Yahoo | 1× za 3 dny |
| Titulky zpráv | Google News RSS (EN + CS pro Prahu), Yahoo RSS | při každém běhu |
| Makro (S&P, DAX, PX, VIX, zlato, US 10Y, Fed, HY spread) | Yahoo + FRED | 3× denně |
| Záložní ceny, když Yahoo selže (+ křížová kontrola) | pse.cz (Praha), Coinbase/Binance (krypto), volitelně EODHD (justETF vypnut – podmínky zakazují automatické dotazy) | při výpadku |
| Složení ETF (firmy, země, sektory, měny) | iShares, Vanguard, Xtrackers, Amundi | 1× týdně |
| Dividendy: frekvence, růst, odhad 12 měsíců, srážková daň | z historie Yahoo | 3× denně |
| Jednotný kurz GFŘ (ověřeno proti pokynům 2023–2025) | výpočet z ČNB | denně |
| Teploměr rizika (VIX, kredit, křivka, NFCI, propad S&P) | FRED + Yahoo | 1× denně |
| Svátky burz, FOMC, ECB, ČNB, US CPI/NFP (+ `market.ics`) | pravidla v kódu + oficiální weby | 1× týdně |
| Živé ceny krypta | Binance WebSocket (přímo v prohlížeči) | každou sekundu |

### Co web umí

- **Přehled**: tabulka s filtrem skupin, pole **➕ Přidat ticker** (napíšeš název/ISIN/ticker, dohledá se sám), živé krypto, 📝 u tickerů s poznámkou, zvýraznění blízko cenového cíle, banner při zavřené burze nebo zasedání centrální banky.
- **Detail**: graf, metriky, fundamenty, insideři, zprávy + složení ETF, dividendy s odhadem, soukromá poznámka a cenové hladiny (čára v grafu), veřejné cíle.
- **Portfolio** (jen v prohlížeči): hodnota, XIRR, **TWR**, **stínové portfolio** vs. benchmark, rozklad výnosu **trh vs. měna**, výkonnost po letech, **co skutečně držíš přes ETF**, dividendový příjem, časový test.
- **Dividendy**: kalendář příjmů na 12 měsíců v Kč (hrubě / po srážce / po české dani).
- **Daně**: podklad k přiznání za zvolený rok (§ 10 příloha 2, dividendy příloha 4/3), denní kurz ČNB nebo jednotný kurz, export CSV, tisk.
- **Týden**: archiv týdenních souhrnů (ten se v sobotu pošle i na mobil).
- **Makro**: teploměr rizika + panel; **Kalendář**: události tickerů + trh.

## Nasazení (jednorázově, ~10 minut)

1. **Vytvoř repozitář** na GitHubu (veřejný – Pages zdarma jen z public repa), např. `tickery`, a nahraj do něj obsah této složky:
   ```powershell
   cd <složka repozitáře>
   git init -b main; git add .; git commit -m "Moje tickery"
   gh repo create tickery --public --source . --push
   ```
2. **Settings → Pages → Source: GitHub Actions.**
3. **Settings → Secrets and variables → Actions → New repository secret:**
   - `SEC_USER_AGENT` = např. `tickery-dashboard tvuj@email.cz` (SEC vyžaduje kontakt v User-Agent; bez něj funguje fallback, ale je slušnost ho dát).
   - `NTFY_TOPIC` *(nepovinné)* = dlouhé náhodné jméno, např. `tickery-8f3a1c9e2b7d`. V mobilu nainstaluj appku **ntfy** a to téma odebírej → push notifikace z alertů. Kdo zná jméno, čte zprávy – ber ho jako heslo.
   - `PORTFOLIO_PASSWORD` *(nepovinné)* = heslo k `portfolio.enc.json` → týdenní souhrn obsahuje i změnu portfolia a blížící se časové testy (jen procenta; částky v Kč až s `settings.weekly.include_portfolio: true`). Bez něj souhrn obsahuje jen watchlist.
   - `EODHD_API_KEY` *(nepovinné)* = další záložní zdroj cen (free 20 dotazů/den). Bez něj vše funguje.
4. **Actions → Aktualizace dat → Run workflow.** Za ~2 min je stránka na `https://<uživatel>.github.io/tickery/`.
5. Na mobilu otevři stránku → *Přidat na plochu* (funguje jako appka, offline ukáže poslední data).

## Ovládání

| Chci… | Udělám |
|---|---|
| přidat/odebrat ticker | Přehled → **➕ Přidat ticker…** → napíšu cokoli („nvidia“, „cez“, ISIN) → otevře se předvyplněný formulář → *Submit*. Workflow symbol dohledá (preferuje EUR řadu ETF na Xetře, Prahu `.PR`, domácí US burzu), doplní název/skupinu/ISIN, přidá a přegeneruje stránku; když je víc možností, napíše je do issue a já odpovím číslem. **Nebo** napíšu volný text rovnou do `config/watchlist.yml` – dohledá se při dalším běhu |
| cenový cíl s upozorněním | `buy_below: 120` / `sell_above: 200` u tickeru ve `watchlist.yml` (veřejné) |
| soukromá poznámka | detail tickeru → *Moje poznámka* (jen v prohlížeči, export i šifrovaně) |
| týdenní souhrn hned | Actions → Aktualizace dat → Run workflow → *weekly* = 1 |
| skupiny, cílové váhy, benchmark, makro panel | `config/watchlist.yml` |
| upozornění | `config/alerts.yml` (pohyb ±X %, propad od maxima, 52T max, SMA200, výsledky/ex-div za N dní, insider nákup, cenové hranice) |
| data hned | Actions → Aktualizace dat → Run workflow |
| portfolio | stránka **Portfolio** → vložit CSV transakcí (zůstává jen v prohlížeči) → *Stáhnout šifrovaně* → nahrát `portfolio.enc.json` do `site/` → otevřeš heslem kdekoli |
| kalendář do mobilu | **Kalendář** → odebírat `.../data/calendar.ics` v Google/Apple kalendáři |

## Soukromí – důležité

- Repo i stránka jsou **veřejné** (Pages zdarma = public). Veřejný je tedy **watchlist** (tickery), ceny a stav alertů. Klidně do watchlistu dej víc tickerů, než držíš.
- **Kusy a nákupy nejsou nikde v repu čitelně.** Portfolio žije v `localStorage` prohlížeče, nebo jako `portfolio.enc.json` (AES-256-GCM, PBKDF2 600k). Použij silné heslo – šifrovaný soubor si může kdokoli stáhnout.
- Stránka má `noindex`, ale to není zabezpečení.
- Kdyby vadil i veřejný watchlist: Cloudflare Pages + Access (zdarma do 50 uživatelů) – viz `../research/09-github-infra-soukromi.md`.

## Lokální běh

```powershell
cd <složka repozitáře>
python -m venv ..\.venv; ..\.venv\Scripts\pip install -r requirements.txt
..\.venv\Scripts\python -m pipeline.build          # nebo --fast (bez SEC/zpráv)
..\.venv\Scripts\python -m pytest -q tests
..\.venv\Scripts\python -m http.server 8765 --directory site   # http://127.0.0.1:8765
```

## Struktura

```
config/watchlist.yml      ← tickery, skupiny, cílové váhy, makro (JEDINÉ, co běžně upravuješ)
config/alerts.yml         ← pravidla upozornění
pipeline/                 ← Python: prices, fx (ČNB), sec, news, events (+.ics), macro, metrics, alerts, build
data/                     ← commitovaná historie cen (CSV), kurzy ČNB, cache SEC/kalendáře, stav alertů
site/                     ← statický web (index.html, app.js, style.css, PWA); site/data/ generuje build
tools/encrypt_portfolio.py← šifrování/odšifrování portfolia v Pythonu (kompatibilní s webem)
.github/workflows/        ← update.yml (cron + deploy), ticker-issue.yml (ticker z Issue)
```

## Známá omezení

- Yahoo API je neoficiální; může začít blokovat IP GitHub Actions (pak workflow selže → GitHub pošle e-mail a web ukáže varování; stará data zůstanou). Záložní zdroj s klíčem: EODHD free (EU + Praha, 20 req/den) – viz `research/01-ceny-api.md`.
- Ceny jsou EOD / zpožděné ~15–20 min, žádný real-time.
- Fundamenty jen pro US firmy (SEC). Pro pražské a evropské akcie zdarma strojově nic spolehlivého není.
- Index PX nemá na Yahoo historii – nabírá se den po dni.
- Licenčně: Yahoo data jsou „pro osobní použití“. Pro osobní nekomerční dashboard je to běžná praxe, ale stránka je veřejná – nedělej z ní službu pro ostatní.
- Plánované workflow ve veřejném repu GitHub vypne po 60 dnech bez aktivity; commity dat by se měly počítat jako aktivita, ale kdyby ne, web ukáže banner „data jsou stará“ → stačí v Actions kliknout *Enable workflow*.
- Daňové výpočty jsou orientační, **nejde o daňové poradenství**.
