/* Učebnice – pojmy část B (agent gloss_b): indexy, ETF a fondy, dividendy, fundamenty z SEC/Yahoo,
 * analytici, SEC podání, kalendář, makro, alerty, měny a krypto.
 * Kontrakt: window.INV_GLOSSARY.push({id, term, aliases, short, long, cat, see}).
 * Načítá se před glossary.js / terms.js / tooltip.js. Jen vysvětlení pojmů, žádná investiční doporučení. */
(() => {
  'use strict';
  const G = window.INV_GLOSSARY = window.INV_GLOSSARY || [];
  const P = s => `<p>${s}</p>`;
  // l = výklad, ex = příklad s čísly, w = „Na co si dát pozor“
  const T = (o) => G.push({
    id: o.id, term: o.term, aliases: o.al || [], short: o.s, cat: o.cat, see: o.see || [],
    long: P(o.l) + (o.ex ? P(`<b>Příklad:</b> ${o.ex}`) : '') + (o.w ? P(`<b>Na co si dát pozor:</b> ${o.w}`) : ''),
  });

  // =====================================================================
  // INDEXY
  // =====================================================================
  const Z = 'Základy';
  T({ id: 'idx-index', cat: Z, term: 'Index (akciový index)', al: ['Index', 'Indexy', 'akciový index', 'čistý index', 'čisté indexy'],
    s: 'Číslo, které ukazuje, jak se daří celé skupině akcií (třeba 500 největším firmám USA). Nedá se koupit přímo.',
    l: 'Index je „teploměr“ trhu: z cen vybraných akcií se podle pevných pravidel spočítá jedno číslo. Když index roste, daří se většině firem v něm. Index sám koupit nejde – kupuje se fond (ETF), který ho kopíruje. Na webu mají indexy symbol začínající stříškou ^ (např. ^GSPC).',
    ex: 'S&amp;P 500 stál 4 000 bodů a za rok 4 800 bodů. Index tedy vzrostl o 20 % – zhruba tolik by vydělal ETF, který ho kopíruje (minus poplatky, plus dividendy).',
    w: 'Body indexu nejsou koruny ani dolary. Důležitá je procentní změna, ne výše čísla. Různé indexy se podle bodů srovnávat nedají.',
    see: ['idx-vazeni', 'idx-cenovy-vynosovy', 'etf-etf', 'benchmark'] });
  T({ id: 'idx-vazeni', cat: Z, term: 'Vážení indexu', al: ['vážení podle kapitalizace', 'vážený tržní kapitalizací', 'cenově vážený', 'free float'],
    s: 'Pravidlo, jak velký vliv má každá firma na index. Většinou platí: čím větší firma, tím víc index hýbe.',
    l: 'Většina indexů je vážená tržní kapitalizací (hodnotou firmy na burze): největší firmy mají největší váhu. Některé staré indexy (Dow Jones, Nikkei 225) jsou vážené cenou akcie – dražší akcie má větší vliv, bez ohledu na velikost firmy. „Free float“ znamená, že se počítají jen akcie volně obchodované na burze.',
    ex: 'Když v S&amp;P 500 tvoří Apple 7 % a vzroste o 10 %, posune celý index o cca 0,7 %. Malá firma s váhou 0,02 % by ho při stejném růstu skoro nepohnula.',
    w: 'Index „500 firem“ může být ve skutečnosti silně závislý na pár gigantech – deset největších firem dnes tvoří přes třetinu S&amp;P 500.',
    see: ['idx-index', 'idx-dow', 'idx-nikkei'] });
  T({ id: 'idx-cenovy-vynosovy', cat: Z, term: 'Cenový vs. výnosový index', al: ['cenový index', 'výnosový index', 'total return', 'performance index'],
    s: 'Cenový index sleduje jen ceny akcií, výnosový (total return) navíc počítá se znovu investovanými dividendami.',
    l: 'Většina známých indexů (S&amp;P 500, Dow Jones, Euro Stoxx 50) je cenová – dividendy v nich nejsou. Výnosová verze předpokládá, že každou dividendu hned znovu investuješ. Německý DAX je výjimka: běžně uváděný DAX je výnosový.',
    ex: 'Za 10 let S&amp;P 500 (cenový) +150 %, verze s dividendami +190 %. Rozdíl ~40 procentních bodů jsou dividendy a jejich zhodnocení.',
    w: 'Při srovnávání fondu s indexem hlídej, kterou verzi indexu používáš, jinak fond vypadá lepší nebo horší, než je.',
    see: ['idx-index', 'idx-dax', 'div-dividenda'] });
  T({ id: 'idx-sp500', cat: Z, term: 'S&P 500', al: ['S&P 500', 'S&P500', 'SP500', '^GSPC', 'S&P 500 (^GSPC)'],
    s: 'Index 500 velkých amerických firem (Apple, Microsoft, Nvidia…). Nejsledovanější akciový index na světě.',
    l: 'S&amp;P 500 počítá agentura S&amp;P Dow Jones Indices od roku 1957. Obsahuje zhruba 500 největších a ziskových firem USA a je vážený tržní kapitalizací. Pokrývá asi 80 % hodnoty amerického akciového trhu, proto se bere jako „americký trh“. Na Yahoo má symbol ^GSPC, kopírují ho např. ETF CSPX nebo SPY.',
    ex: 'Dlouhodobě S&amp;P 500 vydělával kolem 10 % ročně včetně dividend (v dolarech), ale v roce 2008 spadl o 38 % a v roce 2022 o 19 %.',
    w: 'Je to index v dolarech – pro investora v korunách se k výsledku přičítá nebo odečítá změna kurzu USD/CZK.',
    see: ['idx-index', 'idx-es-futures', 'kurzove-riziko', 'benchmark'] });
  T({ id: 'idx-dow', cat: Z, term: 'Dow Jones Industrial Average', al: ['Dow Jones', 'DJIA', 'Dow', '^DJI'],
    s: 'Nejstarší americký index – jen 30 velkých firem a vážený cenou akcie, ne velikostí firmy.',
    l: 'Dow Jones vznikl v roce 1896 a dnes obsahuje 30 známých amerických firem. Zvláštnost: větší vliv má akcie s vyšší cenou za kus, ne větší firma. Proto ho odborníci berou spíš jako tradiční symbol než přesný obraz trhu.',
    ex: 'Akcie za 500 USD, která vzroste o 1 %, pohne Dow Jonesem desetkrát víc než akcie za 50 USD, která vzroste také o 1 %.',
    w: 'Zprávy často hlásí „Dow spadl o 500 bodů“. Při hodnotě kolem 40 000 bodů je to jen asi 1,2 % – vždy se dívej na procenta.',
    see: ['idx-vazeni', 'idx-sp500'] });
  T({ id: 'idx-nasdaq-comp', cat: Z, term: 'Nasdaq Composite', al: ['Nasdaq Composite', '^IXIC', 'NASDAQ Composite'],
    s: 'Index všech (přes 3 000) akcií obchodovaných na burze Nasdaq. Hodně technologických firem.',
    l: 'Nasdaq Composite zahrnuje skoro všechny akcie z burzy Nasdaq, velké i malé. Protože na Nasdaqu je většina amerických technologických firem, index se hýbe hlavně podle nich. Bývá kolísavější než S&amp;P 500.',
    ex: 'V roce 2022 klesl Nasdaq Composite o 33 %, zatímco S&amp;P 500 o 19 %; v roce 2023 naopak vzrostl o 43 %.',
    w: 'Neplést s Nasdaq-100 – to je jen 100 největších nefinančních firem z této burzy.',
    see: ['idx-nasdaq100', 'cal-nyse'] });
  T({ id: 'idx-nasdaq100', cat: Z, term: 'Nasdaq-100', al: ['Nasdaq-100', 'Nasdaq 100', 'NASDAQ-100', '^NDX'],
    s: '100 největších nefinančních firem z burzy Nasdaq – hlavně technologie (Apple, Microsoft, Nvidia, Amazon).',
    l: 'Nasdaq-100 je výběr 100 největších firem z Nasdaqu bez bank a pojišťoven. Kopíruje ho známý fond QQQ (v Evropě např. EQQQ). Je silně soustředěný: pár největších firem tvoří přes 40 % indexu.',
    ex: 'Za 10 let do roku 2024 vydělal Nasdaq-100 přibližně 17 % ročně, S&amp;P 500 asi 13 % – ale s výrazně většími propady (2022: −33 %).',
    w: 'Vysoký výnos z minulosti je hlavně výsledek úspěchu pár technologických gigantů. Je to sázka na jedno odvětví, ne široce rozložená investice.',
    see: ['idx-nasdaq-comp', 'idx-vazeni'] });
  T({ id: 'idx-russell2000', cat: Z, term: 'Russell 2000', al: ['Russell 2000', '^RUT'],
    s: 'Index 2 000 menších amerických firem (small caps). Ukazuje, jak se daří „menším“ podnikům v USA.',
    l: 'Russell 2000 obsahuje menší firmy z širšího indexu Russell 3000. Tyto firmy víc závisí na domácí ekonomice USA a na úrokových sazbách (často mají víc dluhů). Kolísá víc než S&amp;P 500.',
    ex: 'Největší firma v Russell 2000 má hodnotu jen pár miliard dolarů – Apple má přes 3 000 miliard. Ve slabých letech index klesá víc: 2022 −21 %.',
    w: 'Malé firmy nejsou automaticky lepší ani horší – jen mají jiné riziko. Část z nich je ztrátová.',
    see: ['idx-sp500', 'mac-urokova-sazba'] });
  T({ id: 'idx-vix', cat: 'Riziko', term: 'VIX (index strachu)', al: ['VIX', '^VIX', 'VIX (strach)', 'index strachu'],
    s: 'Kolik kolísání trh čeká u S&P 500 v příštích 30 dnech. Pod 15 klid, nad 30 strach a panika.',
    l: 'VIX se počítá z cen opcí na S&amp;P 500. Říká, jak velké roční výkyvy (v %) investoři očekávají v příštím měsíci. Když trh padá, lidé kupují pojištění (opce), ty zdraží a VIX vyskočí. Proto se mu říká „index strachu“.',
    ex: 'VIX = 20 znamená, že trh čeká kolísání kolem 20 % ročně, tj. zhruba ±5,8 % za měsíc. V březnu 2020 vystřelil VIX přes 80, v klidných obdobích bývá 12–15.',
    w: 'VIX sám nekoupíš. Fondy a ETP „na VIX“ fungují přes futures a dlouhodobě skoro vždy ztrácejí – nejsou na držení.',
    see: ['idx-sp500', 'idx-futures'] });
  T({ id: 'idx-eurostoxx50', cat: Z, term: 'Euro Stoxx 50', al: ['Euro Stoxx 50', 'EURO STOXX 50', '^STOXX50E', 'SX5E'],
    s: '50 největších firem z eurozóny (např. ASML, LVMH, SAP, TotalEnergies). Hlavní index „Evropy v eurech“.',
    l: 'Euro Stoxx 50 obsahuje 50 vedoucích firem ze zemí, které platí eurem. Neobsahuje Británii ani Švýcarsko (ty tam eurem neplatí). Je to cenový index v eurech.',
    ex: 'Když Euro Stoxx 50 vzroste o 10 % a euro proti koruně oslabí o 2 %, investor v korunách vydělá zhruba 8 %.',
    w: 'Široký evropský trh lépe pokrývá např. Stoxx Europe 600; padesátka je jen výběr gigantů.',
    see: ['idx-dax', 'idx-euronext100', 'kurzove-riziko'] });
  T({ id: 'idx-dax', cat: Z, term: 'DAX', al: ['DAX', '^GDAXI', 'DAX 40'],
    s: 'Index 40 největších německých firem (SAP, Siemens, Allianz…). Na rozdíl od většiny indexů zahrnuje dividendy.',
    l: 'DAX sleduje 40 velkých firem z Frankfurtské burzy (do roku 2021 jich bylo 30). Běžně uváděný DAX je výnosový: dividendy se do něj započítávají, jako by byly znovu investovány. Proto vychází „lépe“ než cenové indexy.',
    ex: 'DAX vzrostl o 15 %, ale Euro Stoxx 50 o 12 % – část rozdílu je jen v tom, že DAX obsahuje dividendy (ročně cca 2–3 %).',
    w: 'Při srovnání DAXu s jinými indexy si pamatuj na dividendy uvnitř – jinak srovnáváš nesrovnatelné.',
    see: ['idx-cenovy-vynosovy', 'idx-eurostoxx50', 'cal-xetra'] });
  T({ id: 'idx-ftse100', cat: Z, term: 'FTSE 100', al: ['FTSE 100', '^FTSE', 'Footsie'],
    s: '100 největších firem na londýnské burze. Hodně těžařů, ropy, bank a farmacie, vysoké dividendy.',
    l: 'FTSE 100 („Footsie“) obsahuje stovku největších firem z London Stock Exchange. Velká část jejich tržeb pochází ze zahraničí, takže index často roste, když slábne britská libra. Má málo technologických firem.',
    ex: 'Dividendový výnos FTSE 100 bývá kolem 3,5–4 % ročně, u S&amp;P 500 jen kolem 1,3–1,5 %.',
    w: 'Ceny akcií v Londýně jsou často v pencích (GBp), ne v librách – 250 GBp = 2,50 GBP.',
    see: ['cal-lse', 'fx-gbp-pence'] });
  T({ id: 'idx-nikkei', cat: Z, term: 'Nikkei 225', al: ['Nikkei 225', 'Nikkei', '^N225'],
    s: 'Hlavní japonský index 225 firem z Tokia (Toyota, Sony…). Je vážený cenou akcie, podobně jako Dow Jones.',
    l: 'Nikkei 225 sleduje 225 velkých japonských firem. Jako Dow Jones je vážený cenou akcie, takže pár drahých akcií (např. Fast Retailing) má velký vliv. Japonský trh se dlouho vzpamatovával z bubliny – Nikkei překonal rekord z roku 1989 až v roce 2024.',
    ex: 'Nikkei stál na konci roku 1989 na 38 916 bodech, v roce 2009 na zhruba 7 000 (−82 %) a rekord překonal až po 34 letech.',
    w: 'Japonský jen (JPY) hodně kolísá – pro investora v korunách může kurz výsledek výrazně změnit.',
    see: ['idx-vazeni', 'kurzove-riziko'] });
  T({ id: 'idx-hangseng', cat: Z, term: 'Hang Seng', al: ['Hang Seng', 'Hang Seng Index', '^HSI', 'HSI'],
    s: 'Hlavní index burzy v Hongkongu – velké čínské a hongkongské firmy (Tencent, Alibaba, banky).',
    l: 'Hang Seng obsahuje zhruba 80 největších firem obchodovaných v Hongkongu. Je to hlavní okno zahraničních investorů do čínských firem. Hodně ho ovlivňuje politika Číny a vztahy s USA.',
    ex: 'Hang Seng byl na vrcholu v lednu 2018 kolem 33 000 bodů, v roce 2022 spadl pod 15 000 (víc než −50 %).',
    w: 'Vyšší politické riziko: regulace, sankce a omezení pro zahraniční investory se mohou změnit rychle.',
    see: ['idx-index', 'idx-msci-em'] });
  T({ id: 'idx-euronext100', cat: Z, term: 'Euronext 100', al: ['Euronext 100', '^N100', 'N100'],
    s: '100 největších firem obchodovaných na burzách skupiny Euronext (Paříž, Amsterdam, Brusel, Lisabon, Milán…).',
    l: 'Euronext je skupina evropských burz. Index Euronext 100 vybírá stovku největších a nejlikvidnějších firem napříč nimi – hlavně z Francie a Nizozemska (LVMH, ASML, TotalEnergies). Je to cenový index v eurech.',
    ex: 'Když ASML (váha několik %) spadne o 10 %, Euronext 100 klesne jen kvůli němu zhruba o 0,5 %.',
    w: 'Hodně se překrývá s Euro Stoxx 50 – mít ETF na oba neznamená dvojí rozložení rizika.',
    see: ['idx-eurostoxx50'] });
  T({ id: 'idx-icesemi', cat: Z, term: 'NYSE Semiconductor Index', al: ['NYSE Semiconductor', 'ICE Semiconductor', '^ICESEMI', 'ICE Semiconductor Index'],
    s: 'Index zhruba 30 největších výrobců čipů a polovodičů obchodovaných v USA (Nvidia, Broadcom, AMD, TSMC…).',
    l: 'Index ICE (NYSE) Semiconductor sleduje velké firmy z oboru čipů. Podle něj se řídí známý ETF SOXX. Polovodiče jsou cyklický obor: když se čipů vyrábí moc, ceny a zisky padají, když jich je nedostatek, rostou.',
    ex: 'V roce 2022 klesly polovodičové indexy zhruba o 35 %, v roce 2023 vzrostly o víc než 60 %.',
    w: 'Je to jeden obor, ne celý trh – kolísá mnohem víc než S&amp;P 500.',
    see: ['idx-nasdaq100', 'idx-index'] });
  T({ id: 'idx-futures', cat: 'Páka a deriváty', term: 'Futures (termínový kontrakt)', al: ['Futures', 'futures', 'termínový kontrakt', 'futures kontrakt'],
    s: 'Dohoda koupit nebo prodat něco (index, zlato, ropu) za dnes dohodnutou cenu k budoucímu datu.',
    l: 'Futures se obchodují na burze a mají pevné datum vypršení. Používají je velcí hráči k zajištění i spekulaci. Na webu je potkáš u symbolů s „=F“: ES=F (S&amp;P 500) nebo GC=F (zlato). Cena futures bývá blízko ceny podkladu, ale ne úplně stejná.',
    ex: 'Zlato spot stojí 2 400 USD/oz, futures se splatností za 2 měsíce 2 415 USD – rozdíl odráží úroky a náklady na skladování.',
    w: 'Futures mají v sobě páku a pro běžného investora nejsou vhodné k přímému obchodování; tady slouží jen jako zdroj ceny.',
    see: ['idx-es-futures', 'mac-zlato'] });
  T({ id: 'idx-es-futures', cat: 'Páka a deriváty', term: 'ES=F (E-mini S&P 500 futures)', al: ['ES=F', 'E-mini S&P 500', 'E-mini', 'futures na S&P 500'],
    s: 'Futures na index S&P 500. Obchodují se skoro 24 hodin denně, takže ukazují náladu trhu i v noci a o víkendu večer.',
    l: 'E-mini S&amp;P 500 je nejobchodovanější futures kontrakt na akciový index. Burza v New Yorku je otevřená jen 15:30–22:00 našeho času, ale ES=F se obchoduje téměř nonstop. Proto podle nich poznáš ráno, jestli americký trh nejspíš otevře nahoru, nebo dolů.',
    ex: 'V 8:00 ráno je ES=F −1,2 %. To naznačuje, že S&amp;P 500 po otevření v 15:30 bude spíš v minusu – ale do té doby se to může otočit.',
    w: 'Cena futures není přesně index – mírně se liší kvůli úrokům a dividendám. Předobchodní nálada se do otevření může úplně změnit.',
    see: ['idx-futures', 'idx-sp500'] });
  T({ id: 'idx-px', cat: Z, term: 'PX (index Pražské burzy)', al: ['PX', 'PX (Praha)', 'index PX', 'FPXAA.PR'],
    s: 'Hlavní index Burzy cenných papírů Praha – zhruba 20 českých firem, největší váhu mají ČEZ, Erste a Komerční banka.',
    l: 'Index PX sleduje nejobchodovanější akcie na pražské burze. Je malý a soustředěný: pár firem (ČEZ, banky, Kofola, Colt CZ…) tvoří většinu indexu. Je cenový a počítá se v korunách.',
    ex: 'Když ČEZ s váhou kolem 20 % spadne o 5 %, PX klesne jen kvůli němu zhruba o 1 %.',
    w: 'Yahoo historii PX nemá, proto se tu nabírá den po dni a dlouhé období může chybět.',
    see: ['cal-bcpp', 'idx-vazeni'] });
  T({ id: 'idx-msci-world', cat: Z, term: 'MSCI World', al: ['MSCI World', 'MSCI ACWI', 'ACWI'],
    s: 'Index zhruba 1 400 velkých firem z 23 vyspělých zemí. MSCI ACWI k nim přidává i rozvíjející se trhy.',
    l: 'MSCI World je oblíbený základ „světových“ ETF. Obsahuje jen vyspělé trhy (USA, Evropa, Japonsko…), USA v něm tvoří kolem 70 %. MSCI ACWI („All Country World Index“) přidává rozvíjející se země jako Čína, Indie či Tchaj-wan.',
    ex: 'Při váze USA 70 % se z každých 10 000 Kč v ETF na MSCI World investuje asi 7 000 Kč do amerických firem.',
    w: '„Celý svět“ v praxi znamená hlavně USA a pár amerických gigantů. Skutečné složení najdeš v sekci Složení fondu / Co skutečně držím.',
    see: ['idx-ftse-all-world', 'idx-msci-em', 'etf-lookthrough'] });
  T({ id: 'idx-ftse-all-world', cat: Z, term: 'FTSE All-World', al: ['FTSE All-World', 'FTSE All World', 'All-World'],
    s: 'Index přes 4 000 velkých a středních firem z vyspělých i rozvíjejících se zemí. Kopíruje ho např. ETF VWCE.',
    l: 'FTSE All-World pokrývá asi 90 % hodnoty světových akciových trhů. Na rozdíl od MSCI World obsahuje i rozvíjející se trhy (asi 10 %). Proto se často používá jako „jediný fond na celý svět“.',
    ex: 'VWCE (Vanguard FTSE All-World, akumulační) má TER 0,19 % – za rok tě 100 000 Kč v něm stojí asi 190 Kč.',
    w: 'Ani tento index nedrží malé firmy a USA v něm tvoří zhruba 60–65 %.',
    see: ['idx-msci-world', 'etf-ter'] });
  T({ id: 'idx-msci-em', cat: Z, term: 'MSCI Emerging Markets', al: ['MSCI Emerging Markets', 'MSCI EM', 'MSCI EM IMI'],
    s: 'Index firem z rozvíjejících se zemí – Čína, Indie, Tchaj-wan, Jižní Korea, Brazílie… Kopíruje ho např. EIMI.',
    l: 'Rozvíjející se trhy jsou země, které rychle rostou, ale mají méně stabilní politiku, měny a pravidla. Verze IMI navíc zahrnuje i malé firmy. Největší váhu mají Čína, Indie a Tchaj-wan (TSMC).',
    ex: 'Mezi lety 2011 a 2020 rostl MSCI EM v průměru jen asi o 4 % ročně, MSCI World skoro o 10 % – vyšší růst ekonomik se do akcií nepromítl automaticky.',
    w: 'Vyšší kolísání a měnová rizika; jednotlivé země mohou být náhle omezeny (např. Rusko 2022 vyřazeno na nulu).',
    see: ['idx-msci-world', 'idx-hangseng'] });

  // =====================================================================
  // ETF A FONDY
  // =====================================================================
  const E = 'ETF a fondy';
  T({ id: 'etf-etf', cat: E, term: 'ETF (burzovně obchodovaný fond)', al: ['ETF', 'ETFs', 'burzovně obchodovaný fond', 'indexový fond'],
    s: 'Fond, který se kupuje na burze jako akcie a obvykle kopíruje index – jedním nákupem máš stovky firem.',
    l: 'ETF (Exchange Traded Fund) sbírá peníze mnoha investorů a nakupuje za ně akcie podle indexu. Ty vlastníš podíl ve fondu. Výhody: nízké poplatky, široké rozložení a snadný nákup u brokera. Peníze ve fondu jsou oddělené od majetku správce.',
    ex: 'Za 3 000 Kč koupíš jeden kus ETF na S&amp;P 500 a nepřímo tak vlastníš malý kousek 500 firem.',
    w: 'Ne každé ETF je široké a bezpečné – existují i úzká, oborová nebo pákové produkty. Vždy se podívej na index, TER a velikost fondu.',
    see: ['etf-ucits', 'etf-ter', 'etf-etp', 'idx-index'] });
  T({ id: 'etf-etp', cat: E, term: 'ETP, ETC a ETN', al: ['ETP', 'ETC', 'ETN', 'burzovně obchodovaný produkt'],
    s: 'ETP je souhrnné označení pro produkty obchodované na burze. ETF je fond, ETC a ETN jsou dluhopisy na komodity či indexy.',
    l: 'ETP (Exchange Traded Product) je zastřešující pojem. ETF je fond s odděleným majetkem. ETC (Exchange Traded Commodity) sleduje komoditu, např. zlato, a bývá krytá fyzickým kovem. ETN (Exchange Traded Note) je dluhopis vydavatele, který slibuje výnos podle indexu – když vydavatel zkrachuje, můžeš přijít o peníze.',
    ex: 'Zlaté ETC (např. 4GLD) drží v trezoru skutečné zlato. Pákový produkt na Nasdaq-100 3× je obvykle ETP/ETN, ne klasický fond.',
    w: 'U ETN a ETC nesete i riziko vydavatele. Pákové a inverzní ETP nejsou určené k dlouhodobému držení.',
    see: ['etf-etf', 'mac-zlato'] });
  T({ id: 'etf-ucits', cat: E, term: 'UCITS', al: ['UCITS', 'UCITS ETF'],
    s: 'Evropská pravidla pro fondy, která chrání drobné investory (rozložení rizika, dohled, oddělený majetek).',
    l: 'UCITS je směrnice EU. Fond s označením UCITS musí dodržovat limity (např. žádná firma nad 10 %, s výjimkami), mít depozitáře a pravidelně zveřejňovat informace. Evropský drobný investor kupuje prakticky jen UCITS ETF – americké ETF (SPY, QQQ) mu broker kvůli chybějícímu dokumentu KID obvykle neprodá.',
    ex: 'Místo amerického SPY koupíš irský CSPX (iShares Core S&amp;P 500 UCITS ETF) – sleduje stejný index.',
    w: 'UCITS neznamená „bez rizika“. Fond stále může prodělat, když klesá trh.',
    see: ['etf-etf', 'etf-domicil'] });
  T({ id: 'etf-ter', cat: E, term: 'TER (celková nákladovost)', al: ['TER', 'TER (roční náklady)', 'roční náklady fondu', 'Náklady fondu'],
    s: 'Kolik % ročně si fond bere za správu. Strhává se průběžně z ceny fondu, nic neplatíš zvlášť.',
    l: 'TER (Total Expense Ratio) zahrnuje poplatek správci a další provozní náklady fondu. Nevidíš ho na výpisu – fond si ho bere po troškách každý den, takže je „schovaný“ ve výsledku. U širokých indexových ETF bývá 0,05–0,25 %, u aktivních fondů 1–2 %.',
    ex: 'Máš ve fondu 100 000 Kč a TER je 0,20 % → zaplatíš zhruba 200 Kč ročně. Při TER 1,5 % by to bylo 1 500 Kč – za 20 let rozdíl v desítkách tisíc.',
    w: 'TER nezahrnuje poplatky brokera ani rozdíl mezi nákupní a prodejní cenou. Malé rozdíly v TER (0,07 vs. 0,12 %) jsou méně důležité než správný výběr indexu.',
    see: ['etf-etf', 'etf-aum'] });
  T({ id: 'etf-aum', cat: E, term: 'Velikost fondu (AUM)', al: ['AUM', 'Velikost fondu', 'velikost fondu', 'spravovaný majetek'],
    s: 'Kolik peněz fond spravuje. Velký fond bývá levnější a stabilnější, velmi malý může být zrušen.',
    l: 'AUM (Assets Under Management) je celková hodnota majetku ve fondu. Fond s miliardami eur se jen tak nezruší. Fondy pod zhruba 100 mil. EUR jsou pro správce málo výdělečné a hrozí jejich sloučení nebo zrušení.',
    ex: 'VWCE spravuje přes 15 mld. EUR – bezpečná velikost. ETF s 40 mil. EUR je na webu označen ⚠ malý fond.',
    w: 'Při zrušení fondu peníze neztratíš – fond akcie prodá a vyplatí ti hotovost. Může ale vzniknout daňová povinnost a musíš znovu investovat.',
    see: ['etf-maly-fond', 'etf-ter'] });
  T({ id: 'etf-maly-fond', cat: E, term: 'Malý fond', al: ['⚠ malý fond', 'malý fond'],
    s: 'Fond s majetkem pod 100 mil. EUR. Má vyšší riziko, že ho správce zruší nebo sloučí s jiným.',
    l: 'Správce na malém fondu málo vydělává, proto takové fondy časem ruší. Upozornění na webu vzniká, když velikost fondu klesne pod 100 milionů EUR (hranici jde změnit v alertech, pravidlo etf_profile).',
    ex: 'Oborové ETF na vodíkové firmy s 60 mil. EUR: správce ho může s měsíční výpovědí zavřít a vyplatit podílníky.',
    w: 'Zrušení fondu znamená nucený prodej v nevhodnou chvíli a možné zdanění zisku.',
    see: ['etf-aum', 'alert-etf-profile'] });
  T({ id: 'etf-acc-dist', cat: E, term: 'Akumulační vs. distribuční', al: ['Acc/Dist', 'Acc vs. Dist', 'akumulační vs. distribuční'],
    s: 'Akumulační fond dividendy sám znovu investuje, distribuční ti je vyplácí na účet.',
    l: 'Stejný fond často existuje ve dvou verzích. Akumulační (Acc) dividendy nevyplácí – zvýší se tím cena podílu. Distribuční (Dist) je posílá podílníkům, třeba čtvrtletně. Pro dlouhodobé spoření se v ČR častěji volí akumulační (nic se nedaní, dokud neprodáš).',
    ex: 'Fond vydělá 2 % na dividendách. U Acc verze cena vzroste o ty 2 % navíc; u Dist ti z 100 000 Kč přijde ~2 000 Kč hrubě a cena podílu tolik neporoste.',
    w: 'Celkový výnos je téměř stejný, liší se hlavně daně a to, zda chceš pravidelný příjem.',
    see: ['etf-akumulacni', 'etf-distribucni', 'div-dividenda'] });
  T({ id: 'etf-akumulacni', cat: E, term: 'Akumulační fond (Acc)', al: ['akumulační', 'Akumulační', 'Acc', 'akumulační ETF', 'Akumulační ETF'],
    s: 'Fond nevyplácí dividendy – automaticky je reinvestuje a roste tak jeho cena.',
    l: 'U akumulačního fondu nic nepřichází na účet, takže se z dividend v ČR neplatí daň a nemusíš je vykazovat. Zdaníš až případný zisk při prodeji (a po 3 letech držení může být osvobozený – ověř si aktuální pravidla).',
    ex: 'CSPX je akumulační: dividendy firem z S&amp;P 500 (~1,3 % ročně) si fond nechá a nakoupí za ně další akcie.',
    w: 'V kalendáři dividend akumulační fondy neuvidíš – nevyplácejí nic.',
    see: ['etf-acc-dist', 'etf-distribucni'] });
  T({ id: 'etf-distribucni', cat: E, term: 'Distribuční fond (Dist)', al: ['distribuční', 'Distribuční', 'Dist', 'distribuční ETF', 'ETF dist.', 'Dist.'],
    s: 'Fond pravidelně vyplácí dividendy podílníkům, obvykle čtvrtletně nebo pololetně.',
    l: 'Distribuční fond posílá vybrané dividendy na tvůj účet u brokera. Je to pravidelný příjem, ale každá výplata je v ČR příjem k danění. Pokud peníze znovu investuješ, platíš navíc poplatky za nákup.',
    ex: 'VWRL (distribuční FTSE All-World) vyplácí 4× ročně; při 200 000 Kč a výnosu ~1,8 % přijde zhruba 3 600 Kč hrubě za rok.',
    w: 'Výplata nesníží celkový výnos, ale cena podílu po výplatě o její výši klesne.',
    see: ['etf-acc-dist', 'div-dividenda', 'div-srazkova-dan'] });
  T({ id: 'etf-domicil', cat: E, term: 'Domicil fondu', al: ['Domicil', 'domicil'],
    s: 'Země, kde je fond založen a registrován (často Irsko nebo Lucembursko). Ovlivňuje daně uvnitř fondu.',
    l: 'Domicil určuje, jaké zákony na fond dopadají. Irské fondy mají smlouvu s USA, díky které platí z amerických dividend jen 15% srážkovou daň (lucemburské 30 %). Proto jsou na americké akcie oblíbené irské ETF.',
    ex: 'Dva fondy na S&amp;P 500 se stejným TER: irský ztratí na srážkové dani ~0,2 % ročně, lucemburský ~0,4 %.',
    w: 'Domicil fondu není totéž co burza, kde ho kupuješ – irský fond se může obchodovat ve Frankfurtu.',
    see: ['etf-ucits', 'div-srazkova-dan', 'isin'] });
  T({ id: 'etf-replikace', cat: E, term: 'Replikace', al: ['Replikace', 'fyzická replikace', 'syntetická replikace', 'optimalizovaný vzorek'],
    s: 'Způsob, jak fond kopíruje index: koupí všechny akcie (fyzicky), jen vzorek, nebo přes swap s bankou (synteticky).',
    l: 'Fyzická plná replikace = fond drží všechny akcie z indexu. Optimalizovaný vzorek = drží jen část, která se indexu dost podobá (u indexů s tisíci firmami). Syntetická = fond drží jiné akcie a s bankou má dohodu (swap), že mu vyplatí výnos indexu.',
    ex: 'Fond na FTSE All-World má ~4 000 firem v indexu, ale drží třeba 3 700 – to je vzorek.',
    w: 'U syntetických fondů existuje malé riziko protistrany (banky). Ani jeden způsob není automaticky lepší.',
    see: ['etf-etf', 'etf-tracking'] });
  T({ id: 'etf-tracking', cat: E, term: 'Odchylka od indexu (tracking difference)', al: ['tracking difference', 'tracking error', 'odchylka od indexu'],
    s: 'O kolik se výnos fondu liší od výnosu indexu, který kopíruje. Ideálně co nejméně.',
    l: 'Fond nikdy nekopíruje index dokonale – platí poplatky, daně z dividend a obchodní náklady. Rozdíl za rok se jmenuje tracking difference. Někdy je dokonce lepší než TER, protože fond půjčuje akcie a vydělá navíc.',
    ex: 'Index +10,00 %, fond +9,85 % → tracking difference −0,15 %.',
    see: ['etf-ter', 'etf-replikace'] });
  T({ id: 'etf-datum-vzniku', cat: E, term: 'Datum vzniku fondu', al: ['Datum vzniku', 'datum vzniku', 'založení fondu'],
    s: 'Kdy fond začal fungovat. Starší fond má delší historii, ze které se dá posoudit, jak dobře kopíruje index.',
    l: 'Nový fond nemá dlouhou historii, takže výkonnost za 5 nebo 10 let neuvidíš. Starší a velký fond je obvykle prověřený.',
    ex: 'Fond založený v roce 2019 nemá data za finanční krizi 2008 – jak by se choval, se dá odhadnout jen z indexu.',
    see: ['etf-aum'] });
  T({ id: 'etf-spravce', cat: E, term: 'Správce fondu (emitent)', al: ['Správce', 'správce fondu', 'emitent fondu', 'iShares (emitent)'],
    s: 'Firma, která fond založila a řídí (iShares/BlackRock, Vanguard, Xtrackers, Amundi…).',
    l: 'Správce fond vytváří, vybírá index a stará se o nákupy akcií. Tvoje peníze ale nejsou v jeho rozvaze – majetek fondu je oddělený a hlídá ho depozitář. I kdyby správce zkrachoval, akcie ve fondu zůstávají podílníkům.',
    ex: 'iShares je značka BlackRocku, největšího správce na světě s více než 10 bilionů USD.',
    see: ['etf-etf', 'etf-ucits'] });
  T({ id: 'etf-podkladovy-index', cat: E, term: 'Podkladový index fondu', al: ['podkladový index', 'index fondu'],
    s: 'Index, který ETF kopíruje. Rozhoduje o tom, co ve fondu doopravdy je.',
    l: 'Název fondu bývá dlouhý, ale nejdůležitější je, jaký index sleduje. Dva fondy se stejným indexem jsou téměř zaměnitelné, i když je vydávají různí správci. V profilu fondu je index uveden vedle nadpisu.',
    ex: 'CSPX i VUAA sledují S&amp;P 500 – výsledky se liší jen o setiny procenta.',
    see: ['idx-index', 'etf-etf'] });
  T({ id: 'etf-slozeni', cat: E, term: 'Složení fondu (top 10 pozic)', al: ['Složení fondu', 'Top 10 pozic', 'Váha ve fondu'],
    s: 'Které firmy fond drží a jakou váhou (kolik % peněz fondu je v každé z nich).',
    l: 'Váha ukazuje, kolik procent fondu tvoří jedna firma. Top 10 pozic napoví, jak moc je fond soustředěný. U fondů na celý svět bývá top 10 kolem 20–25 %, u Nasdaq-100 přes 50 %.',
    ex: 'Váha Applu 4,5 % ve fondu znamená, že z tvých 10 000 Kč je 450 Kč v akciích Apple.',
    w: 'Složení se mění. Údaj je vždy k určitému datu, uvedenému u zdroje.',
    see: ['etf-lookthrough', 'idx-vazeni'] });
  T({ id: 'etf-lookthrough', cat: E, term: 'Look-through (co skutečně držím)', al: ['Look-through', 'look-through', 'Co skutečně držím', 'Top firem napříč portfoliem'],
    s: 'Pohled „skrz“ ETF: kolik peněz máš ve skutečnosti v jednotlivých firmách, zemích a sektorech přes všechny fondy.',
    l: 'Když máš víc ETF, často drží stejné firmy. Look-through sečte váhy všech fondů a přímých akcií. Ukáže tak skutečné rozložení – a třeba i to, že máš v jedné firmě víc, než sis myslela. Počítá se jen v tvém prohlížeči.',
    ex: '50 % ve VWCE (Apple ~4 %) a 50 % v CSPX (Apple ~7 %) → přes ETF máš v Applu ~5,5 % peněz, plus případné přímé akcie.',
    w: 'U některých fondů jsou k dispozici jen top 10 pozic, takže čísla jsou přibližná.',
    see: ['etf-slozeni', 'etf-zeme-sektory'] });
  T({ id: 'etf-zeme-sektory', cat: E, term: 'Rozložení podle zemí a sektorů', al: ['Země a sektory', 'rozložení podle zemí'],
    s: 'Kolik % fondu nebo portfolia je v jednotlivých zemích (USA, Japonsko…) a odvětvích (IT, finance, zdravotnictví…).',
    l: 'Sektory dělí firmy podle oboru podnikání (standard GICS: IT, Finance, Průmysl, Zdravotnictví…). Země určují, kde firma sídlí. Pomáhá to poznat, jestli nejsi příliš závislá na jedné zemi nebo jednom oboru.',
    ex: 'MSCI World: USA ~70 %, IT ~25 %. Pokud k tomu přikoupíš Nasdaq-100, podíl IT a USA ještě vzroste.',
    see: ['etf-lookthrough', 'etf-meny-podkladu'] });
  T({ id: 'etf-meny-podkladu', cat: E, term: 'Měny podkladových aktiv', al: ['Měny podkladových akcií', 'Měny podkladových aktiv', 'měna podkladu'],
    s: 'V jakých měnách vydělávají firmy uvnitř fondu. Rozhoduje o měnovém riziku víc než měna, ve které fond kupuješ.',
    l: 'ETF na S&amp;P 500 můžeš koupit v eurech na Xetře, ale uvnitř jsou americké akcie v dolarech. Když dolar oslabí, fond v eurech zlevní, ať je obchodován v jakékoli měně. Měna obchodování je jen „cenovka“.',
    ex: 'S&amp;P 500 v USD +10 %, dolar k euru −5 % → ETF v eurech vydělá zhruba +4,5 %.',
    w: 'Měnově zajištěné (hedged) třídy fondu tento vliv omezují, ale stojí něco navíc.',
    see: ['kurzove-riziko', 'etf-zeme-sektory'] });
  T({ id: 'etf-cilove-vahy', cat: E, term: 'Cílové váhy', al: ['Cílové váhy z watchlistu', 'cílová váha', 'cílové váhy'],
    s: 'Kolik % portfolia chceš mít v každé investici podle svého plánu (zapsáno ve watchlistu).',
    l: 'Cílové váhy jsou tvůj plán rozložení peněz. Když se trh pohne, skutečné váhy se od plánu vzdálí. Vrátit je zpět se nazývá rebalancování – prodáš část toho, co vyrostlo, nebo přikoupíš to, co zaostalo.',
    ex: 'Plán 80 % VWCE a 20 % EIMI. Po roce je to 85/15 → při dalším nákupu přikoupíš EIMI.',
    see: ['etf-lookthrough'] });

  // =====================================================================
  // DIVIDENDY
  // =====================================================================
  const D = 'Dividendy';
  T({ id: 'div-dividenda', cat: D, term: 'Dividenda', al: ['Dividenda', 'dividenda', 'Dividendy', 'dividendy'],
    s: 'Část zisku, kterou firma vyplácí akcionářům – obvykle v penězích za každou akcii.',
    l: 'O dividendě rozhoduje vedení firmy (v ČR valná hromada). Firma ji nemusí vyplácet – mladé rostoucí firmy zisky raději investují. Dividenda se uvádí jako částka na jednu akcii.',
    ex: 'Coca-Cola vyplácí 0,51 USD na akcii čtvrtletně. Se 100 akciemi dostaneš 4× ročně 51 USD hrubě, tedy 204 USD za rok.',
    w: 'Dividenda není „peníze navíc“: v den ex-date cena akcie zhruba o její výši klesne.',
    see: ['div-ex-date', 'div-vynos', 'div-srazkova-dan'] });
  T({ id: 'div-ex-date', cat: D, term: 'Ex-date (ex-dividendový den)', al: ['Ex-date', 'ex-date', 'Ex-dividend', 'ex-dividend', 'ex-div', 'Příští ex-div.', 'Do ex-div.', 'Další ex-date', 'Měsíce ex-date', 'Ex-dividend den'],
    s: 'První den, kdy už akcie nenese nárok na nejbližší dividendu. Kup nejpozději den předem.',
    l: 'Nárok na dividendu má ten, kdo akcii drží na konci obchodního dne <b>před</b> ex-date. Koupíš-li v den ex-date, dividendu už nedostaneš. Prodáš-li v den ex-date, nárok ti zůstane. V ten den cena akcie obvykle klesne zhruba o výši dividendy.',
    ex: 'Ex-date je ve středu 10. 6. Koupíš v úterý 9. 6. → dividenda je tvoje. Koupíš ve středu → nedostaneš ji, ale koupíš o dividendu levněji.',
    w: 'Nakoupit těsně před ex-date jen kvůli dividendě se nevyplatí: cena klesne a z dividendy ještě zaplatíš daň.',
    see: ['div-rozhodny-den', 'div-den-vyplaty', 'alert-ex-div-soon'] });
  T({ id: 'div-rozhodny-den', cat: D, term: 'Rozhodný den', al: ['Rozhodný den', 'Rozhodný den dividendy', 'rozhodný den', 'record date'],
    s: 'Den, ke kterému firma zjišťuje, kdo je akcionář a dostane dividendu (nebo smí hlasovat na valné hromadě).',
    l: 'U většiny trhů je dnes rozhodný den stejný jako ex-date nebo den po něm, protože obchody se vypořádávají za 1–2 dny. Pro tebe je důležitější ex-date – podle něj se řídí, kdy musíš akcii mít.',
    ex: 'ČEZ: rozhodný den pro dividendu 30. 6., ex-date 29. 6. → akcie musíš mít koupené nejpozději 28. 6.',
    see: ['div-ex-date', 'cal-valna-hromada'] });
  T({ id: 'div-den-vyplaty', cat: D, term: 'Den výplaty', al: ['Výplata', 'Výplata dividendy', 'Do výplaty', 'Měsíce výplat', 'den výplaty', 'Nejbližší výplata'],
    s: 'Den, kdy firma dividendu skutečně pošle. Na účet u brokera dorazí obvykle v ten den nebo o pár dní později.',
    l: 'Mezi ex-date a výplatou bývá několik dní až týdnů. Nárok už máš, jen čekáš na peníze. Na webu se nepotvrzené dny výplaty označují vlnovkou „~“.',
    ex: 'Apple: ex-date 12. 5., výplata 15. 5. ČEZ: ex-date v červnu, výplata až v srpnu.',
    see: ['div-ex-date', 'div-kalendar-prijmu'] });
  T({ id: 'div-vynos', cat: D, term: 'Dividendový výnos', al: ['Výnos 12M', 'Div. výnos', 'dividendový výnos', 'Výnos div.'],
    s: 'Kolik % z ceny akcie dostaneš za rok na dividendách. Počítá se z výplat za posledních 12 měsíců.',
    l: 'Dividendový výnos = roční dividenda ÷ cena akcie. Výnos 12M bere skutečně vyplacené dividendy za poslední rok. Když cena akcie spadne, výnos „vyskočí“, i když se dividenda nezměnila.',
    ex: 'Akcie stojí 50 USD a za rok vyplatila 2 USD → výnos 4 %. Spadne-li na 40 USD, výnos je 5 %.',
    w: 'Velmi vysoký výnos (8 % a víc) často znamená, že trh čeká snížení dividendy nebo potíže firmy.',
    see: ['div-fwd-vynos', 'div-dps', 'div-vyplatni-pomer'] });
  T({ id: 'div-fwd-vynos', cat: D, term: 'Odhad výnosu na 12 měsíců (forward)', al: ['Odhad 12M', 'Fwd výnos', 'Odhad příštích 12M', 'DPS fwd', 'forward výnos', 'Odhad příštích 12 měsíců (hrubě)'],
    s: 'Odhad, kolik firma vyplatí v příštích 12 měsících, vyjádřený v % z dnešní ceny.',
    l: 'Web odhaduje budoucí dividendy tak, že vezme loňské termíny posunuté o rok a poslední vyplacenou částku. Termíny potvrzené v kalendáři Yahoo mají přednost. Je to odhad, ne slib firmy.',
    ex: 'Firma platí 4× ročně 0,50 USD, cena 40 USD → odhad 2 USD ÷ 40 = 5 %.',
    w: 'Mimořádné výplaty se do odhadu nepočítají a firma může dividendu kdykoliv změnit.',
    see: ['div-vynos', 'div-jistota'] });
  T({ id: 'div-dps', cat: D, term: 'DPS (dividenda na akcii)', al: ['DPS', 'DPS 12M', 'Dividenda na akcii', 'Na akcii', 'Částka'],
    s: 'Kolik peněz firma vyplatí za jednu akcii (Dividend Per Share).',
    l: 'DPS je základní údaj o dividendě. Abys zjistila svůj příjem, vynásob DPS počtem svých akcií. Historie DPS ukazuje, jestli firma dividendu zvyšuje, nebo škrtá.',
    ex: 'DPS 3 USD ročně × 40 akcií = 120 USD hrubě za rok.',
    see: ['div-dividenda', 'div-rust'] });
  T({ id: 'div-frekvence', cat: D, term: 'Frekvence výplat', al: ['Frekvence', 'frekvence výplat'],
    s: 'Jak často firma nebo fond dividendu vyplácí: měsíčně, čtvrtletně, pololetně nebo ročně.',
    l: 'Americké firmy platí obvykle čtvrtletně, evropské a české často jednou ročně, některé fondy měsíčně. Na celkový výnos to vliv nemá – jen se rozdělí na víc menších výplat.',
    ex: 'Roční dividenda 4 USD: čtvrtletně = 4 × 1 USD, ročně = 1 × 4 USD.',
    w: '„pozastaveno?“ znamená, že poslední výplata neproběhla v obvyklém termínu – firma ji možná zrušila.',
    see: ['div-pozastaveno', 'div-dividenda'] });
  T({ id: 'div-rust', cat: D, term: 'Růst dividendy', al: ['Růst 1R', 'Růst 5R p.a.', 'Růst div. 1R', 'Růst div. 5R'],
    s: 'O kolik % firma zvýšila dividendu za poslední rok (1R) nebo v průměru ročně za 5 let (5R p.a.).',
    l: 'Rostoucí dividenda bývá znak zdravé firmy, která vydělává víc. „p.a.“ = per annum, tedy průměrně za rok. Počítá se z celých kalendářních let.',
    ex: 'DPS před 5 lety 1,00 USD, dnes 1,61 USD → růst 5R p.a. ≈ 10 %.',
    see: ['div-bez-snizeni', 'cagr'] });
  T({ id: 'div-bez-snizeni', cat: D, term: 'Let bez snížení dividendy', al: ['Bez snížení', 'Let bez snížení', 'let bez snížení'],
    s: 'Kolik let po sobě firma dividendu nesnížila. „≥“ znamená, že to platí od začátku dostupných dat.',
    l: 'Dlouhá řada let bez snížení ukazuje stabilní a ukázněnou firmu. Firmy, které dividendu zvyšují 25+ let, se v USA nazývají „dividendoví aristokraté“.',
    ex: 'Coca-Cola zvyšuje dividendu přes 60 let v řadě – i během krizí v letech 2008 a 2020.',
    w: 'Minulost nic nezaručuje: i firma s dlouhou řadou může dividendu jednou snížit.',
    see: ['div-rust', 'alert-dividend-change'] });
  T({ id: 'div-srazkova-dan', cat: D, term: 'Srážková daň', al: ['Srážková daň', 'Srážka', 'Srážk. daň', 'srážka u zdroje', 'Čistě po srážce u zdroje', 'srážková daň'],
    s: 'Daň, kterou z dividendy strhne už země firmy, než peníze dorazí k tobě. Např. USA 15 % (s formulářem W-8BEN).',
    l: 'Každá země má svou sazbu. USA strhnou 15 %, pokud máš u brokera vyplněný W-8BEN, jinak 30 %. Česko strhává 15 %, Británie a Irsko 0 %. V ČR pak dividendy daníš sazbou 15 % a zahraniční srážku si můžeš (do výše české daně) započíst.',
    ex: 'Dividenda 100 USD z USA → po srážce 15 % dostaneš 85 USD. V ČR už nic nedoplácíš, protože 15 % je zaplaceno.',
    w: 'Orientační informace, ne daňové poradenství. Pravidla se mění – ověř si je s daňovým poradcem nebo v pokynech k přiznání.',
    see: ['div-w8ben', 'div-dan-cr', 'div-hrube-ciste'] });
  T({ id: 'div-w8ben', cat: D, term: 'Formulář W-8BEN', al: ['W-8BEN', 'W8BEN'],
    s: 'Americký formulář, kterým brokerovi potvrdíš, že nejsi z USA. Díky němu je srážka z dividend 15 % místo 30 %.',
    l: 'Mezi ČR a USA platí smlouva o zamezení dvojího zdanění. Aby se uplatnila, musí broker vědět, že jsi daňová rezidentka ČR – to je právě W-8BEN. Obvykle se vyplňuje elektronicky při založení účtu a platí 3 roky.',
    ex: 'Dividenda 200 USD: s W-8BEN dostaneš 170 USD, bez něj jen 140 USD.',
    see: ['div-srazkova-dan'] });
  T({ id: 'div-dan-cr', cat: D, term: 'Daň z dividend v ČR', al: ['Čistě po dani v ČR', 'doplatek daně', 'doplatek 15 %'],
    s: 'Dividendy ze zahraničí se v ČR daní 15 %. Co už strhla cizí země, se obvykle započítá, zbytek doplácíš.',
    l: 'Když zahraniční země strhne méně než 15 % (Británie, Irsko 0 %), musíš rozdíl doplatit v daňovém přiznání. Proto web ukazuje částku „čistě po dani v ČR“ s doplatkem 15 % u UK/IE. Akumulační fondy nic nevyplácejí, takže tu daň nevzniká.',
    ex: 'Britská dividenda 1 000 Kč: srážka 0 Kč, v ČR doplatíš 150 Kč → čistě 850 Kč.',
    w: 'Orientačně, nejde o daňové poradenství. Konkrétní povinnost záleží na tvé situaci.',
    see: ['div-srazkova-dan', 'etf-akumulacni'] });
  T({ id: 'div-hrube-ciste', cat: D, term: 'Hrubě a čistě', al: ['Hrubě', 'Čistě', 'hrubě', 'čistě po srážce', 'Čistě po srážce'],
    s: 'Hrubě = dividenda před daněmi. Čistě = co ti skutečně zůstane po srážkové (a případně české) dani.',
    l: 'Firmy oznamují dividendu vždy hrubě. Na účet ti přijde méně, protože země firmy strhne svou daň. V grafu kalendáře je tmavá část čistý příjem, světlá část daň.',
    ex: 'Hrubě 1 000 Kč, srážka 15 % → čistě 850 Kč.',
    see: ['div-srazkova-dan', 'div-kalendar-prijmu'] });
  T({ id: 'div-jistota', cat: D, term: 'Jistota odhadu dividendy', al: ['Jistota', 'Jistota odhadu', 'potvrzeno', 'vyhlášeno'],
    s: '„potvrzeno“ = termín firma oznámila, „odhad“ = dopočítáno z loňska, „vyhlášeno“ = ex-date proběhla, čeká se na výplatu.',
    l: 'Firmy dividendy oznamují postupně, často jen pár týdnů předem. Do té doby web termín odhaduje podle loňska. Jakmile termín vyhlásí kalendář Yahoo nebo firma, změní se štítek na „potvrzeno“.',
    ex: 'V lednu je u Applu květnová dividenda „odhad“; koncem dubna ji firma oznámí a změní se na „potvrzeno“.',
    see: ['div-fwd-vynos', 'div-ex-date'] });
  T({ id: 'div-mimoradna', cat: D, term: 'Mimořádná dividenda', al: ['Mimořádné výplaty', 'mimořádná dividenda', 'mimořádná'],
    s: 'Jednorázová výplata navíc k běžné dividendě – například po prodeji části firmy. Do odhadů se nepočítá.',
    l: 'Mimořádnou dividendu firma vyplatí, když má neobvykle moc peněz. Neopakuje se pravidelně, proto ji web z odhadu příštích 12 měsíců vynechává.',
    ex: 'Firma běžně platí 1 USD ročně a jednou vyplatí navíc 5 USD po prodeji divize. Výnos za ten rok vypadá 6×, ale příští rok bude zase 1 USD.',
    see: ['div-vynos', 'div-fwd-vynos'] });
  T({ id: 'div-pozastaveno', cat: D, term: 'Pozastavená dividenda', al: ['pozastaveno?', 'pozastaveno', 'vynechaná dividenda'],
    s: 'Firma nevyplatila dividendu v obvyklém termínu – možná ji pozastavila nebo zrušila.',
    l: 'Firmy dividendu pozastavují hlavně v těžkých časech, aby šetřily peníze. Otazník znamená, že jde o odhad webu podle chybějící výplaty, ne o potvrzenou zprávu.',
    ex: 'V roce 2020 řada bank a aerolinek dividendy dočasně zastavila.',
    see: ['div-frekvence', 'alert-dividend-change'] });
  T({ id: 'div-vyplatni-pomer', cat: D, term: 'Výplatní poměr (payout ratio)', al: ['Výplatní poměr', 'payout ratio', 'payout'],
    s: 'Kolik % zisku firma vyplatí na dividendách. Nad 100 % platí víc, než vydělá.',
    l: 'Výplatní poměr = dividendy ÷ zisk. Kolem 30–60 % je u běžných firem udržitelné. U utilit a REITů bývá vyšší. Dlouhodobě nad 100 % je varování – firma platí z rezerv nebo dluhu.',
    ex: 'Zisk na akcii 5 USD, dividenda 2 USD → výplatní poměr 40 %.',
    w: 'Jednorázový propad zisku může poměr dočasně vyhnat nad 100 %, aniž je dividenda v ohrožení.',
    see: ['div-vynos', 'eps'] });
  T({ id: 'div-navrzena', cat: D, term: 'Navržená dividenda', al: ['Navrž. div.', 'navrženo představenstvem', 'Výnos návrhu', 'schváleno', 'navržená dividenda'],
    s: 'U českých firem: dividendu nejdřív navrhne vedení, pak ji musí schválit valná hromada.',
    l: 'Představenstvo zveřejní návrh dividendy obvykle s ročními výsledky. Valná hromada (zpravidla na jaře/v létě) o ní hlasuje. Do schválení se částka může změnit.',
    ex: 'Komerční banka navrhne 82 Kč na akcii při ceně 900 Kč → výnos návrhu ≈ 9,1 %.',
    see: ['cal-valna-hromada', 'div-rozhodny-den'] });
  T({ id: 'div-kalendar-prijmu', cat: D, term: 'Kalendář dividendových příjmů', al: ['Kalendář příjmů', 'Očekávaný příjem 12M', 'kalendář dividend'],
    s: 'Graf, kolik korun ti v jednotlivých měsících pravděpodobně přijde na dividendách podle tvého portfolia.',
    l: 'Web vezme tvoje kusy z portfolia (jen v prohlížeči), očekávané výplaty a dnešní kurz ČNB. Sloupce ukazují měsíc výplaty; tmavá část je čistý příjem, světlá srážková daň.',
    ex: '100 akcií KO × 0,51 USD × 23 Kč/USD ≈ 1 170 Kč hrubě v dubnu, po 15% srážce ~1 000 Kč.',
    w: 'Je to odhad – kurz, částky i termíny se mohou změnit.',
    see: ['div-hrube-ciste', 'div-den-vyplaty'] });

  // =====================================================================
  // FUNDAMENTY A OCENĚNÍ (SEC / Yahoo)
  // =====================================================================
  const F = 'Fundamenty', O = 'Ocenění';
  T({ id: 'fund-capex', cat: F, term: 'Capex (investice do majetku)', al: ['capex', 'Capex', 'investice do majetku'],
    s: 'Peníze, které firma utratí za dlouhodobý majetek: továrny, stroje, datová centra.',
    l: 'Capex (capital expenditures) je nutný k udržení a růstu firmy. Odečítá se od provozního cash flow, aby vyšel volný peněžní tok. Těžký průmysl a telekomunikace mají capex vysoký, softwarové firmy nízký.',
    ex: 'Elektrárenská firma utratí 30 % tržeb za nové elektrárny a sítě; softwarová firma jen 3 %.',
    see: ['fcf'] });
  T({ id: 'fund-redeni', cat: F, term: 'Ředění (dilution)', al: ['ředění', 'Ředění', 'akciové odměny', 'emise akcií'],
    s: 'Firma vydá nové akcie, takže tvůj podíl na firmě se zmenší, i když máš stejný počet kusů.',
    l: 'Ředění vzniká při akciových odměnách zaměstnancům, při navýšení kapitálu nebo při akvizici placené akciemi. Mírné ředění (do ~1 % ročně) je u technologických firem běžné.',
    ex: 'Firma má 100 mil. akcií, ty 1 000 kusů = 0,001 %. Vydá 25 mil. nových → tvůj podíl klesne na 0,0008 %.',
    see: ['akcie-v-obehu'] });
  T({ id: 'fund-cape', cat: O, term: 'Shillerovo CAPE', al: ['CAPE', 'Shiller CAPE', 'Shiller CAPE (S&P 500, cena / průměrný reálný zisk 10 let)', 'Shillerovo P/E'],
    s: 'P/E celého trhu S&P 500, ale se ziskem zprůměrovaným za 10 let a očištěným o inflaci. Ukazuje, jak drahý je trh.',
    l: 'CAPE vymyslel ekonom Robert Shiller. Průměr za 10 let vyhlazuje výkyvy hospodářského cyklu. Historicky vyšší CAPE souvisel s nižšími výnosy v dalších 10 letech – ale jako načasování nákupu nefunguje.',
    ex: 'Dlouhodobý medián je kolem 16. V roce 2000 (bublina) přes 44, v roce 2009 kolem 13.',
    w: 'Trh může zůstat „drahý“ podle CAPE mnoho let a dál růst. Je to údaj o dlouhodobých očekáváních, ne signál k prodeji.',
    see: ['ziskovy-vynos', 'idx-sp500'] });

  // =====================================================================
  // ANALYTICI
  // =====================================================================
  const U = 'Události a zprávy';
  T({ id: 'an-konsenzus', cat: U, term: 'Konsenzus analytiků', al: ['Konsenzus analytiků', 'konsenzus', 'Konsenzus'],
    s: 'Průměrný názor analytiků velkých bank na firmu: odhad zisku, cílová cena a doporučení.',
    l: 'Analytici bank (Goldman Sachs, JPMorgan…) píšou o firmách zprávy s odhady. Konsenzus je jejich průměr. U velkých amerických firem jich bývá 30–50, u pražských titulů jen pár.',
    ex: '40 analytiků čeká EPS 6,20 USD – to je konsenzus, se kterým se pak porovná skutečný výsledek.',
    w: 'Konsenzus není pravda ani doporučení pro tebe. Jen ukazuje, co už trh čeká.',
    see: ['an-cilova-cena', 'an-doporuceni', 'an-revize-eps'] });
  T({ id: 'an-cilova-cena', cat: U, term: 'Cílová cena', al: ['Cílová cena 12M', 'cílová cena', 'cíl analytiků'],
    s: 'Cena, na kterou podle analytiků akcie dojde za 12 měsíců. Web ukazuje průměr a rozpětí nejnižší–nejvyšší.',
    l: 'Každý analytik zveřejní svou cílovou cenu. Průměr se porovnává s dnešní cenou – rozdíl v % je „potenciál“. Na proužku je modře průměrný cíl a černě dnešní cena.',
    ex: 'Cena 100 USD, průměrný cíl 115 USD → potenciál +15 %. Rozpětí 80–140 USD ukazuje, jak moc se analytici neshodnou.',
    w: 'Cílové ceny bývají v průměru systematicky optimistické a často se jen přizpůsobují ceně.',
    see: ['an-konsenzus', 'alert-targets'] });
  T({ id: 'an-doporuceni', cat: U, term: 'Doporučení analytiků', al: ['Koupit/Držet/Prodat', 'Doporučení'],
    s: 'Kolik analytiků dává akcii hodnocení koupit, držet a prodat. Nejde o doporučení pro tebe.',
    l: 'Hodnocení „koupit“ výrazně převažuje u většiny firem – „prodat“ analytici dávají nerady. Užitečnější než samotný poměr je, jak se mění v čase (web ukazuje i stav před 3 měsíci).',
    ex: '30 analytiků: 20× koupit, 8× držet, 2× prodat. Před 3 měsíci 15/12/3 → nálada se zlepšila.',
    see: ['an-konsenzus'] });
  T({ id: 'an-revize-eps', cat: U, term: 'Revize odhadů zisku', al: ['revize odhadů', 'revize odhadů zisku', 'Odhad EPS (za 90 dní)', 'Revize EPS'],
    s: 'Jak analytici za posledních 90 dní změnili odhad zisku na akcii. Šipka nahoru = zvýšili, dolů = snížili.',
    l: 'Směr revizí bývá užitečnější než samotná cílová cena. Když analytici odhady zvyšují, firmě se daří lépe, než čekali. Web ukazuje i počet analytiků, kteří za 30 dní odhad zvýšili či snížili.',
    ex: 'Před 90 dny odhad 4,00 USD, dnes 4,40 USD → ↑ +10 %. Při změně o ±10 % se spustí alert eps_revision.',
    see: ['an-konsenzus', 'alert-eps-revision'] });

  // =====================================================================
  // SEC PODÁNÍ A VAROVNÉ SIGNÁLY
  // =====================================================================
  T({ id: 'sec-8k', cat: U, term: '8-K (oznámení důležité události)', al: ['8-K', 'Form 8-K'],
    s: 'Zpráva, kterou americká firma musí podat do 4 pracovních dnů po důležité události (výsledky, odchod CEO…).',
    l: '8-K je rozdělený na číslované položky (Item). Každé číslo znamená jiný typ události. Web sleduje ty, které bývají varovné: 4.02, 4.01, 1.03, 2.06, 1.05 a 5.02. Položka 2.02 znamená zveřejnění výsledků.',
    ex: '8-K 5.02 = odchod nebo jmenování člena vedení; 8-K 2.02 = výsledky hospodaření.',
    see: ['sec-402', 'sec-401', 'sec-8k-202', 'sec-varovne-signaly'] });
  T({ id: 'sec-402', cat: U, term: '8-K 4.02 (výkazy nejsou spolehlivé)', al: ['4.02', '8-K 4.02', 'oprava výkazů'],
    s: 'Firma přiznala, že na dřívější výkazy se nedá spolehnout a opraví je. Jedno z nejvážnějších varování.',
    l: 'Položka 4.02 znamená, že v účetnictví byla nalezena podstatná chyba (nebo i podvod). Firma musí výkazy přepracovat. Akcie po takové zprávě často výrazně klesají.',
    ex: 'Firma oznámí, že zisky za 2 roky byly nadsazené o 15 % → 4.02, cena akcie spadne o desítky procent.',
    see: ['sec-8k', 'sec-varovne-signaly'] });
  T({ id: 'sec-401', cat: U, term: '8-K 4.01 (změna auditora)', al: ['4.01', '8-K 4.01', 'změna auditora'],
    s: 'Firma vyměnila auditora (nebo auditor odešel). Někdy rutina, jindy signál sporu o účetnictví.',
    l: 'Auditor kontroluje účetnictví firmy. Výměna kvůli ceně je běžná. Pokud ale auditor odstoupí sám nebo uvede neshody, je to varovný signál – stojí za to přečíst si podání.',
    ex: 'Firma oznámí, že auditor odstoupil „kvůli nesouhlasu s účtováním tržeb“ → vážné varování.',
    see: ['sec-8k', 'sec-402'] });
  T({ id: 'sec-103', cat: U, term: '8-K 1.03 (insolvence)', al: ['1.03', '8-K 1.03', 'insolvence', 'Chapter 11', 'Chapter 7'],
    s: 'Firma podala návrh na insolvenci (Chapter 11 = reorganizace, Chapter 7 = likvidace) nebo jde do nucené správy.',
    l: 'Při insolvenci mají přednost věřitelé; akcionáři jsou na konci řady a často dostanou nic. Chapter 11 umožňuje firmě pokračovat a restrukturalizovat dluhy, Chapter 7 znamená rozprodání majetku.',
    ex: 'Po Chapter 11 se staré akcie obvykle zruší a nové dostanou věřitelé – původní akcionáři ztratí téměř 100 %.',
    see: ['sec-8k'] });
  T({ id: 'sec-206', cat: U, term: '8-K 2.06 (snížení hodnoty aktiv)', al: ['2.06', '8-K 2.06', 'goodwill', 'odpis', 'snížení hodnoty aktiv'],
    s: 'Firma přiznala, že něco z jejího majetku (např. koupená firma – goodwill) má výrazně menší hodnotu.',
    l: 'Když firma koupí jinou firmu dráž, než je její účetní hodnota, vznikne „goodwill“. Pokud se akvizice nepovede, goodwill se odepíše. Peníze tím přímo neodcházejí, ale je to přiznání špatného rozhodnutí.',
    ex: 'Firma koupila konkurenta za 10 mld., ten nevydělává a odepíše 4 mld. goodwillu → účetní ztráta, 8-K 2.06.',
    see: ['sec-8k'] });
  T({ id: 'sec-105', cat: U, term: '8-K 1.05 (kybernetický incident)', al: ['1.05', '8-K 1.05', 'kybernetický incident'],
    s: 'Firma hlásí významný kybernetický útok nebo únik dat. Povinné od prosince 2023.',
    l: 'Firma musí incident nahlásit do 4 pracovních dnů od chvíle, kdy usoudí, že je podstatný. Dopady bývají pokuty, žaloby a výpadek provozu.',
    ex: 'Ransomware zastaví výrobu na týden → firma podá 8-K 1.05 s odhadem dopadu.',
    see: ['sec-8k'] });
  T({ id: 'sec-502', cat: U, term: '8-K 5.02 (změna CEO/CFO)', al: ['5.02', '8-K 5.02', 'CEO/CFO', 'změna vedení'],
    s: 'Odchod nebo jmenování generálního ředitele (CEO) nebo finančního ředitele (CFO).',
    l: 'Změna vedení může být plánovaná (penze) i náhlá. Nečekaný odchod finančního ředitele někdy předchází účetním problémům. Web pozná CEO/CFO automaticky z textu a může se splést.',
    ex: 'CFO odejde „z osobních důvodů“ týden před výsledky → stojí za pozornost.',
    see: ['sec-8k'] });
  T({ id: 'sec-8k-202', cat: U, term: '8-K 2.02 (výsledky hospodaření)', al: ['8-K 2.02', '2.02', 'Výsledky vyhlášeny'],
    s: 'Oznámení výsledků za čtvrtletí nebo rok. Web z něj ukazuje EPS a porovnání s odhadem.',
    l: 'Americké firmy výsledky zveřejňují tiskovou zprávou a zároveň jako 8-K s položkou 2.02. Je to první oficiální číslo, ještě před podrobným 10-Q.',
    ex: '📊 Výsledky vyhlášeny 30. 10.: EPS 1,64 vs. odhad 1,60 → +2,5 %.',
    see: ['eps-prekvapeni', 'vysledky'] });
  T({ id: 'sec-nt', cat: U, term: 'NT 10-K / NT 10-Q (pozdní podání)', al: ['NT 10-K', 'NT 10-Q', 'pozdní podání'],
    s: 'Firma nestihla podat výroční či čtvrtletní zprávu včas a žádá o odklad. Často souvisí s účetními problémy.',
    l: 'NT znamená „Notification of late filing“. Odklad je 15 dní u 10-K a 5 dní u 10-Q. Velké firmy to dělají výjimečně, takže jde o varovný signál – hlavně když se opakuje.',
    ex: 'Firma místo 10-K podá NT 10-K s vysvětlením „probíhá interní šetření“ → vážné varování.',
    see: ['vykazy-sec', 'sec-varovne-signaly'] });
  T({ id: 'sec-13d', cat: U, term: 'Schedule 13D', al: ['13D', 'Schedule 13D'],
    s: 'Investor získal přes 5 % akcií firmy a chce ji ovlivňovat (aktivista nebo zájemce o převzetí).',
    l: 'Kdo překročí 5 % a nemá jen pasivní záměr, musí do několika dní podat 13D. Uvádí v něm, co s firmou zamýšlí – třeba změnu vedení, prodej části firmy nebo převzetí.',
    ex: 'Aktivistický fond oznámí 6 % podíl a požaduje rozdělení firmy → akcie často krátkodobě posílí.',
    see: ['f13', 'vykazy-sec'] });
  T({ id: 'sec-varovne-signaly', cat: U, term: 'Varovné signály SEC', al: ['Varovné signály SEC', 'SEC var. 12M', 'SEC var. 30D', 'varovné podání'],
    s: 'Výběr podání u SEC, která bývají varovná: pozdní zprávy, opravy výkazů, změna auditora, insolvence, odchod CEO/CFO, 13D.',
    l: 'Na detailu akcie je seznam za 12 měsíců, v Přehledu malá ⚠ u tickeru, pokud se něco objevilo za posledních 30 dní. 🚨 označuje nejvážnější typy. Najetím myši uvidíš vysvětlení.',
    ex: 'U akcie svítí ⚠ – na detailu zjistíš, že jde o 8-K 5.02 (odchod CFO).',
    w: 'Je to jen upozornění, ne verdikt. Vždy si přečti samotné podání.',
    see: ['sec-8k', 'sec-nt', 'alert-sec-warning'] });

  // =====================================================================
  // KALENDÁŘ A UDÁLOSTI
  // =====================================================================
  T({ id: 'cal-dluhopisy-republiky', cat: 'Makro', term: 'Dluhopisy Republiky', al: ['Dluhopisy Republiky', 'upisování', 'upisovací období', 'Dluhopisy Republiky – začíná upisování'],
    s: 'Státní dluhopisy ČR pro občany. Dají se koupit jen v upisovacím období, které web hlídá v kalendáři.',
    l: 'Stát si od občanů půjčuje přes Dluhopisy Republiky (prodej přes portál Peníze státu / dluhopisy.gov.cz). Existují verze s pevným úrokem, s úrokem podle inflace (Protiinflační) nebo s úrokem rostoucím s časem. Kupovat se dají jen v určitých obdobích.',
    ex: 'Upisování od 1. 3. do 31. 3., emise 15. 4. Pevný úrok 4 % → z 100 000 Kč dostaneš 4 000 Kč ročně před zdaněním.',
    w: 'Před splatností jde dluhopis obvykle prodat jen zpět státu s ohledem na podmínky emise. Přečti si emisní podmínky.',
    see: ['dluhopis', 'alert-bond-window'] });
  T({ id: 'cal-fomc', cat: 'Makro', term: 'FOMC (zasedání Fedu)', al: ['FOMC', 'FOMC – rozhodnutí o sazbách Fedu'],
    s: 'Výbor americké centrální banky (Fed), který 8× ročně rozhoduje o úrokových sazbách v USA.',
    l: 'FOMC (Federal Open Market Committee) mění sazbu, za kterou si banky půjčují. Rozhodnutí se zveřejní ve 20:00 našeho času a trhy na ně často silně reagují – víc ale na výhled než na samotnou změnu, kterou trh obvykle čeká.',
    ex: 'Fed sníží sazbu o 0,25 p.b. z 4,50 % na 4,25 % → horní mez rozpětí je 4,25 %.',
    see: ['mac-fed', 'centralni-banka', 'mac-kalshi'] });
  T({ id: 'cal-cpi', cat: 'Makro', term: 'US CPI (zveřejnění inflace USA)', al: ['US CPI', 'US CPI – inflace (index spotřebitelských cen)'],
    s: 'Den, kdy americký úřad BLS zveřejní inflaci za minulý měsíc (ve 14:30 našeho času). Trhy na něj silně reagují.',
    l: 'Vyšší než čekaná inflace znamená, že Fed může nechat sazby vysoko déle – akcie i dluhopisy pak bývají pod tlakem. Nižší inflace naopak trhy obvykle potěší.',
    ex: 'Trh čeká 3,0 %, vyjde 3,3 % → S&amp;P 500 ten den klesne třeba o 1,5 %.',
    see: ['mac-cpi', 'mac-inflace'] });
  T({ id: 'cal-nfp', cat: 'Makro', term: 'US NFP (zaměstnanost v USA)', al: ['US NFP', 'NFP', 'Employment Situation', 'US NFP – zaměstnanost (Employment Situation)'],
    s: 'Měsíční zpráva, kolik pracovních míst v USA přibylo (Non-Farm Payrolls). Vychází obvykle první pátek v měsíci.',
    l: 'NFP ukazuje sílu americké ekonomiky. Silný trh práce znamená vyšší mzdy a možnou inflaci, slabý naznačuje zpomalení. Fed tento údaj pečlivě sleduje.',
    ex: 'Očekávání +180 000 míst, skutečnost +50 000 → obavy ze zpomalení, výnosy dluhopisů klesnou.',
    see: ['cal-fomc', 'mac-recese'] });
  T({ id: 'cal-nyse', cat: U, term: 'NYSE a Nasdaq (americké burzy)', al: ['NYSE', 'USA (NYSE/Nasdaq)', 'Nasdaq', 'NASDAQ', 'New York Stock Exchange'],
    s: 'Dvě největší akciové burzy světa, obě v New Yorku. Otevřeno 15:30–22:00 našeho času.',
    l: 'NYSE je tradiční burza (Coca-Cola, JPMorgan), Nasdaq elektronická burza s většinou technologických firem (Apple, Microsoft, Nvidia). Pro investora se obchodování na obou chová stejně.',
    ex: 'Koupíš akcii Applu v 10:00 ráno našeho času → broker obchod provede až po 15:30, kdy Nasdaq otevře (pokud nenabízí předobchodní seanci).',
    see: ['idx-nasdaq-comp', 'svatek-burzy'] });
  T({ id: 'cal-xetra', cat: U, term: 'Xetra (Frankfurt)', al: ['Xetra (Frankfurt)', 'Frankfurtská burza'],
    s: 'Elektronická obchodní platforma frankfurtské burzy. Nejčastější místo, kde Evropané kupují ETF v eurech.',
    l: 'Na Xetře se obchodují německé akcie (DAX) i tisíce ETF. Tickery z Xetry mají na Yahoo koncovku .DE (např. VWCE.DE). Otevřeno 9:00–17:30.',
    ex: 'VWCE.DE = Vanguard FTSE All-World obchodovaný v eurech na Xetře.',
    see: ['idx-dax', 'cal-lse'] });
  T({ id: 'cal-lse', cat: U, term: 'London Stock Exchange (LSE)', al: ['LSE', 'London Stock Exchange'],
    s: 'Londýnská burza. Obchodují se tu britské akcie a mnoho ETF v USD, GBP i EUR. Tickery mají koncovku .L.',
    l: 'Na LSE se obchoduje např. CSPX.L nebo EIMI.L (v dolarech). Britské akcie mají ceny často v pencích (GBp). Otevřeno 9:00–17:30 našeho času.',
    ex: 'CSPX.L stojí 600 USD za kus – je to stejný fond jako SXR8.DE v eurech, jen jiná burza a měna.',
    see: ['idx-ftse100', 'fx-gbp-pence'] });
  T({ id: 'cal-bcpp', cat: U, term: 'Burza cenných papírů Praha (BCPP)', al: ['BCPP', 'Burza cenných papírů Praha', 'pse.cz', 'PSE'],
    s: 'Pražská burza. Obchoduje se tu asi 20–30 českých a středoevropských akcií v korunách. Tickery mají koncovku .PR.',
    l: 'Na BCPP najdeš ČEZ, Komerční banku, Erste, Monetu, Kofolu a další. Hlavní index je PX. Česká firemní oznámení (dividendy, valné hromady) web stahuje z Patria RSS a pse.cz.',
    ex: 'CEZ.PR = akcie ČEZ v korunách na pražské burze.',
    see: ['idx-px', 'cal-oznameni-emitenta'] });
  T({ id: 'cal-valna-hromada', cat: U, term: 'Valná hromada', al: ['Valná hromada', 'VH', 'Rozhodný den pro VH', 'valná hromada'],
    s: 'Výroční schůze akcionářů. Schvaluje mimo jiné dividendu, účetní závěrku a volí členy dozorčí rady.',
    l: 'Každý akcionář může na valné hromadě hlasovat podle počtu akcií. U českých firem schvaluje dividendu navrženou představenstvem. Kdo smí hlasovat, určuje rozhodný den pro VH.',
    ex: 'Valná hromada ČEZ v červnu schválí dividendu 52 Kč na akcii.',
    see: ['div-navrzena', 'div-rozhodny-den'] });
  T({ id: 'cal-oznameni-emitenta', cat: U, term: 'Oznámení emitenta', al: ['Oznámení emitenta', 'Oznámení firmy', 'Firemní kalendář', 'oznámení emitenta'],
    s: 'Oficiální zprávy, které firma z pražské burzy zveřejňuje: dividendy, výsledky, vnitřní informace, změny akcionářů.',
    l: 'Emitent = firma, která vydala akcie. Burzovní firmy musí zveřejňovat informace, které mohou ovlivnit cenu. Web je třídí do kategorií a důležité zvýrazní; dluhopisová oznámení skrývá.',
    ex: 'Kategorie „vnitřní informace“ + titulek „Změna výhledu na rok 2026“ = důležité oznámení.',
    see: ['cal-vnitrni-informace', 'alert-cz-announcement'] });
  T({ id: 'cal-vnitrni-informace', cat: U, term: 'Vnitřní informace', al: ['vnitřní informace', 'Vnitřní informace', 'inside information'],
    s: 'Nezveřejněná informace, která by mohla výrazně pohnout cenou akcie. Firma ji musí co nejdřív zveřejnit.',
    l: 'Podle evropského nařízení MAR musí firma vnitřní informace (např. nečekaný zisk, ztrátu, akvizici) bez odkladu oznámit všem najednou. Obchodovat na jejich základě před zveřejněním je trestné.',
    ex: 'Firma zjistí, že roční zisk bude o 30 % nižší → zveřejní vnitřní informaci ještě týž den.',
    see: ['cal-oznameni-emitenta', 'cal-transakce-manazeru'] });
  T({ id: 'cal-transakce-manazeru', cat: U, term: 'Transakce manažerů', al: ['transakce manažerů', 'Transakce manažerů'],
    s: 'Evropská obdoba Form 4: hlášení, že člen vedení firmy koupil nebo prodal její akcie.',
    l: 'Manažeři evropských firem musí své obchody s akciemi firmy nahlásit do 3 pracovních dnů. Nákupy vlastních akcií za vlastní peníze bývají sledovanější než prodeje.',
    ex: 'Generální ředitel koupí 5 000 akcií za 2 mil. Kč → oznámení v kategorii „transakce manažerů“.',
    see: ['form-4'] });
  T({ id: 'news-skore', cat: U, term: 'Skóre důležitosti zprávy', al: ['skóre důležitosti', 'Nejdůležitější zprávy (30 dní)', 'Zprávy týdne', 'píše o tom'],
    s: 'Číslo, které zprávy řadí podle toho, kolik médií o nich píše, jestli obsahují důležitá slova a jak důvěryhodný je zdroj.',
    l: 'Skóre se počítá bez AI: více médií se stejným příběhem, klíčová slova (výsledky, dividenda, akvizice, žaloba, vedení) a váha zdroje. Skóre 4 a víc je zvýrazněné.',
    ex: 'Zpráva o akvizici, o které píše 12 médií včetně Reuters, má skóre 5,2; drobný článek jednoho blogu 1,1.',
    see: ['news-pozornost', 'news-tyden'] });
  T({ id: 'news-pozornost', cat: U, term: 'Neobvyklá pozornost 🔥', al: ['Neobvyklá pozornost', 'neobvyklá pozornost', '🔥'],
    s: 'Ikona 🔥: o akcii za 48 h píše mnohem víc médií než obvykle a zároveň se cena pohnula výrazně víc než běžně.',
    l: 'Obě podmínky musí platit současně: neobvykle mnoho zmínek v médiích a pohyb ceny několikanásobně větší než běžná denní volatilita. Tak se odfiltruje šum.',
    ex: 'Běžně 3 zmínky za 48 h, teď 20; cena −8 % při běžném pohybu ±2 % → 🔥.',
    see: ['news-skore', 'alert-move-sigma'] });
  T({ id: 'news-tyden', cat: U, term: 'Týdenní souhrn', al: ['Týdenní souhrn', 'Nejlepší za týden', 'Nejhorší za týden', 'Příští týden'],
    s: 'Sobotní přehled týdne: nejlepší a nejhorší tickery, kurzy, alerty, insider nákupy, zprávy a co přijde příští týden.',
    l: 'Souhrn se tvoří v sobotu dopoledne a posílá se do mobilu přes ntfy. Na stránce Týden je archiv starších týdnů. Hodnota tvého portfolia se sem nikdy neukládá.',
    ex: '50. týden 2026: nejlepší NVDA +8 %, nejhorší KO −3 %, příští týden výsledky MSFT.',
    see: ['alert-ntfy', 'news-skore'] });

  // =====================================================================
  // ALERTY (config/alerts.yml)
  // =====================================================================
  T({ id: 'alert-alert', cat: U, term: 'Alert (upozornění)', al: ['Alert', 'Alerty', 'alerty', 'Alerty za týden', '🔔 Alerty'],
    s: 'Automatické upozornění do mobilu, když nastane něco, co sleduješ (velký pohyb, ex-date, výsledky…).',
    l: 'Pravidla jsou v souboru config/alerts.yml. Po každé aktualizaci dat se vyhodnotí. Alert zazvoní jen při přechodu (když podmínka začne platit) a pak má cooldown, aby neotravoval každý den.',
    ex: 'Pravidlo „drawdown 20 %“: akcie spadne 21 % pod maximum → jednou ti přijde zpráva, další den už ne.',
    see: ['alert-cooldown', 'alert-ntfy'] });
  T({ id: 'alert-cooldown', cat: U, term: 'Cooldown alertu', al: ['cooldown', 'cooldown_days'],
    s: 'Kolik dní po zazvonění alert mlčí, i kdyby podmínka platila dál. Nastaveno na 3 dny.',
    l: 'Cooldown brání tomu, aby ti stejné upozornění chodilo opakovaně. Po jeho uplynutí alert zazvoní znovu jen tehdy, když podmínka přestane a znovu začne platit.',
    ex: 'Alert na pokles 10 % zazvoní v pondělí; v úterý a středu i přes další pokles nic nepřijde.',
    see: ['alert-alert'] });
  T({ id: 'alert-ntfy', cat: U, term: 'ntfy (notifikace do mobilu)', al: ['ntfy', 'NTFY_TOPIC'],
    s: 'Bezplatná aplikace, přes kterou ti chodí alerty a týdenní souhrn jako notifikace do telefonu.',
    l: 'V aplikaci ntfy (Android/iOS) si odebíráš „téma“ s dlouhým náhodným jménem. Jméno funguje jako heslo – kdo ho zná, vidí tvé zprávy.',
    ex: 'Téma „jana-x8k2p9q…“ přidáš v aplikaci a alerty začnou chodit.',
    see: ['alert-alert'] });
  T({ id: 'alert-move-sigma', cat: U, term: 'Alert: neobvyklý pohyb (move_sigma)', al: ['move_sigma', 'neobvyklý pohyb'],
    s: 'Zazvoní, když se cena za den pohne o víc než 2,5× svůj obvyklý denní pohyb (a zároveň aspoň o 3 %).',
    l: 'Každá akcie kolísá jinak – u Coca-Coly je 3 % velký pohyb, u bitcoinu běžný. Proto se pohyb porovná s typickou denní volatilitou za 60 dní (sigma). Pravidlo tak hlásí jen opravdu neobvyklé dny.',
    ex: 'Akcie běžně ±1,2 % denně; dnes −4 % → 3,3× víc než obvykle a ≥ 3 % → alert.',
    see: ['alert-move', 'news-pozornost'] });
  T({ id: 'alert-move', cat: U, term: 'Alert: velký denní pohyb (move)', al: ['denní pohyb o ±10 %'],
    s: 'Pojistka: zazvoní při denním pohybu o ±10 % a víc, bez ohledu na obvyklou kolísavost.',
    l: 'Doplňuje move_sigma u velmi kolísavých titulů, kde by 10 % nebylo „neobvyklé“, ale přesto to chceš vědět.',
    ex: 'Bitcoin spadne za den o 11 % → alert.',
    see: ['alert-move-sigma'] });
  T({ id: 'alert-drawdown', cat: U, term: 'Alert: propad od maxima (drawdown)', al: ['pravidlo drawdown'],
    s: 'Zazvoní, když cena spadne o nastavené % pod své historické maximum (výchozí 20 %, u SPY 10 %).',
    l: 'Drawdown je pokles od nejvyššího bodu. Alert ti řekne, že investice je „ve slevě“ proti svému vrcholu – což může být příležitost i varování.',
    ex: 'Maximum 200 USD, dnes 158 USD → propad 21 % → alert.',
    see: ['alert-new-high'] });
  T({ id: 'alert-new-high', cat: U, term: 'Alert: nové 52týdenní maximum', al: ['new_high_52w', 'nové 52týdenní maximum'],
    s: 'Zazvoní, když cena poprvé vystoupí nad nejvyšší hodnotu za posledních 52 týdnů (rok).',
    l: 'Nové roční maximum znamená silný růstový trend. Někteří investoři to berou jako potvrzení síly, jiní jako signál, že je dražší.',
    ex: 'Nejvyšší cena za rok byla 120 USD; dnes 121 USD → alert.',
    see: ['alert-drawdown'] });
  T({ id: 'alert-sma200-cross', cat: U, term: 'Alert: křížení 200denního průměru', al: ['sma200_cross', 'protla 200denní průměr'],
    s: 'Zazvoní, když cena protne svůj průměr za posledních 200 obchodních dní – shora dolů nebo zdola nahoru.',
    l: '200denní klouzavý průměr sleduje dlouhodobý trend. Cena nad ním = trend spíš roste, pod ním = spíš klesá. Křížení je jeden z nejznámějších technických signálů.',
    ex: 'Průměr 200 dní je 150 USD; cena klesne ze 152 na 148 USD → alert „protla SMA200 dolů“.',
    w: 'Signál často „cuká“ tam a zpět, když se cena drží těsně u průměru.',
    see: ['alert-alert'] });
  T({ id: 'alert-earnings-soon', cat: U, term: 'Alert: výsledky brzy', al: ['earnings_soon'],
    s: 'Upozorní 2 dny předem, že firma z watchlistu zveřejní výsledky hospodaření.',
    l: 'Kolem výsledků se cena hýbe víc, proto je dobré o nich vědět dopředu.',
    ex: 'Microsoft zveřejní výsledky ve čtvrtek → alert v úterý.',
    see: ['vysledky', 'alert-earnings-result'] });
  T({ id: 'alert-ex-div-soon', cat: U, term: 'Alert: ex-date brzy', al: ['ex_div_soon'],
    s: 'Upozorní 2 dny před ex-date. Kdo chce dividendu, musí akcii mít do konce dne před ex-date.',
    l: 'Pomáhá nezmeškat nárok na dividendu – nebo naopak neprodat zbytečně den předem.',
    ex: 'Ex-date KO v pátek → alert ve středu.',
    see: ['div-ex-date'] });
  T({ id: 'alert-insider-buy', cat: U, term: 'Alert: insider nákup', al: ['insider_buy'],
    s: 'Zazvoní, když člen vedení nebo velký akcionář americké firmy koupí akcie na trhu (hlášení Form 4).',
    l: 'Sledují se jen nákupy za vlastní peníze na trhu, ne odměny ani plánované obchody.',
    ex: 'Ředitel koupí akcie za 500 000 USD → alert.',
    see: ['form-4'] });
  T({ id: 'alert-targets', cat: U, term: 'Alert: cenové cíle', al: ['targets', 'price_below', 'price_above', 'near_pct'],
    s: 'Tvoje vlastní cenové hranice z watchlistu: „kup pod“ a „prodej nad“. Alert zazvoní i při přiblížení na 3 %.',
    l: 'Cíle zapíšeš k tickeru do watchlist.yml (buy_below / sell_above) a uvidíš je i v grafu. price_below / price_above v alerts.yml znamenají totéž. near_pct určuje, jak blízko cíle tě to upozorní předem.',
    ex: 'Kupní cíl NVDA 120 USD, near_pct 3 → alert už při ceně 123,60 USD a znovu při 120 USD.',
    w: 'Cíle jsou tvoje rozhodnutí, web je jen hlídá.',
    see: ['alert-alert', 'an-cilova-cena'] });
  T({ id: 'alert-risk-zone', cat: U, term: 'Alert: zóna rizika', al: ['risk_zone'],
    s: 'Zazvoní, když teploměr rizika na webu přejde do zóny „stres“.',
    l: 'Teploměr rizika kombinuje několik tržních ukazatelů (např. VIX a úvěrové spready). Zóna stres znamená, že trh je nervózní.',
    ex: 'VIX vyskočí na 32 a HY spread se rozšíří → teploměr ukáže stres → alert.',
    see: ['idx-vix', 'hy-spread'] });
  T({ id: 'alert-dividend-change', cat: U, term: 'Alert: změna dividendy', al: ['dividend_change'],
    s: 'Zazvoní, když firma dividendu zvýší, sníží, vyplatí mimořádnou nebo obvyklou výplatu vynechá.',
    l: 'Změna o méně než 1 % se ignoruje. Vynechání se hlásí až po 21denní toleranci, protože výplaty se někdy o pár dní posunou.',
    ex: 'Firma zvýší čtvrtletní dividendu z 0,48 na 0,51 USD (+6 %) → alert.',
    see: ['div-bez-snizeni', 'div-pozastaveno', 'div-mimoradna'] });
  T({ id: 'alert-sec-warning', cat: U, term: 'Alert: varovné podání SEC', al: ['sec_warning'],
    s: 'Zazvoní, když americká firma z watchlistu podá varovné hlášení (pozdní zpráva, oprava výkazů, změna auditora…).',
    l: 'Hlídá podání za posledních 7 dní. Seznam typů najdeš u pojmu Varovné signály SEC.',
    ex: 'Firma podá NT 10-Q → alert.',
    see: ['sec-varovne-signaly'] });
  T({ id: 'alert-earnings-result', cat: U, term: 'Alert: vyhlášené výsledky', al: ['earnings_result'],
    s: 'Po zveřejnění výsledků pošle EPS a porovnání s odhadem analytiků.',
    l: 'Přijde do 3 dnů od vyhlášení, jakmile je výsledek k dispozici.',
    ex: '„AAPL: EPS 1,64 vs. odhad 1,60 (+2,5 %)“.',
    see: ['eps-prekvapeni', 'sec-8k-202'] });
  T({ id: 'alert-eps-revision', cat: U, term: 'Alert: revize odhadu EPS', al: ['eps_revision'],
    s: 'Zazvoní, když analytici za 90 dní změní odhad zisku na akcii o ±10 % a víc.',
    l: 'Velká revize odhadů naznačuje, že se firmě daří výrazně lépe nebo hůř, než se čekalo.',
    ex: 'Odhad EPS klesne z 3,00 na 2,60 USD (−13 %) → alert.',
    see: ['an-revize-eps'] });
  T({ id: 'alert-fund-13f', cat: U, term: 'Alert: pohyb známého fondu (13F)', al: ['fund_13f'],
    s: 'Zazvoní, když sledovaný velký fond nově koupí nebo úplně prodá akcii z tvého watchlistu.',
    l: 'Vychází z hlášení 13F, takže informace je až 45 dní po konci čtvrtletí stará.',
    ex: 'Berkshire Hathaway ve 13F nově drží akcii z watchlistu → alert „nová pozice“.',
    see: ['f13'] });
  T({ id: 'alert-cz-announcement', cat: U, term: 'Alert: oznámení české firmy', al: ['cz_announcement'],
    s: 'Zazvoní při důležitém oznámení pražské firmy z watchlistu: dividenda, výsledky, vnitřní informace, akcionáři.',
    l: 'Hlídá oznámení emitentů s tickerem .PR. Dluhopisová a rutinní oznámení se ignorují.',
    ex: 'Komerční banka zveřejní návrh dividendy → alert.',
    see: ['cal-oznameni-emitenta'] });
  T({ id: 'alert-cb-rate-change', cat: U, term: 'Alert: změna sazby centrální banky', al: ['cb_rate_change'],
    s: 'Zazvoní, když ČNB, ECB nebo Fed změní svou hlavní úrokovou sazbu.',
    l: 'Změna sazeb ovlivňuje hypotéky, spořicí účty, kurz koruny i ceny akcií a dluhopisů.',
    ex: 'ČNB sníží 2T repo sazbu z 3,75 % na 3,50 % → alert.',
    see: ['mac-cnb-repo', 'mac-ecb-depo', 'mac-fed'] });
  T({ id: 'alert-etf-profile', cat: U, term: 'Alert: změna profilu ETF', al: ['etf_profile'],
    s: 'Zazvoní, když se změní TER fondu nebo velikost fondu klesne pod 100 mil. EUR.',
    l: 'Hlídá dvě věci: náklady fondu (TER) a riziko zrušení malého fondu.',
    ex: 'Správce sníží TER z 0,22 % na 0,19 % → alert (dobrá zpráva).',
    see: ['etf-ter', 'etf-maly-fond'] });
  T({ id: 'alert-bond-window', cat: U, term: 'Alert: upisování Dluhopisů Republiky', al: ['bond_window'],
    s: 'Upozorní 3 dny před začátkem a 3 dny před koncem upisovacího období Dluhopisů Republiky.',
    l: 'Dluhopisy Republiky se dají koupit jen v určitých obdobích – alert pomůže nezmeškat je.',
    ex: 'Upisování začíná 1. 3. → alert 26. 2.',
    see: ['cal-dluhopisy-republiky'] });
  T({ id: 'alert-btc-extreme', cat: U, term: 'Alert: extrém bitcoinu', al: ['btc_extreme'],
    s: 'Zazvoní, když MVRV klesne pod 1 nebo stoupne nad 3,5, nebo Fear & Greed spadne na 10 či vyskočí na 90.',
    l: 'Tyto hodnoty se v historii bitcoinu objevovaly kolem velkých den a vrcholů. Nejsou to ale spolehlivé signály k nákupu nebo prodeji.',
    ex: 'Fear &amp; Greed = 8 (extrémní strach) → alert.',
    see: ['btc-mvrv', 'btc-fear-greed'] });

  // =====================================================================
  // MAKRO
  // =====================================================================
  const M = 'Makro';
  T({ id: 'mac-makro', cat: M, term: 'Makroekonomie (makro)', al: ['Makro', 'makro', 'makroekonomie'],
    s: 'Pohled na celou ekonomiku: úrokové sazby, inflace, dluhopisy, kurzy, zaměstnanost.',
    l: 'Makro ovlivňuje všechny firmy najednou. Když rostou sazby, zdražují se půjčky a akcie často klesají. Stránka Makro shromažďuje nejdůležitější ukazatele na jednom místě.',
    ex: 'V roce 2022 vyskočila inflace na 8–15 %, centrální banky zvedly sazby a akcie i dluhopisy klesly současně.',
    see: ['mac-urokova-sazba', 'mac-inflace'] });
  T({ id: 'mac-urokova-sazba', cat: M, term: 'Úroková sazba', al: ['úroková sazba', 'sazby', 'Sazby', 'úrokové sazby'],
    s: 'Cena peněz: kolik % ročně se platí za půjčku nebo dostane za úspory.',
    l: 'Hlavní sazby určují centrální banky. Podle nich se řídí úroky hypoték, spořicích účtů i výnosy dluhopisů. Vyšší sazby obvykle tlumí inflaci, ale zpomalují ekonomiku a snižují ceny akcií.',
    ex: 'Sazba 5 % → za půjčku 1 mil. Kč zaplatíš ročně 50 000 Kč na úrocích.',
    see: ['centralni-banka', 'mac-cnb-repo'] });
  T({ id: 'mac-cnb-repo', cat: M, term: '2T repo sazba ČNB', al: ['Repo sazba ČNB (2T)', '2T repo', 'repo sazba', 'ČNB – měnověpolitické jednání bankovní rady'],
    s: 'Hlavní úroková sazba České národní banky. Podle ní se řídí úroky hypoték a spořicích účtů v Kč.',
    l: 'Repo sazba určuje, za kolik si banky ukládají peníze u ČNB na 14 dní (2T = 2 týdny). Bankovní rada o ní rozhoduje 8× ročně. Je to hlavní nástroj ČNB k udržení inflace kolem 2 %.',
    ex: 'Repo 3,50 % → spořicí účty v bankách nabízejí zhruba 2,5–4 %.',
    see: ['centralni-banka', 'mac-vklady'] });
  T({ id: 'mac-ecb-depo', cat: M, term: 'Depozitní sazba ECB', al: ['Depozitní sazba ECB', 'ECB', 'ECB – rozhodnutí o sazbách', 'DFR'],
    s: 'Hlavní sazba Evropské centrální banky: úrok, který banky dostanou za peníze uložené u ECB přes noc.',
    l: 'ECB určuje sazby pro všechny země eurozóny. Depozitní sazba je dnes ta nejdůležitější – určuje, kolik zhruba vynáší euro v hotovosti. Ovlivňuje i kurz koruny vůči euru.',
    ex: 'Depozitní sazba 2,00 % → €STR (mezibankovní sazba přes noc) se pohybuje kolem 1,9 %.',
    see: ['mac-estr', 'centralni-banka'] });
  T({ id: 'mac-fed', cat: M, term: 'Sazba Fedu (Fed funds)', al: ['Fed – horní mez sazby', 'Fed', 'Fed funds (%)', 'Fed funds', 'FEDFUNDS', 'DFEDTARU'],
    s: 'Hlavní sazba americké centrální banky. Fed ji určuje jako rozpětí (např. 4,25–4,50 %), web ukazuje horní mez.',
    l: 'Fed funds je sazba, za kterou si americké banky půjčují přes noc. Ovlivňuje celý svět – dolar, výnosy dluhopisů i ceny akcií. Údaj „Fed funds (%)“ z FRED je skutečný měsíční průměr, „horní mez“ je oficiální cíl.',
    ex: 'Rozpětí 4,25–4,50 % → horní mez 4,50 %, skutečná sazba kolem 4,33 %.',
    see: ['cal-fomc', 'centralni-banka'] });
  T({ id: 'mac-estr', cat: M, term: '€STR', al: ['€STR', '€STR (přes noc, EUR)', 'ESTR', 'euro short-term rate'],
    s: 'Průměrný úrok, za který si banky v eurozóně půjčují eura přes noc. Ukazuje, kolik „vynáší hotovost“ v eurech.',
    l: '€STR počítá ECB každý pracovní den ze skutečných obchodů. Drží se kousek pod depozitní sazbou ECB. Podle něj se řídí výnos peněžních fondů v eurech.',
    ex: 'Depozitní sazba 2,00 %, €STR 1,92 %.',
    see: ['mac-ecb-depo'] });
  T({ id: 'mac-inflace', cat: M, term: 'Inflace', al: ['inflace', 'Inflace', 'míra inflace'],
    s: 'Jak rychle rostou ceny. Inflace 3 % znamená, že stejný nákup stojí za rok o 3 % víc.',
    l: 'Inflace snižuje kupní sílu peněz. Peníze ležící na účtu bez úroku tak ve skutečnosti ztrácejí hodnotu. Investice by měly dlouhodobě vydělat víc než inflace, aby majetek reálně rostl.',
    ex: 'Inflace 5 % → za rok si za 100 000 Kč koupíš jen to, co dnes za ~95 200 Kč.',
    w: 'Reálný výnos = výnos − inflace. Spořicí účet s 3 % při inflaci 4 % ve skutečnosti ztrácí.',
    see: ['mac-cpi', 'mac-hicp', 'centralni-banka'] });
  T({ id: 'mac-cpi', cat: M, term: 'CPI (index spotřebitelských cen)', al: ['CPI', 'Inflace ČR (CPI, meziročně)', 'index spotřebitelských cen'],
    s: 'Měřítko inflace: o kolik zdražil typický „košík“ zboží a služeb, který domácnosti nakupují.',
    l: 'Statistici každý měsíc sledují ceny potravin, energií, bydlení, dopravy atd. V ČR CPI zveřejňuje ČSÚ, v USA BLS. Meziroční změna CPI je oficiální míra inflace.',
    ex: 'Košík stál loni 10 000 Kč a letos 10 250 Kč → inflace (CPI) 2,5 %.',
    see: ['mac-inflace', 'cal-cpi', 'rr'] });
  T({ id: 'mac-hicp', cat: M, term: 'HICP (harmonizovaná inflace EU)', al: ['HICP', 'Inflace eurozóny (HICP, meziročně)'],
    s: 'Inflace měřená stejnou metodou ve všech zemích EU. Podle HICP eurozóny se řídí ECB.',
    l: 'Každá země měří svou inflaci trochu jinak. HICP to sjednocuje, aby šly země srovnat. Zveřejňuje ji Eurostat.',
    ex: 'HICP eurozóny 2,2 % při cíli ECB 2 % → inflace je blízko cíle.',
    see: ['mac-cpi', 'mac-ecb-depo'] });
  T({ id: 'mac-vynos-dluhopisu', cat: M, term: 'Výnos dluhopisu', al: ['výnos dluhopisu', 'výnos do splatnosti', 'Výnos (výnos v %)', 'výnosy dluhopisů'],
    s: 'Kolik % ročně vyděláš, když dluhopis koupíš za dnešní cenu a držíš ho do splatnosti.',
    l: 'Výnos se liší od kupónu, protože dluhopis lze koupit levněji nebo dráž než za nominál. Výnos a cena se pohybují opačně: roste-li výnos, cena dluhopisu klesá. Výnosy státních dluhopisů jsou „bezriziková“ laťka pro všechny ostatní investice.',
    ex: 'Dluhopis s kupónem 3 % koupíš za 95 % nominálu se splatností 5 let → výnos do splatnosti zhruba 4,1 %.',
    see: ['dluhopis', 'mac-us10y', 'vynosova-krivka'] });
  T({ id: 'mac-splatnost', cat: M, term: 'Splatnost', al: ['Splatnost', 'splatnost'],
    s: 'Doba, za kterou dluhopis vrátí půjčené peníze. 10Y = splatnost 10 let, 3M = 3 měsíce.',
    l: 'Čím delší splatnost, tím víc cena dluhopisu reaguje na změny sazeb. Na výnosové křivce jsou splatnosti na vodorovné ose.',
    ex: 'Při růstu sazeb o 1 p.b. klesne 2letý dluhopis asi o 2 %, 10letý asi o 8 %.',
    see: ['vynosova-krivka', 'dluhopis'] });
  T({ id: 'mac-cz10y', cat: M, term: 'Výnos 10letého dluhopisu ČR', al: ['Výnos 10Y dluhopisu ČR', '10Y ČR', 'IRLTLT01CZM156N'],
    s: 'Za jaký úrok si český stát půjčuje na 10 let. Ovlivňuje třeba úroky dlouhých fixací hypoték.',
    l: 'Web ukazuje měsíční průměr podle OECD (přes FRED). Výnos 10Y je měřítko dlouhodobých sazeb v ČR.',
    ex: 'Výnos 10Y ČR 4,2 % → banky nabízejí 10leté fixace hypoték zhruba o 1–1,5 p.b. výš.',
    see: ['mac-vynos-dluhopisu', 'mac-us10y'] });
  T({ id: 'mac-us10y', cat: M, term: 'Výnos 10letého dluhopisu USA (10Y Treasury)', al: ['US 10Y výnos (%)', '10Y Treasury', 'DGS10', 'Treasury', 'US 10Y'],
    s: 'Úrok, za který si americká vláda půjčuje na 10 let. Nejdůležitější úroková sazba světových trhů.',
    l: 'Podle výnosu 10Y Treasury se oceňují akcie, hypotéky v USA i dluhopisy po celém světě. Když prudce roste, akcie (hlavně růstové technologické) bývají pod tlakem.',
    ex: 'Výnos vzroste z 3,8 % na 4,8 % → bezpečný dluhopis nabízí víc, akcie musí „nabídnout“ víc, aby byly zajímavé.',
    see: ['mac-vynos-dluhopisu', 'mac-tips', 'ziskovy-vynos'] });
  T({ id: 'mac-tips', cat: M, term: 'Reálný výnos (TIPS)', al: ['TIPS', 'reálný 10Y TIPS', 'reálný výnos', 'DFII10'],
    s: 'Výnos amerického dluhopisu chráněného proti inflaci – tedy kolik vyděláš nad inflaci.',
    l: 'TIPS jsou dluhopisy, jejichž jistina roste s inflací. Jejich výnos je proto „reálný“. Kladný reálný výnos znamená, že bezpečné peníze porážejí inflaci.',
    ex: '10Y Treasury 4,3 %, 10Y TIPS 2,0 % → trh čeká inflaci kolem 2,3 % ročně.',
    see: ['mac-us10y', 'mac-inflace'] });
  T({ id: 'mac-inverzni-krivka', cat: M, term: 'Inverzní výnosová křivka', al: ['inverzní', 'inverzní křivka', '10Y − 2Y', 'plochá', 'rostoucí (normální)'],
    s: 'Krátké sazby jsou vyšší než dlouhé. V minulosti často předcházela recesi – s velkým a nejistým zpožděním.',
    l: 'Web měří tvar křivky rozdílem 10Y − 2Y: pod −0,1 p.b. = inverzní, do +0,25 = plochá, jinak rostoucí (normální). Inverze vzniká, když trh čeká, že centrální banka bude muset sazby snížit.',
    ex: 'V USA byla křivka inverzní od 2022 do 2024 (10Y − 2Y až −1,1 p.b.), recese ale do té doby nepřišla.',
    w: 'Není to přesný signál: zpoždění bývá 6–24 měsíců a někdy recese nepřijde vůbec.',
    see: ['vynosova-krivka', 'mac-recese'] });
  T({ id: 'mac-recese', cat: M, term: 'Recese', al: ['recese', 'Recese', 'recesi'],
    s: 'Období, kdy ekonomika klesá – obvykle dvě čtvrtletí po sobě pokles HDP. Firmy vydělávají méně, roste nezaměstnanost.',
    l: 'V recesi akcie často klesají už předem, protože trh se dívá dopředu. Centrální banky v recesi obvykle snižují sazby.',
    ex: 'V recesi 2008–2009 klesl S&amp;P 500 o víc než 50 % od vrcholu.',
    see: ['mac-inverzni-krivka', 'cal-nfp'] });
  T({ id: 'mac-vklady', cat: M, term: 'Sazba nových vkladů domácností', al: ['Sazba nových vkladů domácností (CZK)', 'sazba vkladů'],
    s: 'Průměrný úrok, který banky v ČR dávají na nové vklady domácností. Kolik zhruba vynáší spoření v bance.',
    l: 'Údaj zveřejňuje ČNB. Řídí se hlavně repo sazbou. Pomáhá porovnat, kolik ti dají peníze v bance proti investicím.',
    ex: 'Sazba nových vkladů 2,8 % při inflaci 2,5 % → reálně +0,3 % ročně.',
    see: ['mac-cnb-repo', 'mac-inflace'] });
  T({ id: 'mac-fred', cat: M, term: 'FRED', al: ['FRED', 'fred:'],
    s: 'Bezplatná databáze americké centrální banky v St. Louis s tisíci ekonomických řad (sazby, inflace, spready).',
    l: 'Web z FRED bere třeba výnos 10Y Treasury, Fed funds, HY spread nebo český 10Y výnos (od OECD). Do panelu Makro si můžeš přidat libovolnou řadu jako fred:ID.',
    ex: 'fred:DGS10 = denní výnos 10letého amerického dluhopisu.',
    see: ['mac-us10y', 'hy-spread'] });
  T({ id: 'mac-kalshi', cat: M, term: 'Trh s predikcemi (Kalshi)', al: ['Kalshi', 'trh s predikcemi', 'co čeká trh s predikcemi'],
    s: 'Burza sázek na události. Ceny ukazují, s jakou pravděpodobností lidé čekají např. snížení sazeb Fedem.',
    l: 'Na Kalshi se obchodují kontrakty „ano/ne“ na budoucí události. Cena 70 centů znamená, že trh čeká výsledek zhruba se 70% pravděpodobností. Je to orientační odhad, ne prognóza.',
    ex: 'Fed 17. 12.: snížení o 0,25 p.b. 78 %, beze změny 22 %.',
    see: ['cal-fomc'] });
  T({ id: 'mac-zlato', cat: M, term: 'Zlato', al: ['Zlato', 'zlato', 'GC=F', 'Zlato (USD/oz)', 'Zlato (Kč / trojská unce)', 'Zlato (Kč / gram)'],
    s: 'Drahý kov, který investoři drží jako „bezpečný přístav“ při krizích a inflaci. Cena v USD za trojskou unci.',
    l: 'Zlato nevyplácí dividendy ani úroky – vydělá jen na růstu ceny. Často roste v nejistých časech a když klesají reálné úroky. Web ho přepočítává na koruny kurzem ČNB. Zdroj ceny je futures GC=F (COMEX).',
    ex: '2 400 USD/oz × 23,5 Kč/USD = 56 400 Kč za unci, tj. asi 1 813 Kč za gram.',
    w: 'Fyzické zlato se prodává s přirážkou obchodníka (a mince někdy s DPH) – cena na webu je bez nich.',
    see: ['mac-trojska-unce', 'idx-futures', 'etf-etp'] });
  T({ id: 'mac-trojska-unce', cat: M, term: 'Trojská unce (oz)', al: ['trojská unce', 'trojské unce', 'USD/oz'],
    s: 'Jednotka hmotnosti pro drahé kovy: 1 trojská unce = 31,1035 gramu.',
    l: 'Cena zlata a stříbra se ve světě uvádí za trojskou unci. Je o něco těžší než běžná unce (28,35 g).',
    ex: '1 kg zlata = 32,15 trojské unce.',
    see: ['mac-zlato'] });

  // =====================================================================
  // MĚNY A KRYPTO
  // =====================================================================
  const K = 'Měny a krypto';
  T({ id: 'fx-eurusd', cat: K, term: 'EUR/USD', al: ['EURUSD', 'EUR/USD', 'EURUSD=X'],
    s: 'Kolik dolarů stojí jedno euro. Nejobchodovanější měnový pár na světě.',
    l: 'Když EUR/USD roste, euro posiluje a dolar slábne. Pro evropské investory to znamená, že americké akcie v eurech zlevňují.',
    ex: 'EUR/USD 1,10 → 1,20: akcie za 120 USD stála 109 EUR, teď 100 EUR.',
    see: ['kurz', 'kurzove-riziko'] });
  T({ id: 'fx-czk', cat: K, term: 'Česká koruna (CZK)', al: ['CZK', 'česká koruna'],
    s: 'Česká měna. Na webu se zahraniční hodnoty přepočítávají na Kč, abys viděla výsledek ve své měně.',
    l: 'Investor z ČR nakonec utrácí koruny. Proto je důležité sledovat výnos v Kč, ne jen v dolarech nebo eurech – rozdíl dělá změna kurzu.',
    ex: 'S&amp;P 500 +20 % v USD, ale koruna k dolaru posílila o 8 % → v Kč jen asi +10 %.',
    see: ['kurzove-riziko', 'kurz-cnb'] });
  T({ id: 'fx-gbp-pence', cat: K, term: 'Pence (GBp, GBX)', al: ['GBp', 'GBX', 'pence', 'GBp/GBX'],
    s: 'Setina britské libry. Akcie a ETF v Londýně mají ceny často v pencích: 250 GBp = 2,50 GBP.',
    l: 'Pozor na malé „p“: GBP je libra, GBp (nebo GBX) pence. Web přepočítává pence automaticky (÷ 100).',
    ex: 'Akcie za 1 500 GBp stojí 15 GBP, tj. při kurzu 30 Kč asi 450 Kč.',
    see: ['cal-lse'] });
  T({ id: 'btc-bitcoin', cat: K, term: 'Bitcoin (BTC)', al: ['Bitcoin', 'BTC', 'BTC-USD', 'bitcoin'],
    s: 'První a největší kryptoměna. Digitální peníze bez centrální banky, jejichž počet je omezen na 21 milionů.',
    l: 'Bitcoin funguje na blockchainu – veřejné účetní knize, kterou spravují tisíce počítačů (těžařů). Nové bitcoiny vznikají těžbou a jejich přírůstek se každé 4 roky halvingem snižuje. Cena je velmi kolísavá.',
    ex: 'V roce 2021 BTC vystoupal na ~69 000 USD, v roce 2022 spadl na ~16 000 USD (−77 %).',
    w: 'Kryptoměny mohou v krátké době ztratit většinu hodnoty. Nemají tržby ani zisky, cenu určuje jen poptávka.',
    see: ['btc-halving', 'btc-mvrv', 'kryptomena'] });
  T({ id: 'btc-mvrv', cat: K, term: 'MVRV', al: ['MVRV', 'MVRV (tržní / realizovaná kapitalizace)'],
    s: 'Poměr dnešní tržní hodnoty bitcoinu k průměrné ceně, za kterou bitcoiny naposledy změnily majitele.',
    l: 'MVRV = tržní kapitalizace ÷ realizovaná kapitalizace. Pod 1 = průměrný držitel je ve ztrátě (historicky blízko den). Nad 3,5 = průměrný držitel má velký zisk (historicky blízko vrcholů). Web ukazuje i to, jak často byla hodnota nižší od roku 2010.',
    ex: 'MVRV 0,9 → bitcoin je o 10 % pod průměrnou pořizovací cenou všech coinů („pod průměrnou on-chain pořizovací cenou“).',
    w: 'Ukazatel z minulých cyklů nemusí fungovat stejně v budoucnu. Není to signál k nákupu ani prodeji.',
    see: ['btc-realizovana-kap', 'btc-onchain', 'alert-btc-extreme'] });
  T({ id: 'btc-realizovana-kap', cat: K, term: 'Realizovaná kapitalizace', al: ['realizovaná kapitalizace', 'realized cap', 'realizovaná'],
    s: 'Hodnota všech bitcoinů počítaná za cenu, za kterou se každý z nich naposledy pohnul v síti. Odhad „pořizovací ceny“ trhu.',
    l: 'Tržní kapitalizace = všechny coiny × dnešní cena. Realizovaná bere u každého coinu cenu z jeho posledního přesunu. Je stabilnější a ukazuje, kolik do bitcoinu lidé skutečně „vložili“.',
    ex: 'Tržní kapitalizace 1 000 mld. USD, realizovaná 600 mld. → MVRV 1,67.',
    see: ['btc-mvrv'] });
  T({ id: 'btc-onchain', cat: K, term: 'On-chain data', al: ['on-chain', 'On-chain', 'on-chain metriky'],
    s: 'Údaje vyčtené přímo z blockchainu: transakce, stáří coinů, poplatky, výška bloku.',
    l: 'Blockchain bitcoinu je veřejný, takže kdokoli může analyzovat, jak se coiny pohybují. Z toho vznikají ukazatele jako MVRV. Web je bere z Coin Metrics a mempool.space.',
    ex: 'Když se dlouho nehybné coiny začnou přesouvat na burzy, může to znamenat, že je staří držitelé prodávají.',
    see: ['btc-mvrv', 'btc-sit'] });
  T({ id: 'btc-fear-greed', cat: K, term: 'Crypto Fear & Greed', al: ['Fear & Greed', 'Crypto Fear & Greed', 'Fear and Greed', 'extrémní strach', 'extrémní chamtivost'],
    s: 'Index nálady na kryptotrhu od 0 (extrémní strach) do 100 (extrémní chamtivost).',
    l: 'Počítá se z volatility, objemů, sociálních sítí, vyhledávání a dominance bitcoinu (alternative.me). Extrémní strach často bývá při propadech, chamtivost při euforii.',
    ex: 'Hodnota 12 = extrémní strach (BTC spadl o 25 % za měsíc); 85 = extrémní chamtivost (nové maximum).',
    w: 'Nálada může v extrému vydržet týdny. Je to popis, ne předpověď.',
    see: ['btc-mvrv', 'idx-vix', 'alert-btc-extreme'] });
  T({ id: 'btc-halving', cat: K, term: 'Halving', al: ['Halving', 'halving'],
    s: 'Každých 210 000 bloků (asi 4 roky) se odměna těžařům za blok sníží na polovinu. Nových bitcoinů přibývá pomaleji.',
    l: 'Halving je zabudovaný v pravidlech bitcoinu a zajišťuje, že jich nikdy nebude víc než 21 milionů. Poslední halving byl v dubnu 2024 (odměna z 6,25 na 3,125 BTC), další se čeká kolem roku 2028.',
    ex: 'Před halvingem 2024 vznikalo ~900 BTC denně, po něm ~450 BTC.',
    w: 'Že cena po halvingu vždy vzrostla, platí jen pro pár minulých případů – nic to nezaručuje.',
    see: ['btc-bitcoin', 'btc-blok'] });
  T({ id: 'btc-blok', cat: K, term: 'Blok (výška bloku)', al: ['Blok', 'výška bloku', 'bloků'],
    s: 'Balík transakcí, který se do blockchainu přidá zhruba každých 10 minut. Výška = pořadové číslo posledního bloku.',
    l: 'Každý blok obsahuje tisíce transakcí a odkazuje na předchozí – vzniká řetěz (blockchain). Podle výšky bloku se počítá, kdy přijde halving nebo úprava obtížnosti.',
    ex: 'Výška 900 000; halving na bloku 1 050 000 → zbývá 150 000 bloků × 10 min ≈ 2,85 roku.',
    see: ['btc-halving', 'btc-obtiznost'] });
  T({ id: 'btc-obtiznost', cat: K, term: 'Úprava obtížnosti', al: ['Úprava obtížnosti', 'obtížnost', 'difficulty'],
    s: 'Každých 2 016 bloků (asi 2 týdny) síť upraví obtížnost těžby, aby blok vznikal v průměru každých 10 minut.',
    l: 'Když se přidají noví těžaři a bloky přibývají rychleji, obtížnost se zvýší; když těžaři odejdou, sníží se. Web ukazuje odhad příští změny a průměrný čas bloku.',
    ex: 'Bloky vznikají každých 9,5 minuty → odhad úpravy +5 %.',
    see: ['btc-blok'] });
  T({ id: 'btc-poplatky', cat: K, term: 'Poplatky v síti (sat/vB)', al: ['sat/vB', 'Poplatky', 'satoshi'],
    s: 'Kolik zaplatíš za odeslání bitcoinu, v satoshi za virtuální bajt. 1 BTC = 100 milionů satoshi.',
    l: 'Čím vyšší poplatek nabídneš, tím dřív se transakce dostane do bloku. Web ukazuje doporučené poplatky: rychle, do 30 minut, do hodiny.',
    ex: 'Běžná transakce má ~140 vB; při 10 sat/vB stojí 1 400 sat, tj. při ceně 50 000 USD/BTC zhruba 0,70 USD.',
    see: ['btc-sit'] });
  T({ id: 'btc-sit', cat: K, term: 'Síť Bitcoin (mempool)', al: ['Síť Bitcoin', 'mempool', 'Mempool'],
    s: 'Přehled stavu sítě: poslední blok, halving, obtížnost a poplatky. Mempool je „čekárna“ nepotvrzených transakcí.',
    l: 'Když je mempool plný, poplatky rostou. Údaje web bere z mempool.space.',
    ex: 'Mempool zahlcený po velkém pohybu ceny → poplatek za rychlou transakci vyskočí z 5 na 60 sat/vB.',
    see: ['btc-poplatky', 'btc-blok'] });
})();
