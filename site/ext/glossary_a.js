/* Učebnice – pojmy z jádra webu (app.js, index.html) a rozšíření cols_perf, cols_fund, cols_events,
 * variants, live, quotes, search, notes, heatmap, risk. Druhá půlka pojmů je v glossary_b.js.
 * Formát: {id, term, aliases[], short, long (HTML), cat, see[]} – viz kontrakt Učebnice.
 * Jen vysvětlení pojmů, žádné investiční doporučení. */
(() => {
  'use strict';
  const G = window.INV_GLOSSARY = window.INV_GLOSSARY || [];
  const P = (...xs) => xs.map(x => `<p>${x}</p>`).join('');
  const EX = x => `<b>Příklad:</b> ${x}`;
  const POZOR = x => `<b>Na co si dát pozor:</b> ${x}`;
  const add = (id, term, cat, aliases, short, long, see = []) => G.push({ id, term, aliases, short, long, cat, see });

  // =================== ZÁKLADY ===================
  add('isin', 'ISIN', 'Základy', ['ISIN'],
    'Mezinárodní kód cenného papíru (12 znaků). Je stejný na všech burzách, takže podle něj titul najdeš jistě.',
    P('ISIN (International Securities Identification Number) je jako rodné číslo cenného papíru. Začíná kódem země, kde byl papír vydán.',
      EX('<code>IE00BK5BQT80</code> je ISIN fondu Vanguard FTSE All-World (Acc). „IE“ znamená Irsko. Ticker se liší podle burzy (VWCE.DE, VWRA.L…), ISIN zůstává stejný.')),
    []);

  add('eod', 'EOD (denní data)', 'Základy', ['EOD', 'denní data', 'zpožděná / EOD'],
    'End of day – data za celý obchodní den, aktualizovaná až po zavření burzy.',
    P('Většina čísel na webu (výnosy, volatilita, průměry) vychází z denních dat, která se stahují jednou až několikrát denně. Nejsou to živé ceny.',
      EX('V pondělí ráno uvidíš u akcií ceny z pátečního zavření.')),
    []);

  add('ulozeno-v-prohlizeci', 'Uloženo v prohlížeči', 'Základy', ['jen v tomto prohlížeči', 'Tento prohlížeč', 'localStorage', 'soukromé'],
    'Data uložená jen v tvém prohlížeči na tomto zařízení. Nikam se neposílají.',
    P('Soukromé poznámky, cenové hladiny a nastavení sloupců se ukládají do paměti prohlížeče (localStorage). Na jiném počítači nebo v jiném prohlížeči je neuvidíš.',
      EX('Napíšeš si poznámku k NVDA na notebooku – na mobilu ji nenajdeš, dokud ji tam neimportuješ.'),
      POZOR('Vymazání dat prohlížeče poznámky smaže. Občas si udělej export.')),
    ['sifrovani']);

  add('sifrovani', 'Šifrování', 'Základy', ['šifrovaně', 'Export šifrovaně', 'AES-GCM', 'šifrovaný'],
    'Zamknutí souboru heslem. Bez hesla ho nikdo nepřečte.',
    P('Export poznámek můžeš zašifrovat heslem (AES-GCM). Soubor pak můžeš bezpečně uložit třeba do cloudu.',
      EX('Exportuješ poznámky s heslem „moje-dlouhe-heslo-2026“ – kdo soubor najde, uvidí jen nesmyslné znaky.'),
      POZOR('Heslo nejde obnovit. Když ho zapomeneš, data jsou ztracená.')),
    ['ulozeno-v-prohlizeci']);

  add('udalosti', 'Události', 'Události a zprávy', ['Události', 'Událost'],
    'Sloupec s nejbližšími důležitými termíny: výsledky 📊, ex-dividenda 💰, nákupy insiderů 👤, varování ⚠.',
    P('Odznaky ve sloupci Události upozorní, že se u titulu brzy něco děje. Kolem výsledků se cena často hýbe víc než obvykle.',
      EX('„📊 28. 1.“ znamená, že firma 28. ledna zveřejní hospodářské výsledky.')),
    ['insider']);

  // =================== ČASOVÁ OBDOBÍ ===================
  add('pa', 'p.a. (ročně)', 'Výkonnost', ['p.a.', 'per annum', 'ročně'],
    'Per annum = za rok. Číslo je přepočtené na průměrný roční výnos.',
    P('Když vidíš „p.a.“, nejde o výnos za celé období, ale o průměr na jeden rok. Sloupce 2R, 3R a 5R bez „p.a.“ jsou naopak celkový výnos za celé období.',
      EX('„5R p.a. = 8 %“ znamená, že titul rostl průměrně o 8 % ročně, celkem za 5 let asi o 47 %.')),
    ['cagr']);

  add('ttm', 'TTM / 12M', 'Fundamenty', ['TTM', '12M', 'za 12 měsíců', 'posledních 12 měsíců'],
    'Trailing twelve months – součet za poslední 4 čtvrtletí, ať už končí kdykoliv.',
    P('Firmy hlásí výsledky čtvrtletně. TTM sečte poslední čtyři čtvrtletí, takže číslo je vždy co nejčerstvější a pokrývá celý rok.',
      EX('Tržby za Q4 2025 + Q1, Q2, Q3 2026 = tržby TTM.')),
    ['pe']);

  add('rr', 'r/r (meziročně)', 'Fundamenty', ['r/r', 'meziročně', 'meziroční'],
    'Rok na rok: srovnání s tím samým obdobím o rok dříve.',
    P('Meziroční srovnání odstraní sezónnost – Vánoce se srovnávají s Vánocemi.',
      EX('Tržby 2025 = 110 mld., 2024 = 100 mld. → růst r/r +10 %.')),
    ['eps']);

  add('procentni-bod', 'Procentní bod (p.b.)', 'Základy', ['p.b.', 'procentní body', 'procentní bod', 'procentních bodů'],
    'Rozdíl mezi dvěma procenty. Z 3 % na 5 % je to +2 p.b. (ale +67 %).',
    P('Když se mění něco, co už je v procentech (úroková sazba, výnos), používá se procentní bod, aby nedošlo k záměně.',
      EX('Sazba vzroste ze 4 % na 4,5 % → +0,5 p.b. Akcie vynesla 15 %, benchmark 10 % → akcie byla o 5 p.b. lepší.')),
    ['relativni-vynos']);

  // =================== VÝKONNOST ===================
  add('celkovy-vynos', 'Celkový výnos (vč. dividend)', 'Výkonnost', ['Celkový výnos', 'vč. dividend', 'včetně reinvestovaných dividend', 'upravená cena'],
    'Výnos, který počítá i vyplacené dividendy, jako by se znovu investovaly.',
    P('Samotná cena akcie po výplatě dividendy klesne o její výši. Aby výnos nevypadal horší, počítá se z upravené ceny, která dividendy zahrnuje. Takto jsou na webu počítané výnosy za všechna období od 1T výš.',
      EX('Cena 100 → 102 USD, mezitím dividenda 3 USD → cenový výnos +2 %, celkový asi +5 %.')),
    []);

  add('cagr', 'CAGR (průměrný roční výnos)', 'Výkonnost', ['CAGR', '3R p.a.', '5R p.a.', '10R p.a.', '3 roky p.a.', '5 let p.a.', '10 let p.a.', 'průměrný roční výnos', 'Akcie 5R p.a.'],
    'Kolik investice v průměru vydělala za rok, když se zisky sčítají (složené úročení).',
    P('CAGR (compound annual growth rate) odpovídá na otázku: „Jaký stálý roční výnos by dal stejný výsledek?“ Skutečné roky přitom kolísají.',
      EX('10 000 Kč → za 5 let 16 105 Kč. CAGR = 10 % ročně (1,1⁵ = 1,61). Jednotlivé roky mohly být +30 %, −15 %, +20 %…'),
      POZOR('CAGR skrývá, jak divoká cesta to byla. Doplň ho pohledem na volatilitu a max. propad.')),
    ['pa', 'volatilita', 'max-propad']);

  add('vynos-v-kc', 'Výnos v Kč', 'Měny a krypto', ['v Kč', '1R v Kč', 'YTD v Kč', '1M v Kč', '3M v Kč', '5R v Kč', '1 rok v Kč'],
    'Výnos přepočtený do korun – zahrnuje i to, jak se mezitím změnil kurz měny.',
    P('Pro investora z Česka je nakonec důležité, kolik má v korunách. Výnos v Kč = výnos v měně titulu + vliv kurzu (podle ČNB). Sloupce bez „v Kč“ jsou v měně titulu.',
      EX('Akcie v USD +10 %, dolar vůči koruně −5 % → v Kč asi +4,5 % (1,10 × 0,95 = 1,045).')),
    ['kurzove-riziko', 'kurz-cnb']);

  add('benchmark', 'Benchmark', 'Výkonnost', ['Benchmark', 'bench.', 'vs. bench.', 'srovnávací index'],
    'Měřítko, se kterým se titul srovnává – tady široký světový fond (např. VWCE).',
    P('Benchmark odpovídá na otázku: „Vyplatilo se vybírat jednotlivé tituly, nebo bych dopadla stejně s celým trhem?“ Tlačítko „vs …“ v grafu ukáže oba průběhy v %.',
      EX('Akcie za rok +12 %, benchmark +18 % → akcie zaostala o 6 procentních bodů.')),
    ['relativni-vynos', 'beta']);

  add('relativni-vynos', 'Výnos vs. benchmark', 'Výkonnost', ['YTD vs. bench.', '1R vs. bench.'],
    'O kolik procentních bodů byl titul lepší (+) nebo horší (−) než benchmark za stejné období.',
    P('Kladné číslo znamená, že titul porazil benchmark, záporné, že zaostal.',
      EX('YTD titulu +20 %, YTD benchmarku +8 % → YTD vs. bench. = +12 p.b.'),
      POZOR('Každý výnos je ve své měně, takže kurzy mohou srovnání trochu zkreslit.')),
    ['benchmark', 'procentni-bod']);

  add('dny-nahoru', 'Dny ↑ (podíl rostoucích dní)', 'Výkonnost', ['Dny ↑', 'rostoucích dní'],
    'Kolik procent dní za poslední rok cena rostla.',
    P('I u skvělé akcie roste cena jen asi v 52–55 % dní. Zbytek jsou poklesy.',
      EX('Dny ↑ = 54 % → ze 252 obchodních dní cena rostla asi ve 136.')),
    []);

  add('ath', 'ATH (historické maximum)', 'Výkonnost', ['ATH', 'Datum ATH', 'historické maximum'],
    'All-time high – nejvyšší cena, jaké titul kdy dosáhl (zde včetně dividend).',
    P('Když je titul na ATH, nikdo, kdo ho kdy koupil, není ve ztrátě. Daleko od ATH může být příležitost i varování.',
      EX('Akcie měla ATH 200 USD v roce 2021, dnes stojí 150 USD → je 25 % pod maximem.')),
    ['od-maxima', 'max-propad']);

  // =================== RIZIKO ===================
  add('od-maxima', 'Od maxima', 'Riziko', ['Od max.', 'Od maxima', 'propad od maxima', 'propad od historického maxima'],
    'O kolik procent je dnešní cena pod historickým maximem (ATH).',
    P('Od max. = cena / maximum − 1. Hodnota 0 % znamená, že je titul právě na maximu.',
      EX('Maximum 80 EUR, dnes 60 EUR → Od max. = −25 %. K maximu by cena musela vyrůst o 33 %.'),
      POZOR('Návrat z propadu je vždy těžší než propad: po −50 % potřebuješ +100 %.')),
    ['ath', 'max-propad']);

  add('max-propad', 'Maximální propad', 'Riziko', ['Max. propad', 'Maximální propad', 'drawdown', 'MDD'],
    'Největší pokles od vrcholu ke dnu v celé historii. Ukáže nejhorší možný „pád“, který titul zažil.',
    P('Max. propad (drawdown) měří, kolik bys ztratila, kdybys koupila na úplném vrcholu a prodala na úplném dně. Je to dobrý test, jestli bys takový pád ustála.',
      EX('Akcie spadla ze 100 na 45 USD a pak se vrátila → max. propad −55 %. Z 100 000 Kč by bylo dočasně 45 000 Kč.'),
      POZOR('Minulý max. propad není strop – příští může být hlubší.')),
    ['od-maxima', 'calmar']);

  add('volatilita', 'Volatilita', 'Riziko', ['Volatilita', 'Volatilita 1R', 'kolísavost', 'σ'],
    'Jak moc cena kolísá. Vyšší volatilita = divočejší jízda nahoru i dolů.',
    P('Volatilita je směrodatná odchylka výnosů přepočtená na rok. Zhruba: ve 2 ze 3 let by se roční výnos měl vejít do pásma „průměr ± volatilita“.',
      EX('Široký akciový fond má volatilitu kolem 15 %, jednotlivá technologická akcie 35–50 %, bitcoin 50–70 %.'),
      POZOR('Volatilita počítá stejně růsty i poklesy. Na samotné poklesy se dívá „Vol. poklesů“.')),
    ['vol-poklesu', 'denni-sigma', 'smerodatna-odchylka', 'sharpe']);

  add('smerodatna-odchylka', 'Směrodatná odchylka', 'Riziko', ['směrodatná odchylka', 'odchylka'],
    'Statistické číslo, které říká, jak daleko od průměru se hodnoty obvykle pohybují.',
    P('Malá odchylka = hodnoty jsou blízko průměru. Velká odchylka = hodnoty hodně skáčou. Ve financích se jí říká volatilita.',
      EX('Denní změny +1 %, −1 %, +1 %, −1 % mají odchylku asi 1 %. Změny +5 %, −5 % mají odchylku 5 %.')),
    ['volatilita', 'denni-sigma']);

  add('vol-poklesu', 'Volatilita poklesů', 'Riziko', ['Vol. poklesů', 'downside volatilita', 'semi-odchylka'],
    'Volatilita počítaná jen z poklesových dní – měří „nepříjemné“ kolísání.',
    P('Investora většinou netrápí, když cena skáče nahoru. Vol. poklesů se proto dívá jen na dny, kdy cena klesala.',
      EX('Dvě akcie mají volatilitu 30 %. První má vol. poklesů 18 %, druhá 25 % – druhá padá prudčeji.')),
    ['volatilita', 'sortino']);

  add('denni-sigma', 'Denní σ (typický denní pohyb)', 'Riziko', ['Denní σ', 'typický denní pohyb'],
    'O kolik procent se cena obvykle pohne za jeden den (za posledních 60 dní).',
    P('σ (sigma) je řecké písmeno pro směrodatnou odchylku. Denní σ říká, jaký pohyb je u titulu „normální“.',
      EX('Denní σ = 1,5 %: pohyb o 1 % je běžný, pohyb o 5 % je velmi neobvyklý.')),
    ['dnes-v-sigma', 'volatilita']);

  add('dnes-v-sigma', 'Dnes v σ', 'Riziko', ['Dnes v σ'],
    'Dnešní pohyb vydělený typickým denním pohybem. Nad ±2 je to neobvykle velký pohyb.',
    P('Pomůže rozlišit, jestli je dnešní změna opravdu velká, nebo je u titulu běžná.',
      EX('Akcie dnes −3 %, denní σ = 1,5 % → Dnes v σ = −2,0: výrazně větší pokles než obvykle. U bitcoinu s σ 3 % by to bylo jen −1,0.')),
    ['denni-sigma']);

  add('sharpe', 'Sharpeho poměr', 'Riziko', ['Sharpe', 'Sharpe 1R', 'Sharpeho poměr'],
    'Výnos dělený volatilitou: kolik výnosu dostáváš za jednotku kolísání. Vyšší je lepší.',
    P('Sharpe porovnává tituly s různou mírou rizika. Zde zjednodušeně bez bezrizikové sazby: výnos 1R / volatilita 1R.',
      EX('Akcie A: výnos 20 %, volatilita 40 % → Sharpe 0,5. Fond B: výnos 12 %, volatilita 15 % → Sharpe 0,8. B byl „efektivnější“.'),
      POZOR('Za jeden rok je číslo hodně náhodné. Nad 1 je za delší dobu výjimečné.')),
    ['volatilita', 'sortino', 'calmar']);

  add('sortino', 'Sortinův poměr', 'Riziko', ['Sortino', 'Sortinův poměr'],
    'Jako Sharpe, ale dělí jen volatilitou poklesů. Netrestá titul za prudké růsty.',
    P('Sortino = výnos / volatilita poklesů. Vyšší je lepší.', EX('Výnos 15 %, vol. poklesů 10 % → Sortino 1,5.')),
    ['sharpe', 'vol-poklesu']);

  add('calmar', 'Calmarův poměr', 'Riziko', ['Calmar', 'Calmarův poměr'],
    'Průměrný roční výnos za 3 roky dělený největším propadem za 3 roky. Vyšší je lepší.',
    P('Calmar říká, kolik výnosu jsi dostala za nejhorší pád, který jsi musela vydržet.',
      EX('Roční výnos 12 %, max. propad 30 % → Calmar 0,4.')),
    ['max-propad', 'sharpe']);

  add('beta', 'Beta', 'Riziko', ['Beta', 'Beta vs', 'beta'],
    'Jak silně se titul hýbe s trhem. 1 = jako trh, 2 = dvakrát víc, 0,5 = poloviční pohyby.',
    P('Beta se počítá z týdenních výnosů za 3 roky vůči benchmarku. Titul s betou nad 1 zesiluje pohyby trhu, pod 1 je tlumí.',
      EX('Beta 1,5: když trh spadne o 10 %, titul v průměru spadne asi o 15 %.'),
      POZOR('Beta je průměr. Jednotlivé dny se mohou chovat úplně jinak, a když je korelace nízká, beta málo vypovídá.')),
    ['korelace', 'benchmark']);

  add('korelace', 'Korelace', 'Riziko', ['Korelace', 'Korelace 3R'],
    'Jak moc se dva tituly hýbou spolu: 1 = stejně, 0 = nezávisle, −1 = opačně.',
    P('Korelace s benchmarkem ukazuje, jestli titul jde s trhem. Pro diverzifikaci pomáhají investice s nižší vzájemnou korelací.',
      EX('Korelace 0,9 – titul skoro kopíruje trh. Korelace 0,2 – má vlastní život (např. zlato).'),
      POZOR('V krizi korelace často rostou: padá „všechno najednou“.')),
    ['beta']);

  add('likvidita', 'Likvidita', 'Riziko', ['likvidita', 'likvidity', 'Obrat 3M', 'Obrat 3M v Kč', 'obrat'],
    'Jak snadno jde titul koupit či prodat bez velkého vlivu na cenu. Měří se denním obratem.',
    P('Obrat = objem × cena, tedy kolik peněz se denně protočí. Vysoký obrat = dobrá likvidita a malý rozdíl mezi nákupní a prodejní cenou.',
      EX('Apple má denní obrat přes 10 mld. USD. Malá pražská akcie třeba jen pár milionů Kč.'),
      POZOR('U málo likvidních titulů může broker nakoupit za horší cenu, než vidíš na webu. Objem je jen z hlavní burzy podle Yahoo, skutečný obchod napříč burzami je vyšší.')),
    []);

  // =================== TECHNICKÁ ANALÝZA ===================
  add('sma', 'Klouzavý průměr (SMA)', 'Technická analýza', ['SMA', 'SMA 50/200', 'klouzavý průměr', 'klouzavým průměrem'],
    'Průměr zavíracích cen za posledních N dní. Vyhlazuje graf a ukazuje trend.',
    P('SMA (simple moving average) každý den spočítá průměr posledních N cen. V grafu je SMA 50 fialová a SMA 200 oranžová čára.',
      EX('Ceny za posledních 5 dní: 10, 11, 12, 11, 13 → SMA 5 = 11,4.')),
    ['sma50', 'sma200', 'zlaty-kriz']);

  add('sma50', 'SMA 50', 'Technická analýza', ['SMA50', 'SMA 50', 'vs. SMA50'],
    'Průměrná cena za posledních 50 obchodních dní (asi 2,5 měsíce) – střednědobý trend.',
    P('„vs. SMA50“ říká, o kolik je cena nad (+) nebo pod (−) tímto průměrem.',
      EX('SMA 50 = 100 USD, cena 108 USD → vs. SMA50 = +8 %.')),
    ['sma', 'sma200']);

  add('sma200', 'SMA 200', 'Technická analýza', ['SMA200', 'SMA 200', 'vs. SMA200', 'cena NAD', 'cena POD', '200denní průměr'],
    'Průměrná cena za posledních 200 obchodních dní (asi 10 měsíců) – dlouhodobý trend.',
    P('Mnoho lidí sleduje, jestli je cena nad, nebo pod SMA 200. Nad ní se trend obvykle považuje za rostoucí.',
      EX('SMA 200 = 50 EUR, cena 45 EUR → vs. SMA200 = −10 %, cena je POD dlouhodobým průměrem.'),
      POZOR('Není to signál k nákupu ani prodeji, jen popis toho, co se dělo.')),
    ['sma', 'sire-trhu']);

  add('krizeni', 'Křížení klouzavých průměrů', 'Technická analýza', ['Křížení', 'cross', 'poslední křížení'],
    'Okamžik, kdy SMA 50 protne SMA 200 – zlatý kříž (nahoru) nebo kříž smrti (dolů).',
    P('Sloupec Křížení ukazuje datum posledního protnutí a směr ↗ nebo ↘.',
      EX('„↗ 12. 3.“ = 12. března SMA 50 vystoupala nad SMA 200 (zlatý kříž).')),
    ['zlaty-kriz', 'kriz-smrti']);

  add('zlaty-kriz', 'Zlatý kříž', 'Technická analýza', ['zlatý kříž', 'golden cross', 'golden'],
    'SMA 50 protne SMA 200 směrem nahoru. Někdo to bere jako známku rostoucího trendu.',
    P('Zlatý kříž přichází až po růstu, protože průměry se zpožďují. Často se objeví, když už cena dávno vyrostla.',
      EX('Cena roste 3 měsíce, SMA 50 stoupne ze 90 na 105 a přeskočí SMA 200 na 100 → zlatý kříž.'),
      POZOR('Sám o sobě je to slabý signál, technický šum.')),
    ['kriz-smrti', 'krizeni']);

  add('kriz-smrti', 'Kříž smrti', 'Technická analýza', ['kříž smrti', 'death cross', 'death'],
    'SMA 50 protne SMA 200 směrem dolů. Popisuje, že cena už nějakou dobu klesá.',
    P('Název zní dramaticky, ale je to jen protnutí dvou průměrů. Po kříži smrti trh často zase roste.',
      EX('SMA 50 klesne ze 110 na 98 a spadne pod SMA 200 na 100 → kříž smrti.')),
    ['zlaty-kriz', 'krizeni']);

  add('rsi', 'RSI', 'Technická analýza', ['RSI', 'RSI14', 'RSI 14'],
    'Ukazatel 0–100 o síle posledních růstů a poklesů (14 dní). Nad 70 „překoupeno“, pod 30 „přeprodáno“.',
    P('RSI porovnává průměrné růsty a poklesy za 14 dní. Vysoké číslo = hodně růstových dní za sebou.',
      EX('RSI 78: akcie poslední dva týdny skoro jen rostla. RSI 25: skoro jen padala.'),
      POZOR('Silné akcie mohou být „překoupené“ měsíce. Pro dlouhodobé investování je to spíš šum.')),
    ['prekoupeno']);

  add('prekoupeno', 'Překoupeno / přeprodáno', 'Technická analýza', ['překoupeno', 'přeprodáno'],
    'Lidové označení, že cena v krátké době hodně vyrostla (překoupeno) nebo spadla (přeprodáno).',
    P('Vychází obvykle z RSI. Neznamená, že se cena musí otočit.', EX('RSI 72 → „překoupeno“; RSI 28 → „přeprodáno“.')),
    ['rsi']);

  add('svickovy-graf', 'Svíčkový graf', 'Technická analýza', ['Svíčky', 'svíčkový graf', 'svíčka', 'OHLC'],
    'Graf, kde každý den je „svíčka“: tělo ukazuje otevírací a zavírací cenu, knoty denní maximum a minimum.',
    P('Zelená svíčka = cena za den vzrostla, červená = klesla. V legendě je O (open, otevírací), H (high, maximum), L (low, minimum), C (close, zavírací). Tlačítko „Čára“ přepne zpět na jednoduchý graf.',
      EX('O 100, H 105, L 98, C 103 → zelená svíčka s tělem 100–103 a knoty do 98 a 105.')),
    []);

  // =================== OCENĚNÍ ===================
  add('trzni-kapitalizace', 'Tržní kapitalizace', 'Ocenění', ['Tržní kapitalizace', 'Tržní kap.', 'Kap. v Kč', 'market cap'],
    'Kolik stojí celá firma na burze: cena akcie × počet akcií.',
    P('Tržní kapitalizace ukazuje velikost firmy. Velké firmy (nad 200 mld. USD) bývají stabilnější než malé.',
      EX('Cena 150 USD × 2 mld. akcií = kapitalizace 300 mld. USD.')),
    ['hodnota-firmy', 'pe']);

  add('pe', 'P/E (cena / zisk)', 'Ocenění', ['P/E', 'PE', 'Poměr cena / zisk'],
    'Kolik platíš za 1 korunu ročního zisku firmy. Nižší = levnější vůči zisku.',
    P('P/E = cena akcie / zisk na akcii za posledních 12 měsíců. Říká, za kolik let by firma „vydělala svou cenu“, kdyby zisk zůstal stejný.',
      EX('Cena 100 USD, zisk na akcii 5 USD → P/E = 20. Za akcii platíš 20násobek ročního zisku.'),
      POZOR('Rychle rostoucí firmy mají P/E vysoké, banky nízké – srovnávej v rámci odvětví. Ztrátové firmy P/E nemají. Jednorázové položky ho mohou zkreslit.')),
    ['fwd-pe', 'peg', 'eps', 'ziskovy-vynos']);

  add('fwd-pe', 'Forward P/E', 'Ocenění', ['Fwd P/E', 'forward P/E'],
    'P/E počítané z odhadu zisku na příští rok, ne z minulého.',
    P('Forward P/E = cena / očekávaný zisk na akcii za příští fiskální rok (průměr odhadů analytiků).',
      EX('Cena 100 USD, letošní zisk 4 USD (P/E 25), odhad na příští rok 5 USD → Fwd P/E = 20.'),
      POZOR('Odhady se často mýlí, hlavně u cyklických firem.')),
    ['pe', 'eps']);

  add('peg', 'PEG', 'Ocenění', ['PEG'],
    'P/E dělené tempem růstu zisku. Kolem 1 = cena zhruba odpovídá růstu.',
    P('PEG pomáhá porovnat rychle a pomalu rostoucí firmy. Počítá se jen při kladném růstu EPS.',
      EX('P/E 30, zisk roste 30 % ročně → PEG 1,0. P/E 15, růst 5 % → PEG 3,0 (draho vůči růstu).')),
    ['pe']);

  add('ps', 'P/S (cena / tržby)', 'Ocenění', ['P/S'],
    'Tržní kapitalizace dělená ročními tržbami. Hodí se i u firem, které zatím nemají zisk.',
    P('P/S říká, kolik platíš za 1 dolar tržeb.', EX('Kapitalizace 50 mld. USD, tržby 10 mld. USD → P/S = 5.'),
      POZOR('Tržby nejsou zisk. Firma s nízkou marží si vysoké P/S nezaslouží.')),
    ['pe']);

  add('pb', 'P/B (cena / účetní hodnota)', 'Ocenění', ['P/B'],
    'Tržní kapitalizace dělená vlastním kapitálem. Kolik platíš za majetek firmy po odečtení dluhů.',
    P('Používá se hlavně u bank a pojišťoven. U technologických firem moc nevypovídá.', EX('Kapitalizace 30 mld., vlastní kapitál 20 mld. → P/B = 1,5.')),
    ['vlastni-kapital']);

  add('hodnota-firmy', 'Hodnota firmy (EV)', 'Ocenění', ['EV', 'Hodnota firmy', 'enterprise value'],
    'Kolik by stálo koupit celou firmu i s dluhy: kapitalizace + dluh − hotovost.',
    P('EV je férovější než kapitalizace, když mají firmy různě velké dluhy.',
      EX('Kapitalizace 100 mld., dluh 20 mld., hotovost 5 mld. → EV = 115 mld.')),
    ['ev-ebitda', 'trzni-kapitalizace']);

  add('ev-ebitda', 'EV/EBITDA', 'Ocenění', ['EV/EBITDA'],
    'Hodnota firmy dělená provozním ziskem před odpisy. Srovnání ocenění bez vlivu dluhu a účetnictví.',
    P('Nižší číslo = levnější vůči provoznímu zisku. Typicky se pohybuje mezi 8 a 20.', EX('EV 120 mld., EBITDA 12 mld. → EV/EBITDA = 10.')),
    ['hodnota-firmy', 'ebitda']);

  add('fcf-yield', 'FCF yield', 'Ocenění', ['FCF yield'],
    'Volné peněžní toky za rok dělené kapitalizací. Kolik „volné hotovosti“ firma vydělá na každých 100 Kč ceny.',
    P('Vyšší FCF yield = firma generuje víc hotovosti vůči své ceně.', EX('FCF 5 mld., kapitalizace 100 mld. → FCF yield 5 %.')),
    ['fcf']);

  add('ziskovy-vynos', 'Ziskový výnos', 'Ocenění', ['Zisk. výnos', 'Ziskový výnos', 'earnings yield', 'Výnos ze zisků', '1 / CAPE'],
    'Převrácené P/E: zisk na akcii / cena. Dá se porovnat třeba s úrokem dluhopisu.',
    P('Ziskový výnos ukazuje, kolik procent ceny firma ročně vydělá.', EX('P/E 20 → ziskový výnos 5 %. P/E 10 → 10 %.')),
    ['pe']);

  add('shareholder-yield', 'Shareholder yield', 'Ocenění', ['Shareh. yield', 'výnos pro akcionáře'],
    'Kolik firma za rok vrátí akcionářům (dividendy + zpětné odkupy) vůči své ceně.',
    P('Někdy firmy místo dividend odkupují akcie. Shareholder yield sčítá obojí.',
      EX('Dividendy 2 mld. + čisté odkupy 3 mld., kapitalizace 100 mld. → 5 %.')),
    ['buyback-yield', 'zpetny-odkup']);

  add('buyback-yield', 'Buyback yield', 'Ocenění', ['Buyback yield'],
    'Čisté zpětné odkupy akcií za rok dělené kapitalizací.',
    P('Kladné = firma akcie odkupuje víc, než nových vydá.', EX('Odkupy 4 mld., emise 1 mld., kapitalizace 150 mld. → 2 %.')),
    ['zpetny-odkup']);

  // =================== FUNDAMENTY ===================
  add('eps', 'EPS (zisk na akcii)', 'Fundamenty', ['EPS', 'EPS (zředěný)', 'zisk na akcii', 'zředěný EPS'],
    'Čistý zisk vydělený počtem akcií. „Zředěný“ započítává i akcie, které mohou vzniknout z opcí.',
    P('EPS je základ pro P/E. Analytici před výsledky odhadují EPS a trh pak srovnává skutečnost s odhadem. Sloupce EPS r/r, 3R, 5R a 10R ukazují růst EPS (víceleté v průměru za rok) a počítají se jen při kladném EPS.',
      EX('Čistý zisk 10 mld., 2 mld. akcií → EPS 5 USD.')),
    ['pe', 'eps-prekvapeni']);

  add('fcf', 'Volné peněžní toky (FCF)', 'Fundamenty', ['FCF', 'Free cash flow', 'volné peněžní toky', 'FCF 5R'],
    'Hotovost, která firmě zbude z provozu po zaplacení investic. Z ní platí dividendy a odkupy.',
    P('FCF = provozní peněžní tok − investice (capex). Hůř se „přikrášlí“ než účetní zisk. „FCF 5R“ je průměrný roční růst FCF za 5 let.',
      EX('Provoz přinesl 8 mld., investice stály 3 mld. → FCF 5 mld.')),
    ['fcf-yield', 'fcf-marze']);

  add('hruba-marze', 'Hrubá marže', 'Fundamenty', ['Hrubá marže'],
    'Kolik procent z tržeb zbude po odečtení přímých nákladů na výrobek.',
    P('Vysoká hrubá marže (software 70–80 %) znamená silnou cenovou pozici. Obchody mívají 20–30 %.',
      EX('Tričko se prodá za 500 Kč, výroba stojí 200 Kč → hrubá marže 60 %.')),
    ['provozni-marze', 'cista-marze']);

  add('provozni-marze', 'Provozní marže', 'Fundamenty', ['Provozní marže', 'Prov. marže'],
    'Provozní zisk / tržby – kolik zbude i po platech, nájmech a marketingu.',
    P('Ukazuje, jak efektivně firma funguje.', EX('Tržby 100, provozní zisk 25 → provozní marže 25 %.')),
    ['hruba-marze', 'cista-marze']);

  add('cista-marze', 'Čistá marže', 'Fundamenty', ['Čistá marže'],
    'Čistý zisk / tržby – kolik procent z každé utržené koruny firmě nakonec zůstane.',
    P('Zahrnuje i úroky a daně.', EX('Tržby 100, čistý zisk 15 → čistá marže 15 %.')),
    []);

  add('fcf-marze', 'FCF marže', 'Fundamenty', ['FCF marže'],
    'Volné peněžní toky / tržby – kolik procent tržeb se promění ve volnou hotovost.',
    P('Doplňuje čistou marži pohledem na skutečnou hotovost.', EX('Tržby 50 mld., FCF 10 mld. → FCF marže 20 %.')),
    ['fcf']);

  add('ebitda', 'EBITDA', 'Fundamenty', ['EBITDA'],
    'Provozní zisk před úroky, daněmi a odpisy. Přibližná „provozní vydělávací síla“.',
    P('EBITDA vynechává odpisy, takže se hodí na srovnání firem s různým majetkem.',
      EX('Provozní zisk 8 mld. + odpisy 2 mld. → EBITDA 10 mld.'),
      POZOR('Odpisy jsou skutečný náklad – u firem s drahými stroji EBITDA vypadá lépe, než je.')),
    ['ev-ebitda', 'cisty-dluh-ebitda']);

  add('roe', 'ROE', 'Fundamenty', ['ROE', 'rentabilita vlastního kapitálu'],
    'Čistý zisk / vlastní kapitál – jak dobře firma zhodnocuje peníze akcionářů.',
    P('ROE nad 15 % se považuje za dobré.',
      EX('Vlastní kapitál 50 mld., zisk 10 mld. → ROE 20 %.'),
      POZOR('Když firma odkupy hodně snížila vlastní kapitál, ROE může být nesmyslně vysoké.')),
    ['vlastni-kapital']);

  add('vlastni-kapital', 'Vlastní kapitál', 'Fundamenty', ['vlastní kapitál', 'VK', 'účetní hodnota'],
    'Majetek firmy minus všechny její dluhy. Co by teoreticky zbylo akcionářům.',
    P('Říká se mu i účetní hodnota. Je základem pro P/B a ROE.', EX('Majetek 80 mld., dluhy 50 mld. → vlastní kapitál 30 mld.')),
    ['pb', 'roe', 'dluh-vk']);

  add('dluh-vk', 'Dluh / vlastní kapitál', 'Fundamenty', ['Dluh/VK'],
    'Kolik má firma dluhů na každou korunu vlastního kapitálu.',
    P('Nad 2 je firma hodně zadlužená (u bank a utilit je to běžné).', EX('Dluh 40 mld., vlastní kapitál 20 mld. → Dluh/VK = 2,0.')),
    ['vlastni-kapital']);

  add('cisty-dluh-ebitda', 'Čistý dluh / EBITDA', 'Fundamenty', ['Č. dluh/EBITDA', 'čistý dluh'],
    'Za kolik let by firma splatila čistý dluh z provozního zisku. Záporné = má víc hotovosti než dluhu.',
    P('Pod 2 je obvykle v pohodě, nad 4 je to už velké zadlužení.', EX('Čistý dluh 30 mld., EBITDA 10 mld. → 3,0.')),
    ['ebitda']);

  add('zpetny-odkup', 'Zpětný odkup akcií', 'Fundamenty', ['zpětné odkupy', 'zpětný odkup', 'buyback', 'odkupy', 'Čisté zpětné odkupy'],
    'Firma kupuje vlastní akcie z trhu. Zbylým akcionářům se tím zvětší podíl na zisku.',
    P('Odkupy snižují počet akcií, takže roste zisk na akcii (EPS) i bez růstu celkového zisku.',
      EX('Zisk 10 mld., akcií 2 mld. → EPS 5. Po odkupu 10 % akcií: 10 / 1,8 → EPS 5,56.')),
    ['akcie-v-obehu', 'buyback-yield']);

  add('akcie-v-obehu', 'Počet akcií v oběhu', 'Fundamenty', ['Akcie 1R', 'počet akcií'],
    'Změna počtu akcií za rok. Záporná = odkupy (dobré pro akcionáře), kladná = ředění.',
    P('Když firma vydává nové akcie (např. jako odměny zaměstnancům), tvůj podíl se „ředí“.',
      EX('Akcie 1R = −3 % → firma za rok snížila počet akcií o 3 %.')),
    ['zpetny-odkup']);

  add('fiskalni-rok', 'Fiskální rok', 'Fundamenty', ['fiskální rok', 'fiskálního roku', 'fiskální'],
    'Účetní rok firmy. Nemusí začínat v lednu.',
    P('Apple má fiskální rok od října do září, Microsoft od července do června.',
      EX('„Fiskální rok 2026“ u Microsoftu skončí 30. 6. 2026.')),
    ['ttm']);

  add('vykazy-sec', 'Výkazy SEC (10-K, 10-Q)', 'Fundamenty', ['SEC', 'SEC EDGAR', 'Filingy SEC', '10-K', '10-Q', '10-K/10-Q', 'filing', 'XBRL', 'EDGAR'],
    'Povinné zprávy amerických firem úřadu SEC: 10-K je roční, 10-Q čtvrtletní výkaz.',
    P('SEC (americký dozor nad trhem) zveřejňuje výkazy v databázi EDGAR. Web z nich strojově (XBRL) počítá fundamenty.',
      EX('Firma podá 10-Q za Q3 v listopadu – druhý den má web nové tržby a zisk.')),
    ['gaap']);

  add('gaap', 'GAAP', 'Fundamenty', ['GAAP', 'jednorázové položky'],
    'Americká účetní pravidla. Čísla podle GAAP jsou srovnatelná mezi firmami.',
    P('Firmy často ukazují i „upravený“ zisk bez jednorázových položek. Web používá čísla podle GAAP.',
      EX('Firma prodá budovu se ziskem 2 mld. – GAAP zisk vyskočí, ale je to jednorázové.')),
    ['vykazy-sec']);

  // =================== UDÁLOSTI A ZPRÁVY ===================
  add('odhad-eps', 'Odhad EPS', 'Události a zprávy', ['Odhad EPS', 'Odhad', 'konsenzuální odhad'],
    'Průměrný odhad analytiků, jaký zisk na akcii firma ohlásí.',
    P('Trh nehodnotí jen samotný zisk, ale hlavně to, jestli předčil odhad.', EX('Odhad EPS 1,20 USD, skutečnost 1,30 USD → překvapení +8,3 %.')),
    ['eps', 'eps-prekvapeni']);

  add('eps-prekvapeni', 'Překvapení EPS', 'Události a zprávy', ['EPS překv.', 'Překvapení', 'Nad odhadem', 'Skutečnost', 'Minulé výsledky (EPS)', 'EPS vs. odhad'],
    'O kolik se skutečný zisk na akcii lišil od odhadu analytiků. „Nad odhadem“ = kolikrát ze 4 čtvrtletí.',
    P('Kladné překvapení = firma vydělala víc, než se čekalo.',
      EX('Odhad 2,00 USD, skutečnost 2,10 USD → překvapení +5 %. „Nad odhadem 3/4“ = tři ze čtyř posledních čtvrtletí lepší.'),
      POZOR('Firmy často odhady mírně překonají, protože je samy „řídí“ dolů. Cena může po dobrých výsledcích i spadnout.')),
    ['odhad-eps']);

  add('insider', 'Insider', 'Události a zprávy', ['Insideři', 'insider', 'insiderů', 'insidery'],
    'Člověk z vedení firmy (ředitel, člen představenstva) nebo velký akcionář. Své obchody musí hlásit.',
    P('Obchody insiderů se hlásí úřadu SEC formulářem Form 4. Nákup z vlastních peněz bývá silnější signál než prodej. Web počítá nákupy a prodeje za posledních 120 dní.',
      EX('Ředitelka koupí akcie za 2 mil. USD – věří firmě. Prodej může mít banální důvod (daně, koupě domu).')),
    ['plan-10b5-1']);

  add('insider-saldo', 'Saldo insiderů', 'Události a zprávy', ['Insider saldo'],
    'Nákupy minus prodeje insiderů za 120 dní v USD.',
    P('Záporné saldo je u velkých firem normální.', EX('Nákupy 1 mil. USD, prodeje 15 mil. USD → saldo −14 mil. USD.')),
    ['insider']);

  add('plan-10b5-1', 'Plán 10b5-1', 'Události a zprávy', ['10b5-1', 'plánovaných (10b5-1)'],
    'Předem naplánovaný prodej akcií insiderem. Má malou výpovědní hodnotu.',
    P('Plán se nastavuje měsíce dopředu, aby insider nemohl obchodovat podle čerstvých tajných informací.',
      EX('Manažerka v lednu nastaví, že každé čtvrtletí prodá 1 000 akcií – prodeje pak běží automaticky.')),
    []);

  add('form-4', 'Form 4', 'Události a zprávy', ['Form 4'],
    'Formulář, kterým insider do 2 pracovních dnů hlásí SEC svůj obchod s akciemi firmy.',
    P('Z Form 4 web počítá nákupy a prodeje insiderů.', EX('Ředitel koupí akcie v pondělí, Form 4 se objeví do středy.')),
    ['insider', 'vykazy-sec']);

  add('f13', '13F hlášení', 'Události a zprávy', ['13F fondů', '13F', 'Známé fondy (13F)', 'Form 13F'],
    'Čtvrtletní hlášení velkých investičních fondů o tom, které akcie drží.',
    P('Fondy nad 100 mil. USD musí každé čtvrtletí zveřejnit své pozice. Hlášení vychází se zpožděním až 45 dní.',
      EX('„13F fondů = 4“ → čtyři ze sledovaných velkých fondů titul drží.')),
    ['vykazy-sec']);

  add('split', 'Split akcií', 'Události a zprávy', ['Splity', 'split', '✂️ split'],
    'Rozdělení akcie na více kusů. Cena za kus klesne, ale hodnota tvého podílu zůstane stejná.',
    P('Firma dělá split, aby akcie byla „levnější“ za kus. Pro investora se nic nemění.',
      EX('Split 10:1: měla jsi 1 akcii za 1 000 USD, teď máš 10 akcií po 100 USD.')),
    []);

  // =================== MAKRO – TEPLOMĚR RIZIKA ===================
  add('teplomer-rizika', 'Teploměr tržního rizika', 'Makro', ['Teploměr tržního rizika', 'Skóre', 'skóre rizika'],
    'Jedno číslo 0–100 z několika ukazatelů stresu na trhu. Čím vyšší, tím víc napětí.',
    P('Skóre je průměr rizikových percentilů několika ukazatelů (VIX, kreditní přirážky, výnosová křivka, finanční podmínky, propad S&P 500, šíře trhu). Zóny: pod 25 klid, 25–75 normál, 75–90 napětí, nad 90 stres.',
      EX('Skóre 82 → „napětí“: víc ukazatelů je na hodnotách, které se v historii objevují jen zřídka.'),
      POZOR('Není to předpověď ani signál k nákupu či prodeji. Popisuje, co se děje teď.')),
    ['percentil', 'zony-rizika']);

  add('zony-rizika', 'Zóny rizika', 'Makro', ['klid', 'normál', 'napětí', 'stres', 'Zóny'],
    'Pásma teploměru: klid (pod 25), normál (25–75), napětí (75–90), stres (nad 90).',
    P('Zóny jsou jen popisky, aby se skóre dalo rychle přečíst.', EX('Skóre 15 = klid, 60 = normál, 95 = stres (jako v březnu 2020).')),
    ['teplomer-rizika']);

  add('percentil', 'Percentil', 'Makro', ['percentil', 'pct.', 'rizikový percentil'],
    'Kolik procent historických hodnot bylo nižších než dnešní. 90. percentil = vyšší než 90 % historie.',
    P('Percentil ukazuje, jak neobvyklá je dnešní hodnota vůči minulosti.',
      EX('VIX je na 80. percentilu → v 80 % dní za sledované období byl VIX nižší než dnes.')),
    ['teplomer-rizika']);

  add('kreditni-prirazka', 'Kreditní přirážka', 'Makro', ['Kreditní přirážka', 'Kreditní přirážka Baa – 10Y', 'Baa', 'kreditní spread'],
    'O kolik vyšší úrok platí firmy oproti státu. Když roste, věřitelé se bojí.',
    P('Porovnává výnos firemních dluhopisů s ratingem Baa (nižší kvalita, ale ještě „investiční“) a výnos 10letých amerických státních dluhopisů.',
      EX('Firemní dluhopisy Baa nesou 6 %, státní 4 % → přirážka 2 p.b. Při krizi 2008 vyskočila přes 6 p.b.')),
    ['hy-spread']);

  add('hy-spread', 'HY spread', 'Makro', ['HY spread', 'HY spread (%)', 'HY spread (rizikové dluhopisy)', 'high yield', 'BAMLH0A0HYM2'],
    'Přirážka k úroku u nejrizikovějších firemních dluhopisů (high yield). Vysoká = strach na trhu.',
    P('High yield („junk“) dluhopisy vydávají zadlužené nebo slabší firmy. Rozdíl jejich úroku proti státním dluhopisům je citlivý ukazatel nálady.',
      EX('HY spread 3 % = klid. V březnu 2020 vyskočil přes 10 %.')),
    ['kreditni-prirazka']);

  add('vynosova-krivka', 'Výnosová křivka', 'Makro', ['Výnosová křivka', 'Výnosová křivka 10Y – 2Y', '10Y – 2Y', 'invertovaná', 'plochá křivka', 'Výnosové křivky', 'USA – Treasury (par yield)', 'Eurozóna – AAA státní dluhopisy (spot)'],
    'Rozdíl mezi úrokem dlouhých (10 let) a krátkých (2 roky) státních dluhopisů USA.',
    P('Normálně dlouhé dluhopisy nesou vyšší úrok. Když je krátký úrok vyšší (křivka je invertovaná), trh často čeká zpomalení ekonomiky.',
      EX('10Y výnos 4,2 %, 2Y výnos 4,6 % → 10Y – 2Y = −0,4 p.b., křivka je invertovaná.'),
      POZOR('Invertovaná křivka v minulosti předcházela recesím, ale s různým a dlouhým zpožděním.')),
    []);

  add('nfci', 'Finanční podmínky (NFCI)', 'Makro', ['NFCI', 'Finanční podmínky', 'Finanční podmínky (NFCI, Chicago Fed)'],
    'Index Chicagského Fedu, jak snadné je si půjčit. Nad 0 = přísnější než průměr, pod 0 = volnější.',
    P('Zahrnuje úroky, přirážky, kolísání trhů a ochotu bank půjčovat.', EX('NFCI −0,5 = peníze jsou levné a snadno dostupné. NFCI +1 = financování je drahé a těžké.')),
    ['teplomer-rizika']);

  add('sire-trhu', 'Šíře trhu', 'Makro', ['Šíře', 'Šíře: tickery nad SMA200', 'tickery nad SMA200'],
    'Kolik titulů z tvého seznamu je nad svým 200denním průměrem. Měří, jestli roste „celý trh“, nebo jen pár titulů.',
    P('Když nad SMA 200 je většina titulů, růst je široký. Když jen pár, trh táhne jen úzká skupina.',
      EX('Ze 10 tickerů je 7 nad SMA 200 → šíře 70 %.')),
    ['sma200']);

  // =================== MAKRO – SEKTORY A REGIONY ===================
  const sek = (id, term, aliases, short, ex) => add(id, term, 'Makro', aliases, short, P(short, EX(ex)));
  sek('sektor-komunikace', 'Sektor Komunikace', ['Komunikace', 'Komunikační služby'],
    'Telekomunikace, internetové platformy, média a zábava.', 'Alphabet (Google), Meta, Netflix, Deutsche Telekom.');
  sek('sektor-zbytna-spotreba', 'Sektor Zbytná spotřeba', ['Zbytná spotřeba', 'cyklická spotřeba'],
    'Věci, bez kterých se dá žít a lidé je omezí, když šetří: auta, oblečení, cestování.', 'Amazon, Tesla, McDonald’s, Nike.');
  sek('sektor-zakladni-spotreba', 'Sektor Základní spotřeba', ['Základní spotřeba', 'necyklická spotřeba'],
    'Věci, které lidé kupují i v krizi: jídlo, drogerie, nápoje.', 'Procter & Gamble, Coca-Cola, Nestlé, Walmart.');

  // =================== MĚNY A KRYPTO ===================
  add('kurz-cnb', 'Kurz ČNB', 'Měny a krypto', ['ČNB', 'kurz ČNB', '(ČNB)', 'kurzy ČNB'],
    'Oficiální kurz, který Česká národní banka vyhlašuje každý pracovní den odpoledne.',
    P('Web používá kurzy ČNB pro přepočet do korun. Broker ti při směně dá kurz trochu horší (svou marži).',
      EX('ČNB vyhlásí EUR 25,10 Kč. Broker ti směnu udělá třeba za 25,25 Kč.')),
    ['vynos-v-kc']);

  add('kurzove-riziko', 'Kurzové (měnové) riziko', 'Měny a krypto', ['vliv kurzu', 'kurzové riziko', 'měnové riziko', 'vč. vlivu kurzu'],
    'Riziko, že ti změna kurzu sníží výnos v korunách, i když investice v cizí měně rostla.',
    P('Při investování v cizích měnách se k výnosu titulu přičítá (nebo odečítá) změna kurzu.',
      EX('ETF v USD +8 %, dolar vůči koruně −10 % → v korunách asi −2,8 %.')),
    ['vynos-v-kc']);

  add('stablecoin', 'Stablecoin (USDT)', 'Měny a krypto', ['USDT', 'stablecoin'],
    'Kryptoměna navázaná na dolar – 1 USDT ≈ 1 USD. Na kryptoburzách slouží jako „dolar“.',
    P('Ceny z Binance jsou v páru s USDT, což je prakticky totéž co USD.',
      EX('BTC/USDT = 90 000 → bitcoin stojí asi 90 000 USD.'),
      POZOR('Stablecoin je jen tak dobrý, jak spolehlivý je jeho vydavatel.')),
    []);

  // =================== PÁKA A DERIVÁTY ===================
  add('pakovy-produkt', 'Pákový produkt', 'Páka a deriváty', ['Pákové varianty', 'Páková varianta', 'Pákové produkty', 'Pákové produkty na tento podklad', 'pákový produkt', 'Pákový produkt'],
    'Fond nebo ETP, který denně násobí pohyb podkladu (×2, ×3). Zisky i ztráty jsou větší.',
    P('Pákový produkt se snaží za jeden den udělat 2× nebo 3× změnu svého podkladu (akcie nebo indexu). Na Přehledu se neukazuje jako samostatný řádek, ale na detailu firmy.',
      EX('NVDA za den +4 % → produkt ×3 asi +12 %. NVDA −4 % → produkt asi −12 %.'),
      POZOR('Za delší dobu výsledek neodpovídá „3× výnos podkladu“ (viz decay). Při velkém propadu může přijít o většinu hodnoty.')),
    ['paka', 'decay', 'denni-rebalancovani', 'podklad']);

  add('paka', 'Páka', 'Páka a deriváty', ['Páka', '×2', '×3', '2×', '3×', 'pákou'],
    'Násobek, kterým produkt zesiluje denní pohyb podkladu. ×3 = trojnásobek.',
    P('Páka zvyšuje výnos i riziko stejně. Záporná páka (−×) znamená short.',
      EX('Páka ×2, podklad dnes −5 % → produkt přibližně −10 %.')),
    ['pakovy-produkt', 'short']);

  add('short', 'Short (obrácená pozice)', 'Páka a deriváty', ['short', 'Short', '−×', '-1x'],
    'Produkt, který vydělává, když podklad klesá, a ztrácí, když roste.',
    P('Short produkty se používají k sázce na pokles nebo k zajištění.',
      EX('Short ×1, podklad −3 % → produkt +3 %. Podklad +3 % → produkt −3 %.'),
      POZOR('I short platí jen pro jeden den, za delší dobu se výsledek liší.')),
    ['paka', 'denni-rebalancovani']);

  add('podklad', 'Podklad (podkladové aktivum)', 'Páka a deriváty', ['podklad', 'podkladu', 'podkladové aktivum'],
    'Akcie nebo index, jehož pohyb pákový produkt kopíruje a násobí.',
    P('Podkladem produktu 3× NVDA je akcie Nvidia.', EX('Podklad +1 % za den → produkt ×3 asi +3 %.')),
    ['pakovy-produkt']);

  add('denni-rebalancovani', 'Denní rebalancování', 'Páka a deriváty', ['denní rebalancování', 'rebalancují denně', 'denně rebalancovaná páka', 'rebalancování'],
    'Pákový produkt každý den znovu nastaví páku, takže páka platí jen pro jeden den.',
    P('Proto se za delší dobu výsledek skládá z denních změn a liší se od „páka × výnos podkladu“.',
      EX('Podklad: +10 %, pak −10 % → celkem −1 %. Produkt ×3: +30 %, pak −30 % → celkem −9 %, ne −3 %.')),
    ['decay', 'pakovy-produkt']);

  add('naivne-1r', 'Naivně 1R', 'Páka a deriváty', ['Naivně 1R', 'naivní páka', 'Naivně'],
    'Kolik by produkt vydělal, kdyby fungoval jednoduše jako páka × roční výnos podkladu.',
    P('Je to jen srovnávací číslo. Skutečnost se od něj liší kvůli dennímu rebalancování a poplatkům.',
      EX('Podklad za rok +20 %, páka ×3 → naivně +60 %.')),
    ['decay']);

  add('decay', 'Decay (ztráta z volatility)', 'Páka a deriváty', ['decay', 'Rozdíl (decay)', 'volatility decay', 'Rozdíl'],
    'Rozdíl mezi skutečným výnosem pákového produktu a „páka × výnos podkladu“. V kolísavém trhu bývá záporný.',
    P('Kvůli dennímu rebalancování pákový produkt v rozkolísaném trhu bez trendu ztrácí. Přibližně L·(L−1)/2·σ² ročně (L = páka, σ = volatilita podkladu). V silném klidném trendu může být decay naopak kladný.',
      EX('Podklad za rok +20 %, naivně ×3 = +60 %, skutečně produkt +38 % → decay −22 p.b.'),
      POZOR('Čím vyšší páka a volatilita, tím větší decay. Proto se pákové produkty obvykle nedrží dlouho.')),
    ['denni-rebalancovani', 'naivne-1r', 'volatilita']);

  add('naklady-financovani', 'Náklady financování a swapy', 'Páka a deriváty', ['náklady financování', 'swapy', 'swap'],
    'Poplatky, které pákový produkt platí za vypůjčené peníze nebo za smlouvy s bankou. Snižují výnos.',
    P('Páka znamená, že produkt pracuje s víc penězi, než má. Tyto „půjčky“ něco stojí, zvlášť při vysokých úrokových sazbách.',
      EX('Při sazbách 5 % může produkt ×3 platit za financování i přes 10 % ročně.')),
    ['pakovy-produkt', 'decay']);
})();
